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
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import { parseSheet, serializeSheet } from '../../deps/da-translation-core/core.js';
import {
  MARKER_PATH, LOCATIONS_PATH, TRANSLATION_PATH, PAGE_NAME,
  TERMINAL_JOB_STATES, needsConfirmation, settingsProblems, locationId,
  sourcePagePath, targetPagePath,
  locationRows, translationTables, sealRequests, testPageHtml, markerTabs, hasMarker,
  indexRoot, isTestJob, isTestPath, unwrap, toJobRefs, isFixtureLocations, isFixtureTranslation,
  connectorSettings, markerEtags, missingCredentials, retryDelay, itemSummary,
} from './fixtures.js';

const fault = (code, message, details) => ({
  ok: false, error: { code, message, ...(details ? { details } : {}) },
});

const slim = (result) => {
  if (!result || typeof result !== 'object') return result;
  const { model, ...rest } = result;
  return rest;
};

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function backendFor(ctx) {
  return ctx.api.backend(ctx.settings.site);
}

function precheck(ctx) {
  const problems = settingsProblems(ctx.settings);
  return problems.length ? fault('settings-invalid', problems.join('; ')) : null;
}

async function readMarker(ctx) {
  const backend = await backendFor(ctx);
  const marker = await backend.source.get({ site: ctx.settings.site, path: MARKER_PATH });
  const sheet = marker.ok ? parseSheet(marker.text) : null;
  return {
    present: Boolean(sheet) && hasMarker(sheet),
    status: marker.status,
    etags: markerEtags(sheet),
  };
}

async function putConditional(backend, {
  site, path, body, contentType,
}) {
  const current = await backend.source.stat({ site, path });
  return backend.source.put({
    site,
    path,
    body,
    contentType,
    ...(current.exists ? { ifMatch: current.etag } : { ifNoneMatch: '*' }),
  });
}

async function seal(ctx, body) {
  const { settings, token } = ctx;
  const response = await fetch(`${settings.gateway}/seal`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) return fault('seal-failed', `The gateway answered ${response.status}.`);
  try {
    const { sealed } = JSON.parse(text);
    return { ok: true, sealed, kid: sealed?.kid };
  } catch {
    return fault('seal-failed', 'The gateway sent a response that is not JSON.');
  }
}

export async function setupConfig(ctx) {
  const { settings, core } = ctx;
  const bad = precheck(ctx);
  if (bad) return bad;
  const { site } = settings;
  const backend = await backendFor(ctx);
  const marker = await readMarker(ctx);
  const [locations, translation] = await Promise.all([
    backend.source.stat({ site, path: LOCATIONS_PATH }),
    backend.source.stat({ site, path: TRANSLATION_PATH }),
  ]);
  if ((locations.exists || translation.exists) && !marker.present) {
    return fault('refused', 'Loc config already exists and was not created by loc-test. Nothing was written.', {
      locationsExists: locations.exists, translationExists: translation.exists,
    });
  }
  const live = async (path, exists, isFixture) => {
    if (!exists) return true;
    const file = await backend.source.get({ site, path });
    return file.ok && isFixture(parseSheet(file.text));
  };
  const [locationsOk, translationOk] = await Promise.all([
    live(LOCATIONS_PATH, locations.exists, isFixtureLocations),
    live(
      TRANSLATION_PATH,
      translation.exists,
      (sheet) => isFixtureTranslation(sheet, connectorSettings(settings).connector),
    ),
  ]);
  if (!locationsOk || !translationOk) {
    return fault('refused', 'Existing loc config does not look like the loc-test fixture. Nothing was written.', {
      locationsMatches: locationsOk, translationMatches: translationOk,
    });
  }
  const missing = missingCredentials(settings);
  if (missing.length) {
    return fault('credentials-missing', 'Enter a value for every credential field.', { fields: missing });
  }
  const steps = {};
  const etags = {};
  let wrote = false;
  const saveMarker = () => putConditional(backend, {
    site,
    path: MARKER_PATH,
    body: serializeSheet(markerTabs(new Date().toISOString(), etags)),
    contentType: 'application/json',
  });
  const fail = async (name, result) => {
    steps[name] = result;
    if (!wrote && !marker.present) await backend.source.delete({ site, path: MARKER_PATH });
    return { ok: false, steps };
  };

  const markerPut = await saveMarker();
  steps.marker = { ok: markerPut.ok, status: markerPut.status };
  if (!markerPut.ok) return fail('marker', steps.marker);

  const sealedList = [];
  steps.seal = [];
  for (const request of sealRequests(settings)) {
    const sealed = await seal(ctx, request.body);
    if (!sealed.ok) return fail('seal', { ...sealed, field: request.field });
    sealedList.push({ field: request.field, sealed: sealed.sealed });
    steps.seal.push({ field: request.field, ok: true, kid: sealed.kid });
  }

  const translationWrite = await core.translation.write(
    { site },
    translationTables(settings, sealedList),
    { etag: translation.exists ? translation.etag : undefined },
  );
  steps.translation = translationWrite;
  if (translationWrite.ok === false) return fail('translation', translationWrite);
  wrote = true;
  etags.translation = translationWrite.etag;
  await saveMarker();

  const configWrite = await core.config.write(
    site,
    locationRows(settings),
    { etag: locations.exists ? locations.etag : undefined },
  );
  steps.config = configWrite;
  if (configWrite.ok === false) return fail('config', configWrite);
  etags.locations = configWrite.etag;
  await saveMarker();

  const page = await putConditional(backend, {
    site,
    path: sourcePagePath(settings),
    body: testPageHtml(),
    contentType: 'text/html',
  });
  steps.page = { ok: page.ok, status: page.status, path: sourcePagePath(settings) };
  core.clearCache();
  return { ok: page.ok, steps };
}

