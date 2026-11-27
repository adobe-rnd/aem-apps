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
  ROOT, MARKER_PATH, LOCATIONS_PATH, TRANSLATION_PATH, CONNECTOR, PAGE_NAME,
  ACTIVE_JOB_STATES, settingsProblems, locationId, sourcePagePath, targetPagePath,
  locationRows, translationTables, sealRequest, testPageHtml, markerTabs, hasMarker,
  indexRoot, isTestJob, isTestPath, unwrap, toJobRefs, notImplemented,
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

async function readMarker(ctx) {
  const backend = await backendFor(ctx);
  const marker = await backend.source.get({ site: ctx.settings.site, path: MARKER_PATH });
  return { present: marker.ok && hasMarker(parseSheet(marker.text)), status: marker.status };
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

async function seal(ctx) {
  const { settings, token } = ctx;
  const response = await fetch(`${settings.gateway}/seal`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(sealRequest(settings)),
  });
  const text = await response.text();
  if (!response.ok) return fault('seal-failed', `The gateway answered ${response.status}.`, { body: text });
  try {
    const { sealed } = JSON.parse(text);
    return { ok: true, sealed, kid: sealed?.kid };
  } catch {
    return fault('seal-failed', 'The gateway sent a response that is not JSON.');
  }
}

export async function setupConfig(ctx) {
  const { settings, core } = ctx;
  const problems = settingsProblems(settings);
  if (problems.length) return fault('settings-invalid', problems.join('; '));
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
  const steps = {};
  const stop = (name, result) => {
    steps[name] = result;
    return result.ok === false ? { ok: false, steps } : null;
  };

  const markerPut = await putConditional(backend, {
    site,
    path: MARKER_PATH,
    body: serializeSheet(markerTabs(new Date().toISOString())),
    contentType: 'application/json',
  });
  const failedMarker = stop('marker', { ok: markerPut.ok, status: markerPut.status });
  if (failedMarker) return failedMarker;

  const sealed = await seal(ctx);
  const failedSeal = stop('seal', sealed.ok ? { ok: true, kid: sealed.kid } : sealed);
  if (failedSeal) return failedSeal;

  const translationWrite = await core.translation.write(
    { site },
    translationTables(sealed.sealed),
    { etag: translation.exists ? translation.etag : undefined },
  );
  const failedTranslation = stop('translation', translationWrite);
  if (failedTranslation) return failedTranslation;

  const configWrite = await core.config.write(
    site,
    locationRows(settings),
    { etag: locations.exists ? locations.etag : undefined },
  );
  const failedConfig = stop('config', configWrite);
  if (failedConfig) return failedConfig;

  const page = await putConditional(backend, {
    site,
    path: sourcePagePath(settings),
    body: testPageHtml(),
    contentType: 'text/html',
  });
  stop('page', { ok: page.ok, status: page.status, path: sourcePagePath(settings) });
  core.clearCache();
  return { ok: page.ok, steps };
}

export async function loadConfig(ctx) {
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
  return ctx.core.translation.testConnection(ctx.settings.site, CONNECTOR);
}

export async function status(ctx) {
  const { core, settings } = ctx;
  const { site } = settings;
  const one = await core.status(site, targetPagePath(settings));
  const many = await core.statusMany(locationId(settings, settings.target), { refresh: 'all' });
  const events = [];
  const off = core.onStatus?.((event) => events.push(event));
  let settled = null;
  if (many.done) settled = await many.done.then(() => 'done', (error) => `failed: ${error?.message}`);
  off?.();
  const { done, ...rest } = many;
  const after = await core.statusMany(locationId(settings, settings.target), { refresh: 'none' });
  const { done: afterDone, ...afterRest } = after;
  return {
    ok: one.ok && many.ok,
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
  const result = await ctx.core.plan(translateIntent(ctx.settings));
  return { result, plan: result.ok === false ? null : unwrap(result, 'plan') };
}

export async function executePlan(ctx, plan, { onLog, maxAdvances = 20, delayMs = 2000 } = {}) {
  const { core } = ctx;
  const log = (entry) => onLog?.(entry);
  const started = await core.execute(plan, { onProgress: (event) => log({ progress: event }) });
  log({ execute: started });
  if (started.ok === false) return { result: started, refs: [], advances: [] };
  const refs = toJobRefs(started);
  const advances = [];
  for (const ref of refs) {
    for (let i = 0; i < maxAdvances; i += 1) {
      const advanced = await core.jobs.advance(ref, {});
      const job = advanced.ok === false ? null : unwrap(advanced, 'job');
      const entry = {
        ref, attempt: i + 1, state: job?.state ?? null, result: advanced,
      };
      advances.push(entry);
      log({ advance: entry });
      if (advanced.ok === false || !ACTIVE_JOB_STATES.includes(job?.state)) break;
      await pause(delayMs);
    }
  }
  return { result: started, refs, advances };
}

export async function advanceOnce(ctx, ref) {
  return ctx.core.jobs.advance(ref, {});
}

export async function showJob(ctx, refs) {
  const { core, settings } = ctx;
  const { site } = settings;
  const list = await core.jobs.list(site, { active: true, archived: true });
  const jobs = [];
  for (const ref of refs) {
    jobs.push({ ref, job: await core.jobs.get(ref) });
  }
  const backend = await backendFor(ctx);
  const page = await backend.source.get({ site, path: targetPagePath(settings) });
  return {
    ok: !notImplemented(list),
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

  if (marker.present) {
    const pages = await walk(backend, site, ROOT);
    for (const path of pages.filter((entry) => isTestPath(entry) && entry !== MARKER_PATH)) {
      await remove(path);
    }
  } else {
    skipped.push({ path: `${ROOT}/**`, reason: 'marker missing' });
    for (const path of [sourcePagePath(settings), targetPagePath(settings)]) {
      if (isTestPath(path)) await remove(path);
    }
  }

  const indexPrefix = `${indexRoot(ROOT)}/`;
  const indexed = await walk(backend, site, indexRoot(ROOT));
  for (const path of indexed.filter((entry) => entry.startsWith(indexPrefix))) await remove(path);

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

  if (marker.present) {
    await remove(LOCATIONS_PATH);
    await remove(TRANSLATION_PATH);
    await remove(MARKER_PATH);
  } else {
    skipped.push({ path: LOCATIONS_PATH, reason: 'marker missing' });
    skipped.push({ path: TRANSLATION_PATH, reason: 'marker missing' });
  }
  ctx.core.clearCache();
  return {
    ok: failed.length === 0, deleted, skipped, failed, pageName: PAGE_NAME,
  };
}
