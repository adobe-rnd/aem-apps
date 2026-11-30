/*
 * Copyright 2026 Adobe Systems Incorporated
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { targetPages } from './domain/resolve.js';
import { buildPageSchema, isPageSchema, pageSchemaName } from './structure/page-schema.js';
import { SCHEMA_FOLDER } from './providers/schemas.js';

const LABEL = 'MSM';
const ITEM_ID = 'item-1';
const now = () => new Date().toISOString();
const pageKey = ({ site, path }) => `${site}:${path}`;
const newJobId = () => `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const JOBS_FOLDER = '/.da/loc/jobs';
const resultId = (jobId) => `${jobId}-result`;
const relativeTo = (ref) => (ref.location.path === '/' ? ref.path : ref.path.slice(ref.location.path.length));

export default function createExecutor({
  org, page, providers, services, refresh, orgModel,
}) {
  const infoOf = (current, ref) => current.chain.find((entry) => entry.ref === ref)?.info;

  async function runOnComplete(location, target) {
    if (location.onComplete === 'publish') return services.publish.publish(target);
    if (location.onComplete === 'preview') return services.publish.preview(target);
    return { ok: true };
  }

  const completeWith = (completed) => (completed.ok
    ? { ok: true, onComplete: completed }
    : { ok: true, onComplete: completed, warnings: ['onComplete-failed'] });

  async function writeCopy(current, target, {
    option, progress, source, content, base, extra = {},
  }) {
    const copy = option === 'overwrite' ? services.content.overwrite : services.content.merge;
    const request = { source, target, label: `${LABEL} ${base.via}` };
    if (content !== undefined) request.content = content;
    const copied = await copy(request);
    if (!copied?.ok) return { ok: false, status: copied?.status, error: copied?.error };
    Object.assign(progress, { wrote: true });
    const written = await providers.pageInfo.get(target.site, target.path);
    if (!written?.exists || !written.id || !written.version) {
      return { ok: false, error: 'target-unreadable' };
    }
    const changes = {
      pages: {
        [written.id]: {
          ...extra,
          base: { ...base, targetVersion: written.version, at: now() },
        },
      },
      pending: { [target.path]: null },
    };
    await providers.index.patch(current.location.id, changes);
    return { ok: true, id: written.id };
  }

  async function copyFromSource(current, target, option, progress) {
    const source = current.status.effectiveSource;
    const sourceInfo = infoOf(current, source);
    return writeCopy(current, target, {
      option,
      progress,
      source,
      base: { sourceId: sourceInfo.id, sourceVersion: sourceInfo.version, via: 'rollout' },
    });
  }

  const chooseOption = (current, entry, option, fallback) => {
    const allowed = entry.options ?? current.location.conflictBehavior;
    const chosen = option ?? fallback ?? allowed[0] ?? 'merge';
    return allowed.includes(chosen) ? chosen : null;
  };

  async function rollout(current, target, entry, option, progress) {
    const chosen = chooseOption(current, entry, option);
    if (!chosen) return { ok: false, error: 'option-not-allowed' };
    const copied = await copyFromSource(current, target, chosen, progress);
    if (!copied.ok) return copied;
    return completeWith(await runOnComplete(current.location, target));
  }

  const jobPatch = (current, target, job) => {
    const { exists, id } = current.chain[0].info;
    if (exists) return { pages: { [id]: { job } } };
    return { pending: { [target.path]: job ? { job } : null } };
  };

  const mergeChanges = (all, locationId, changes) => {
    const merged = all.get(locationId) ?? { pages: {}, pending: {} };
    Object.assign(merged.pages, changes.pages);
    Object.assign(merged.pending, changes.pending);
    all.set(locationId, merged);
  };

  const patchAll = (all) => [...all].reduce(async (previous, [locationId, changes]) => {
    await previous;
    await providers.index.patch(locationId, changes);
  }, Promise.resolve());

  const trackedEntries = (record) => record.entries ?? [{
    itemId: ITEM_ID,
    lang: record.lang,
    target: record.target,
    source: record.source,
    sourceId: record.sourceId,
    sourceVersion: record.sourceVersion,
    option: record.option ?? null,
  }];

  const trackedFor = (record, { site, path }) => trackedEntries(record)
    .find((each) => each.target.site === site && each.target.path === path);

  const jobSiteOf = (job, site) => job.jobSite ?? site;

  function prepareTranslate(current, target, entry, option) {
    const connectors = services.translationConnectors;
    if (!connectors?.call || !services.content?.read) return { ok: false, error: 'connector-unavailable' };
    if (option && !chooseOption(current, entry, option)) return { ok: false, error: 'option-not-allowed' };
    const source = current.status.effectiveSource;
    return {
      prepared: {
        current,
        target,
        option: option ?? null,
        source,
        sourceInfo: infoOf(current, source),
        lang: current.location.language,
      },
    };
  }

  const groupTitle = (sources, location) => (sources.length === 1
    ? `${LABEL} ${sources[0].path}`
    : `${LABEL} ${sources.length} pages from ${location.id}`);

  const jobTitle = (title, sources, location) => title || groupTitle(sources, location);

  function chunkItems(items, { maxBatchItems, maxBatchBytes } = {}) {
    const chunks = [];
    let chunk = [];
    let bytes = 0;
    items.forEach((item) => {
      const size = item.content.length;
      const full = (maxBatchItems && chunk.length >= maxBatchItems)
        || (maxBatchBytes && bytes + size > maxBatchBytes);
      if (chunk.length && full) {
        chunks.push(chunk);
        chunk = [];
        bytes = 0;
      }
      chunk.push(item);
      bytes += size;
    });
    if (chunk.length) chunks.push(chunk);
    return chunks;
  }

  async function sendChunk(members, items, results, title) {
    const { source } = members[0];
    const keys = new Set(items.map((item) => item.key));
    const chunkMembers = members.filter((member) => keys.has(pageKey(member.source)));
    const job = {
      title: jobTitle(title, items.map((item) => item.source), source.location),
      org,
      site: source.site,
      src: source.location.language,
      dests: [...new Set(chunkMembers.map((member) => member.lang))],
    };
    const sent = await services.translationConnectors.call('send', {
      job,
      items: items.map(({
        id, path, format, content,
      }) => ({
        id, path, format, content,
      })),
    });
    if (sent?.error || !sent?.jobState) {
      const failure = { ok: false, error: sent?.error?.message ?? 'send-failed', code: sent?.error?.code };
      chunkMembers.forEach((member) => results.set(member, failure));
      return;
    }
    const idOf = new Map(items.map((item) => [item.key, item.id]));
    const jobId = newJobId();
    const sentAt = now();
    const jobSite = chunkMembers[0].target.site;
    let wrote = false;
    try {
      await providers.jobs.save(jobSite, jobId, {
        jobState: sent.jobState,
        entries: chunkMembers.map((member) => ({
          itemId: idOf.get(pageKey(member.source)),
          lang: member.lang,
          target: member.target,
          source: { site: member.source.site, path: member.source.path },
          sourceId: member.sourceInfo.id,
          sourceVersion: member.sourceInfo.version,
          option: member.option,
        })),
        sentAt,
      });
      wrote = true;
      const changes = new Map();
      chunkMembers.forEach((member) => {
        const entry = { state: 'translating', jobId, sentAt };
        if (jobSite !== member.target.site) entry.jobSite = jobSite;
        const patch = jobPatch(member.current, member.target, entry);
        mergeChanges(changes, member.current.location.id, patch);
      });
      await patchAll(changes);
      chunkMembers.forEach((member) => results.set(member, { ok: true, jobId }));
    } catch (error) {
      const failure = { ok: false, error: error.message, partial: wrote };
      chunkMembers.forEach((member) => results.set(member, failure));
    }
  }

  async function sendGroup(members, results, title) {
    const unique = new Map(members.map((member) => [pageKey(member.source), member.source]));
    const sources = [...unique.values()];
    const contents = await Promise.all(sources.map((source) => services.content.read(source)));
    const items = sources.flatMap((source, index) => {
      const content = contents[index];
      if (content === null || content === undefined) return [];
      return [{
        id: `item-${index + 1}`,
        key: pageKey(source),
        source,
        path: relativeTo(source),
        format: 'html',
        content,
      }];
    });
    const readable = new Set(items.map((item) => item.key));
    const readableMembers = members.filter((member) => readable.has(pageKey(member.source)));
    members.filter((member) => !readable.has(pageKey(member.source)))
      .forEach((member) => results.set(member, { ok: false, error: 'source-unreadable' }));
    if (!items.length) return;
    const limits = services.translationConnectors.describe?.capabilities;
    await chunkItems(items, limits).reduce(async (previous, chunk) => {
      await previous;
      await sendChunk(readableMembers, chunk, results, title);
    }, Promise.resolve());
  }

  async function sendGroups(prepared, title) {
    const results = new Map();
    const groups = new Map();
    prepared.forEach((member) => {
      const key = member.source.location.id;
      groups.set(key, [...(groups.get(key) ?? []), member]);
    });
    await Promise.all([...groups.values()].map((members) => sendGroup(members, results, title)));
    return results;
  }

  async function translate(current, target, entry, option) {
    const { prepared, ...failed } = prepareTranslate(current, target, entry, option);
    if (!prepared) return failed;
    return (await sendGroups([prepared])).get(prepared);
  }

  async function translateMany(targets, { title } = {}) {
    refresh();
    try {
      const slots = await Promise.all(targets.map(async ({ site, path, option }) => {
        try {
          const current = await page(site, path);
          const entry = current.actions.find((each) => each.action === 'translate');
          if (!entry) return { ok: false, error: 'action-unavailable', reasons: [] };
          if (!entry.enabled) return { ok: false, error: 'action-disabled', reasons: entry.reasons };
          return prepareTranslate(current, { site, path }, entry, option);
        } catch (error) {
          return { ok: false, error: error.message };
        }
      }));
      const prepared = slots.filter((slot) => slot.prepared).map((slot) => slot.prepared);
      const results = await sendGroups(prepared, title);
      return targets.map(({ site, path }, index) => ({
        site, path, ...(slots[index].prepared ? results.get(slots[index].prepared) : slots[index]),
      }));
    } finally {
      refresh();
    }
  }

  const resultCache = new Map();

  function loadResults(jobSite, jobId, record, lang) {
    const key = `${jobSite}:${jobId}:${lang}`;
    if (!resultCache.has(key)) {
      const left = new Set(trackedEntries(record)
        .filter((each) => each.lang === lang)
        .map((each) => pageKey(each.target)));
      const items = new Map();
      const readPages = async (cursor) => {
        const results = await services.translationConnectors.call('getResults', {
          jobState: record.jobState, lang, ...(cursor ? { cursor } : {}),
        });
        if (results?.error) return { error: results.error };
        (results?.items ?? []).forEach((item) => items.set(item.id, item));
        return results?.cursor ? readPages(results.cursor) : { items };
      };
      const load = readPages();
      resultCache.set(key, { load, left });
      const evict = () => resultCache.delete(key);
      load.then((loaded) => { if (loaded.error) evict(); }, evict);
    }
    return { key, ...resultCache.get(key) };
  }

  const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  async function ensurePageSchema(site, channel, schemas) {
    const name = pageSchemaName(channel);
    const existing = schemas[name];
    if (existing && !isPageSchema(existing)) return { error: 'page-schema-conflict', name };
    const schema = buildPageSchema(channel, schemas);
    if (!sameJson(existing, schema)) await providers.schemas.save(site, name, schema);
    return { name, schema };
  }

  async function writeStructured(current, target, {
    option, progress, source, base, data, pageSchema, warnings = [],
  }) {
    const rendered = await services.structuredContent.render({
      schemaName: pageSchema.name, schema: pageSchema.schema, data,
    });
    if (rendered.error) return { ok: false, error: rendered.error };
    const written = await writeCopy(current, target, {
      option, progress, source, content: rendered.html, base, extra: { job: null },
    });
    if (!written.ok) return written;
    const completed = completeWith(await runOnComplete(current.location, target));
    const all = [
      ...warnings,
      ...(rendered.invalid?.length ? ['structure-invalid'] : []),
      ...(completed.warnings ?? []),
    ];
    return all.length ? { ...completed, warnings: all } : completed;
  }

  async function requestAssistant(current, target, {
    option, source, sourceInfo, extracted, pageSchema,
  }) {
    const jobId = newJobId();
    const sentAt = now();
    await providers.jobs.save(target.site, jobId, {
      kind: 'structure',
      sentAt,
      entries: [{
        itemId: ITEM_ID,
        target,
        source: { site: source.site, path: source.path },
        sourceId: sourceInfo.id,
        sourceVersion: sourceInfo.version,
        option: option ?? null,
      }],
      request: {
        org,
        site: target.site,
        channel: current.location.channel.name,
        page: target.path,
        source: source.path,
        schemaName: pageSchema.name,
        schemaPath: `${SCHEMA_FOLDER}/${pageSchema.name}.html`,
        result: `${JOBS_FOLDER}/${resultId(jobId)}.json`,
        elements: extracted.pending.map(({ name, index, html }) => ({
          name, index, schema: `${SCHEMA_FOLDER}/${name}.html`, html,
        })),
      },
      partial: extracted.data,
    });
    await providers.index.patch(current.location.id, jobPatch(current, target, {
      state: 'ai', kind: 'structure', jobId, sentAt,
    }));
    return { ok: true, jobId, waiting: true };
  }

  async function structure(current, target, entry, option, progress) {
    if (!services.structuredContent || !providers.schemas || !services.content?.read) {
      return { ok: false, error: 'structure-unavailable' };
    }
    const chosen = chooseOption(current, entry, option);
    if (!chosen) return { ok: false, error: 'option-not-allowed' };
    const source = current.status.effectiveSource;
    const sourceInfo = infoOf(current, source);
    const html = await services.content.read(source);
    if (html === null || html === undefined) return { ok: false, error: 'source-unreadable' };
    const { channel } = current.location;
    const schemas = await providers.schemas.list(target.site);
    const pageSchema = await ensurePageSchema(target.site, channel.name, schemas);
    if (pageSchema.error) return { ok: false, error: pageSchema.error };
    const extracted = services.structuredContent.extract({
      html, schemas, only: channel.schemas, mapping: channel.mapping,
    });
    if (!extracted.data.order.length) return { ok: false, error: 'no-structured-elements' };
    if (extracted.pending.length) {
      return requestAssistant(current, target, {
        option, source, sourceInfo, extracted, pageSchema,
      });
    }
    return writeStructured(current, target, {
      option: chosen,
      progress,
      source,
      data: extracted.data,
      pageSchema,
      warnings: extracted.skipped.length ? ['structure-skipped'] : [],
      base: { sourceId: sourceInfo.id, sourceVersion: sourceInfo.version, via: 'structure' },
    });
  }

  function mergeAnswer(record, answer) {
    const data = structuredClone(record.partial);
    const slots = new Set(record.request.elements.map(({ name, index }) => `${name}/${index}`));
    (answer.elements ?? []).forEach(({ name, index, data: value }) => {
      if (!slots.has(`${name}/${index}`) || !value || typeof value !== 'object') return;
      data[name][index] = value;
    });
    ['subject', 'preheader'].forEach((field) => {
      if (typeof answer[field] === 'string' && answer[field]) data[field] = answer[field];
    });
    return data;
  }

  async function saveStructure(current, target, entry, option, progress) {
    if (!services.structuredContent || !providers.schemas) {
      return { ok: false, error: 'structure-unavailable' };
    }
    const { job } = current.chain[0].info;
    const record = await providers.jobs.read(target.site, job.jobId);
    const tracked = record && trackedFor(record, target);
    if (!tracked) return { ok: false, error: 'job-missing' };
    const answer = await providers.jobs.read(target.site, resultId(job.jobId));
    if (!answer) return { ok: false, error: 'results-missing' };
    const chosen = chooseOption(current, entry, option, tracked.option);
    if (!chosen) return { ok: false, error: 'option-not-allowed' };
    const { schemaName } = record.request;
    const schema = await providers.schemas.read(target.site, schemaName);
    if (!schema) return { ok: false, error: 'page-schema-missing' };
    return writeStructured(current, target, {
      option: chosen,
      progress,
      source: tracked.source,
      data: mergeAnswer(record, answer),
      pageSchema: { name: schemaName, schema },
      base: { sourceId: tracked.sourceId, sourceVersion: tracked.sourceVersion, via: 'structure' },
    });
  }

  async function checkStructureJob(ref, current, job, changes) {
    if (job.state === 'ready') return { ...ref, state: 'ready' };
    const answer = await providers.jobs.read(ref.site, resultId(job.jobId));
    if (!answer) return { ...ref, state: 'waiting' };
    const target = { site: ref.site, path: ref.path };
    mergeChanges(changes, current.location.id, jobPatch(current, target, { ...job, state: 'ready' }));
    return { ...ref, state: 'ready' };
  }

  async function save(current, target, entry, option, progress) {
    const { job } = current.chain[0].info;
    if (job?.kind === 'structure') return saveStructure(current, target, entry, option, progress);
    const jobSite = job && jobSiteOf(job, target.site);
    const record = job?.jobId && await providers.jobs.read(jobSite, job.jobId);
    const tracked = record && trackedFor(record, target);
    if (!tracked) return { ok: false, error: 'job-missing' };
    const chosen = chooseOption(current, entry, option, tracked.option);
    if (!chosen) return { ok: false, error: 'option-not-allowed' };
    const cached = loadResults(jobSite, job.jobId, record, tracked.lang);
    const loaded = await cached.load;
    cached.left.delete(pageKey(target));
    if (!cached.left.size) resultCache.delete(cached.key);
    const item = loaded.items?.get(tracked.itemId);
    if (loaded.error || !item || item.error) {
      return { ok: false, error: (loaded.error ?? item?.error)?.message ?? 'results-missing' };
    }
    const written = await writeCopy(current, target, {
      option: chosen,
      progress,
      source: tracked.source,
      content: item.content,
      base: { sourceId: tracked.sourceId, sourceVersion: tracked.sourceVersion, via: 'translate' },
      extra: { job: null },
    });
    if (!written.ok) return written;
    return completeWith(await runOnComplete(current.location, target));
  }

  function applyStatus(current, target, job, lang, status, changes) {
    const langStatus = status?.langs?.[lang];
    const result = { ...target };
    if (langStatus) result.progress = { done: langStatus.done, total: langStatus.total };
    const locationId = current.location.id;
    if (langStatus?.status === 'translated') {
      mergeChanges(changes, locationId, jobPatch(current, target, { ...job, state: 'ready' }));
      return { ...result, state: 'ready' };
    }
    if (!langStatus || ['failed', 'cancelled'].includes(langStatus.status)) {
      mergeChanges(changes, locationId, jobPatch(current, target, null));
      const error = langStatus?.error?.message ?? status?.error?.message;
      return error ? { ...result, state: 'failed', error } : { ...result, state: 'failed' };
    }
    return { ...result, state: 'translating' };
  }

  async function checkGroup(jobSite, jobId, members, changes) {
    const record = await providers.jobs.read(jobSite, jobId);
    if (!record) {
      return members.map(({ target, current }) => {
        mergeChanges(changes, current.location.id, jobPatch(current, target, null));
        return {
          ...target, state: 'failed', error: 'job-missing',
        };
      });
    }
    const status = await services.translationConnectors.call('getStatus', { jobState: record.jobState });
    if (status?.jobState) {
      await providers.jobs.save(jobSite, jobId, { ...record, jobState: status.jobState });
    }
    const asked = new Set(members.map(({ target }) => pageKey(target)));
    const others = trackedEntries(record).filter((each) => !asked.has(pageKey(each.target)));
    await Promise.all(others.map(async (each) => {
      const current = await page(each.target.site, each.target.path);
      const job = current.chain[0]?.info?.job;
      if (job?.jobId === jobId && job.state === 'translating') {
        applyStatus(current, each.target, job, each.lang, status, changes);
      }
    }));
    return members.map(({ target, current, job }) => {
      const tracked = trackedFor(record, target);
      return applyStatus(current, target, job, tracked?.lang ?? record.lang, status, changes);
    });
  }

  async function checkJobs(pages) {
    refresh();
    const results = new Map();
    const groups = new Map();
    const changes = new Map();
    const connected = Boolean(services.translationConnectors?.call);
    await Promise.all(pages.map(async (ref) => {
      try {
        const current = await page(ref.site, ref.path);
        const job = current.chain[0]?.info?.job;
        if (job?.jobId && job.kind === 'structure') {
          results.set(ref, await checkStructureJob(ref, current, job, changes));
        } else if (!job?.jobId || !connected) {
          results.set(ref, { ...ref, state: 'none' });
        } else if (job.state === 'ready') {
          results.set(ref, { ...ref, state: 'ready' });
        } else {
          const jobSite = jobSiteOf(job, ref.site);
          const key = `${jobSite}\n${job.jobId}`;
          const group = groups.get(key) ?? { jobSite, jobId: job.jobId, members: [] };
          group.members.push({
            ref, target: { site: ref.site, path: ref.path }, current, job,
          });
          groups.set(key, group);
        }
      } catch (error) {
        results.set(ref, { ...ref, state: 'error', error: error.message });
      }
    }));
    await Promise.all([...groups.values()].map(async ({ jobSite, jobId, members }) => {
      try {
        const settled = await checkGroup(jobSite, jobId, members, changes);
        members.forEach(({ ref }, index) => results.set(ref, settled[index]));
      } catch (error) {
        members.forEach(({ ref }) => results.set(ref, { ...ref, state: 'error', error: error.message }));
      }
    }));
    try {
      await patchAll(changes);
    } catch (error) {
      pages.forEach((ref) => {
        if (['ready', 'failed', 'translating', 'waiting'].includes(results.get(ref)?.state)) {
          results.set(ref, { ...ref, state: 'error', error: error.message });
        }
      });
    }
    refresh();
    return pages.map((ref) => results.get(ref));
  }

  async function cancelAtVendor(jobSite, jobId, langs) {
    const record = await providers.jobs.read(jobSite, jobId);
    if (!record) return [];
    const warnings = [];
    const jobState = await [...langs].reduce(async (previous, lang) => {
      const state = await previous;
      try {
        const result = await services.translationConnectors.call('cancel', { jobState: state, lang });
        if (result?.ok === false || result?.error) {
          warnings.push(`${lang}: ${result.error?.message ?? result.error ?? 'cancel-failed'}`);
          return result.jobState ?? state;
        }
        return result?.jobState ?? state;
      } catch (error) {
        warnings.push(`${lang}: ${error.message}`);
        return state;
      }
    }, Promise.resolve(record.jobState));
    try {
      if (jobState !== record.jobState) {
        await providers.jobs.save(jobSite, jobId, { ...record, jobState });
      }
    } catch (error) {
      warnings.push(`${jobId}: ${error.message}`);
    }
    return warnings;
  }

  const supportsCancel = () => {
    const connectors = services.translationConnectors;
    return Boolean(connectors?.call && connectors.describe?.capabilities?.cancel);
  };

  async function cancelVendorJobs(waiting) {
    if (!waiting.length || !supportsCancel()) return [];
    const jobs = new Map();
    await Promise.all(waiting.map(async ({ ref, current }) => {
      const job = current.chain[0]?.info?.job;
      if (!job?.jobId || job.state !== 'translating') return;
      const jobSite = jobSiteOf(job, ref.site);
      const key = `${jobSite}\n${job.jobId}`;
      const group = jobs.get(key) ?? { jobSite, jobId: job.jobId, langs: new Set() };
      try {
        const record = await providers.jobs.read(jobSite, job.jobId);
        const tracked = record && trackedFor(record, ref);
        if (tracked?.lang) group.langs.add(tracked.lang);
      } catch {
        return;
      }
      jobs.set(key, group);
    }));
    const warnings = await Promise.all([...jobs.values()]
      .filter(({ langs }) => langs.size)
      .map(({ jobSite, jobId, langs }) => cancelAtVendor(jobSite, jobId, langs)));
    return warnings.flat();
  }

  async function clearJobs(pages) {
    refresh();
    const changes = new Map();
    const waiting = [];
    const results = await Promise.all(pages.map(async (ref) => {
      try {
        const current = await page(ref.site, ref.path);
        if (current.chain[0]?.info?.job) {
          waiting.push({ ref, current });
          mergeChanges(changes, current.location.id, jobPatch(current, ref, null));
        }
        return { ...ref, ok: true };
      } catch (error) {
        return { ...ref, ok: false, error: error.message };
      }
    }));
    const warnings = await cancelVendorJobs(waiting).catch((error) => [error.message]);
    if (warnings.length) {
      results.forEach((result) => Object.assign(result, { cancelWarnings: warnings }));
    }
    try {
      await patchAll(changes);
    } catch (error) {
      refresh();
      return results.map((result) => ({ ...result, ok: false, error: error.message }));
    }
    refresh();
    return results;
  }

  async function reconnect(current, target, entry, option, progress) {
    if (!services.content?.remove) return { ok: false, error: 'content-unavailable' };
    const removed = await services.content.remove(target);
    if (!removed?.ok) return { ok: false, status: removed?.status, error: 'remove-failed' };
    Object.assign(progress, { wrote: true });
    const { id } = current.chain[0].info;
    const changes = { pending: { [target.path]: null } };
    if (id) changes.pages = { [id]: null };
    await providers.index.patch(current.location.id, changes);
    return completeWith(await runOnComplete(current.location, target));
  }

  async function link(current, target) {
    await providers.index.patch(current.location.id, {
      pending: { [target.path]: { linked: true, at: now() } },
    });
    const published = await services.publish.publish(target).catch((error) => ({
      ok: false, error: error.message,
    }));
    if (published?.ok) return { ok: true, publish: published };
    await providers.index.patch(current.location.id, { pending: { [target.path]: null } });
    return { ok: false, status: published?.status, error: published?.error ?? 'publish-failed' };
  }

  async function unlink(current, target, entry, option, progress) {
    let { id } = current.chain[0].info;
    if (entry.creates) {
      const copied = await copyFromSource(current, target, 'overwrite', progress);
      if (!copied.ok) return copied;
      id = copied.id;
    }
    const source = current.status.effectiveSource;
    const overrides = {
      ...(current.chain[0].info.overrides ?? {}),
      unlinked: true,
      unlinkedFrom: source ? pageKey(source) : null,
      unlinkedAt: now(),
    };
    await providers.index.patch(current.location.id, { pages: { [id]: { overrides } } });
    return { ok: true };
  }

  async function relink(current) {
    const { id, overrides = {} } = current.chain[0].info;
    const rest = Object.fromEntries(Object.entries(overrides ?? {})
      .filter(([field]) => !['unlinked', 'unlinkedFrom', 'unlinkedAt'].includes(field)));
    const patch = { overrides: Object.keys(rest).length ? rest : null };
    await providers.index.patch(current.location.id, { pages: { [id]: patch } });
    return { ok: true };
  }

  const HANDLERS = {
    rollout, reconnect, unlink, relink, link, translate, save, structure,
  };

  async function execute({
    site, path, action, option,
  }) {
    refresh();
    const current = await page(site, path);
    const entry = current.actions.find((each) => each.action === action);
    if (!entry || !HANDLERS[action]) {
      return { ok: false, error: 'action-unavailable', reasons: entry?.reasons ?? [] };
    }
    if (!entry.enabled) return { ok: false, error: 'action-disabled', reasons: entry.reasons };
    const progress = { wrote: false };
    try {
      return await HANDLERS[action](current, { site, path }, entry, option, progress);
    } catch (error) {
      return { ok: false, error: error.message, partial: progress.wrote };
    } finally {
      refresh();
    }
  }

  async function inheritedTargets(model, ref, seen) {
    const targets = targetPages(model, ref.site, ref.path)
      .filter((target) => !seen.has(pageKey(target)));
    targets.forEach((target) => seen.add(pageKey(target)));
    const nested = await Promise.all(targets.map(async (target) => {
      const current = await page(target.site, target.path);
      if (current.status?.relationship !== 'inherited') return [];
      return [target, ...await inheritedTargets(model, target, seen)];
    }));
    return nested.flat();
  }

  async function publish({
    site, path, live = true, cascade = false,
  }) {
    refresh();
    const root = { site, path };
    const pages = [root];
    if (cascade) {
      const model = await orgModel();
      pages.push(...await inheritedTargets(model, root, new Set([pageKey(root)])));
    }
    const run = live ? services.publish.publish : services.publish.preview;
    const results = await pages.reduce(async (previous, target) => {
      const done = await previous;
      return [...done, { ...target, ...await run(target) }];
    }, Promise.resolve([]));
    return { ok: results.every((result) => result.ok), results };
  }

  return {
    execute, publish, checkJobs, translateMany, clearJobs,
  };
}