export async function loadConfig(ctx) {
  const bad = precheck(ctx);
  if (bad) return bad;
  const { core, settings } = ctx;
  const { site } = settings;
  core.clearCache();
  const [config, tree, translation, credentialHealth] = await Promise.all([
    core.config.read(site),
    core.tree(site),
    core.translation.read(site),
    core.translation.credentialHealth({ site }),
  ]);
  return {
    ok: [config, tree, translation, credentialHealth].every((entry) => entry.ok),
    config: slim(config),
    tree: slim(tree),
    translation: slim(translation),
    credentialHealth,
  };
}

export async function testConnection(ctx) {
  const bad = precheck(ctx);
  if (bad) return bad;
  return ctx.core.translation.testConnection(
    ctx.settings.site,
    connectorSettings(ctx.settings).connector,
  );
}

export async function status(ctx) {
  const bad = precheck(ctx);
  if (bad) return bad;
  const { core, settings } = ctx;
  const { site } = settings;
  const events = [];
  const off = core.onStatus?.((event) => events.push(event));
  const one = await core.status(site, targetPagePath(settings));
  const many = await core.statusMany(locationId(settings, settings.target), { refresh: 'all' });
  let settled = null;
  if (many.done) settled = await many.done.then(() => 'done', (error) => `failed: ${error?.message}`);
  off?.();
  const { done, ...rest } = many;
  const after = await core.statusMany(locationId(settings, settings.target), { refresh: 'none' });
  const { done: afterDone, ...afterRest } = after;
  return {
    ok: one.ok !== false && many.ok !== false && after.ok !== false,
    status: one,
    statusMany: rest,
    backgroundRefresh: settled,
    refreshEvents: events,
    statusManyAfterRefresh: afterRest,
  };
}

export const translateIntent = (settings) => ({
  action: 'translate',
  pages: [{ site: settings.site, path: sourcePagePath(settings) }],
  targets: [locationId(settings, settings.target)],
  cascade: true,
  conflictBehavior: 'overwrite',
  title: 'loc-test translate',
});

export async function planTranslate(ctx) {
  const bad = precheck(ctx);
  if (bad) return { ok: false, result: bad, plan: null };
  const result = await ctx.core.plan(translateIntent(ctx.settings));
  return {
    ok: result.ok !== false,
    result,
    plan: result.ok === false ? null : unwrap(result, 'plan'),
  };
}

export async function executePlan(ctx, plan, {
  onLog, maxAdvances = 20, delayMs = 2000, confirm = false, confirmDestructive,
} = {}) {
  const bad = precheck(ctx);
  if (bad) {
    return {
      ok: false, result: bad, refs: [], advances: [], pending: [],
    };
  }
  const { core } = ctx;
  const log = (entry) => onLog?.(entry);
  const started = await core.execute(plan, {
    ...(confirm ? { confirm: true } : {}),
    onProgress: (event) => log({ progress: event }),
  });
  log({ execute: started });
  if (started.ok === false) {
    return {
      ok: false,
      result: started,
      refs: [],
      advances: [],
      pending: [],
      needsConfirmation: started.error?.code === 'needs-confirmation',
    };
  }
  const refs = toJobRefs(started);
  const advances = [];
  const pending = [];
  for (const ref of refs) {
    for (let i = 0; i < maxAdvances; i += 1) {
      const advanced = await core.jobs.advance(
        ref,
        confirmDestructive ? { confirmDestructive } : {},
      );
      const job = advanced.ok === false ? null : unwrap(advanced, 'job');
      const entry = {
        ref, attempt: i + 1, state: job?.state ?? null, result: advanced,
      };
      advances.push(entry);
      log({ advance: entry });
      if (advanced.ok === false || !job || TERMINAL_JOB_STATES.includes(job.state)) break;
      const waiting = needsConfirmation(job);
      if (waiting.length && !confirmDestructive) {
        pending.push({ ref, items: waiting });
        break;
      }
      await pause(retryDelay(job, Date.now(), delayMs));
    }
  }
  return {
    ok: advances.every((entry) => entry.result.ok !== false)
      && advances.every((entry) => entry.state !== 'done-with-issues'),
    result: started,
    refs,
    advances,
    pending,
  };
}

async function liveConfirmations(ctx, ref, confirmations) {
  const got = await ctx.core.jobs.get(ref);
  const items = got.ok === false ? [] : unwrap(got, 'job').items ?? [];
  return Promise.all(confirmations.map(async (confirmation) => {
    const item = items.find((entry) => entry.key === confirmation.key);
    if (!item) return confirmation;
    const backend = await ctx.api.backend(item.site);
    const current = await backend.source.stat({ site: item.site, path: item.path });
    return current.exists
      ? { key: confirmation.key, targetEtag: current.etag }
      : confirmation;
  }));
}

export async function advanceOnce(ctx, ref, { confirmDestructive } = {}) {
  const bad = precheck(ctx);
  if (bad) return bad;
  if (!confirmDestructive) return ctx.core.jobs.advance(ref, {});
  return ctx.core.jobs.advance(ref, {
    confirmDestructive: await liveConfirmations(ctx, ref, confirmDestructive),
  });
}

export async function showJob(ctx, refs) {
  const bad = precheck(ctx);
  if (bad) return bad;
  const { core, settings } = ctx;
  const { site } = settings;
  const list = await core.jobs.list(site, { active: true, archived: true });
  const jobs = [];
  for (const ref of refs) {
    const got = await core.jobs.get(ref);
    jobs.push({
      ref,
      job: got,
      ...(got.ok === false ? {} : { summary: itemSummary(unwrap(got, 'job')) }),
    });
  }
  const backend = await backendFor(ctx);
  const page = await backend.source.get({ site, path: targetPagePath(settings) });
  return {
    ok: list.ok !== false && jobs.every((entry) => entry.job.ok !== false),
    list,
    jobs,
    returnedPage: {
      path: targetPagePath(settings),
      exists: page.ok,
      status: page.status,
      etag: page.etag,
      html: page.text,
    },
  };
}

async function walk(backend, site, path, out = []) {
  const listed = await backend.source.list({ site, path });
  if (!listed.ok) return out;
  for (const item of listed.items) {
    if (item.isFolder) await walk(backend, site, item.path, out);
    else out.push(item.path);
  }
  return out;
}

export async function cleanup(ctx) {
  const bad = precheck(ctx);
  if (bad) return bad;
  const { settings } = ctx;
  const { site } = settings;
  const backend = await backendFor(ctx);
  const marker = await readMarker(ctx);
  const deleted = [];
  const skipped = [];
  const failed = [];
  const remove = async (path) => {
    const result = await backend.source.delete({ site, path });
    if (result.ok || result.status === 404) deleted.push(path);
    else failed.push({ path, status: result.status });
  };
  const subtrees = [settings.source, settings.target].filter((path) => isTestPath(`${path}/x`));

  const sweep = async (root) => {
    const files = await walk(backend, site, root);
    return files.filter((path) => path.startsWith(`${root}/`));
  };

  if (marker.present) {
    for (const root of subtrees) {
      for (const path of await sweep(root)) await remove(path);
    }
  } else {
    skipped.push({ path: subtrees.map((root) => `${root}/**`).join(', '), reason: 'marker missing' });
    for (const path of [sourcePagePath(settings), targetPagePath(settings)]) {
      if (isTestPath(path)) await remove(path);
    }
  }

  for (const root of subtrees) {
    for (const path of await sweep(indexRoot(root))) await remove(path);
  }

  const jobs = await walk(backend, site, '/.da/loc/jobs');
  for (const path of jobs.filter((entry) => entry.endsWith('.json'))) {
    const record = await backend.source.get({ site, path });
    let parsed = null;
    try {
      parsed = JSON.parse(record.text);
    } catch {
      parsed = null;
    }
    if (isTestJob(parsed)) await remove(path);
    else skipped.push({ path, reason: 'not a test job' });
  }

  let configKept = false;
  const removeConfig = async (path, isFixture, recorded) => {
    const stat = await backend.source.stat({ site, path });
    if (!stat.exists) return;
    const file = await backend.source.get({ site, path });
    if (!file.ok || !isFixture(parseSheet(file.text))) {
      skipped.push({ path, reason: 'does not match the loc-test fixture' });
      configKept = true;
      return;
    }
    if (recorded && stat.etag !== recorded) {
      skipped.push({
        path, reason: 'changed since setup', recorded, current: stat.etag,
      });
      configKept = true;
      return;
    }
    const fresh = await backend.source.stat({ site, path });
    if (fresh.etag !== stat.etag) {
      skipped.push({ path, reason: 'changed during cleanup' });
      configKept = true;
      return;
    }
    await remove(path);
  };

  if (marker.present) {
    await removeConfig(LOCATIONS_PATH, isFixtureLocations, marker.etags.locations);
    await removeConfig(
      TRANSLATION_PATH,
      (sheet) => isFixtureTranslation(sheet, connectorSettings(settings).connector),
      marker.etags.translation,
    );
    if (!configKept) await remove(MARKER_PATH);
  } else {
    skipped.push({ path: LOCATIONS_PATH, reason: 'marker missing' });
    skipped.push({ path: TRANSLATION_PATH, reason: 'marker missing' });
  }
  ctx.core.clearCache();
  return {
    ok: failed.length === 0, deleted, skipped, failed, pageName: PAGE_NAME,
  };
}
