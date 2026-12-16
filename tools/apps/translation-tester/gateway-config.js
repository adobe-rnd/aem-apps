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
/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { sourceRoot } from './da.js';

export const TRANSLATION_CONFIG = '/.da/loc/config/translation.json';
export const LOCATIONS_CONFIG = '/.da/loc/config/locations.json';

const fail = (code, message, status) => ({
  error: { code, message, ...(status === undefined ? {} : { status }) },
});

const trim = (value) => (typeof value === 'string' ? value.trim() : '');

export function normalizePath(path) {
  return trim(path).replace(/\/+$/, '') || '/';
}

export function sheetRows(json, name) {
  if (json?.[':type'] === 'sheet') {
    return name === (json[':sheetname'] ?? 'data') && Array.isArray(json.data) ? json.data : [];
  }
  const data = json?.[name]?.data;
  return Array.isArray(data) ? data : [];
}

function sheet(data, previous = {}) {
  return {
    ...previous, total: data.length, limit: data.length, offset: 0, data,
  };
}

export function withRows(json, name, data) {
  let multi;
  if (!json) {
    multi = { ':names': [], ':version': 3, ':type': 'multi-sheet' };
  } else if (json[':type'] === 'sheet') {
    const own = json[':sheetname'] ?? 'data';
    const { data: rows, ...rest } = json;
    const previous = Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith(':')));
    multi = {
      [own]: sheet(Array.isArray(rows) ? rows : [], previous),
      ':names': [own],
      ':version': 3,
      ':type': 'multi-sheet',
    };
  } else {
    multi = { ...json };
  }
  const names = Array.isArray(multi[':names']) ? multi[':names'] : Object.keys(multi).filter((k) => !k.startsWith(':'));
  return {
    ...multi,
    [name]: sheet(data, multi[name]),
    ':names': names.includes(name) ? names : [...names, name],
    ':type': 'multi-sheet',
  };
}

export function useSite(json) {
  return trim(sheetRows(json, 'use')[0]?.site) || null;
}

export async function readJson({
  source, org, site, path,
}) {
  const res = await source.read(org, site, path);
  if (res.error) {
    return fail('da-error', `could not read ${site}${path} (${res.error.status ?? res.error.message})`, res.error.status);
  }
  if (res.text === null) return { json: null };
  try {
    return { json: JSON.parse(res.text) };
  } catch (e) {
    return fail('translation-config-invalid', `${site}${path} is not valid JSON (${e.message})`);
  }
}

export async function resolveConfigSite({ source, org, site }) {
  const own = await readJson({
    source, org, site, path: TRANSLATION_CONFIG,
  });
  if (own.error) return own;
  const use = useSite(own.json);
  if (!use || use === site) return { site, json: own.json };
  const target = await readJson({
    source, org, site: use, path: TRANSLATION_CONFIG,
  });
  if (target.error) return target;
  if (!target.json) {
    return fail('translation-config-invalid', `${org}/${site} points at ${use}, which has no translation config`);
  }
  if (useSite(target.json)) {
    return fail('translation-config-invalid', `${org}/${site} points at ${use}, which points at another site`);
  }
  return { site: use, json: target.json, use };
}

export function locationRows({ connectorId, sourceLang, targets }) {
  return targets.map((lang) => ({
    path: sourceRoot(connectorId, lang),
    source: sourceRoot(connectorId, sourceLang),
  }));
}

export function planConfig({
  translation, locations, connectorId, wanted,
}) {
  const connectors = sheetRows(translation, 'connectors');
  const listed = connectors.some((row) => trim(row.id) === connectorId);
  const current = sheetRows(locations, 'locations');
  const blocked = wanted.find((w) => current.some((row) => normalizePath(row.path) === w.path
    && !trim(row.source)));
  if (blocked) {
    return fail('scope-invalid', `${LOCATIONS_CONFIG} has a row for ${blocked.path} without a source; add a source to it`);
  }
  const missing = wanted.filter((w) => !current.some((row) => normalizePath(row.path) === w.path));
  return {
    translation: listed ? null : withRows(translation, 'connectors', [...connectors, { id: connectorId }]),
    locations: missing.length ? withRows(locations, 'locations', [...current, ...missing]) : null,
    added: [
      ...(listed ? [] : [`connectors: ${connectorId}`]),
      ...missing.map((w) => `locations: ${w.path} (source ${w.source})`),
    ],
  };
}

async function writeJson({
  source, org, site, path, json, log,
}) {
  const res = await source.write(org, site, path, JSON.stringify(json), 'json');
  if (res.error) {
    return fail('da-error', `could not write ${site}${path} (${res.error.status ?? res.error.message})`, res.error.status);
  }
  log('gateway-config', { site, path, status: res.status });
  return {};
}

export async function ensureGatewayConfig({
  source, org, site, connectorId, sourceLang, targets, log = () => {},
}) {
  const config = await resolveConfigSite({ source, org, site });
  if (config.error) return config;
  const locations = await readJson({
    source, org, site, path: LOCATIONS_CONFIG,
  });
  if (locations.error) return locations;
  const plan = planConfig({
    translation: config.json,
    locations: locations.json,
    connectorId,
    wanted: locationRows({ connectorId, sourceLang, targets }),
  });
  if (plan.error) return plan;
  const writes = [
    plan.translation && { site: config.site, path: TRANSLATION_CONFIG, json: plan.translation },
    plan.locations && { site, path: LOCATIONS_CONFIG, json: plan.locations },
  ].filter(Boolean);
  for (const w of writes) {
    const res = await writeJson({
      source, org, log, ...w,
    });
    if (res.error) return res;
  }
  return { configSite: config.site, use: config.use, added: plan.added };
}

const sameField = (connector, field) => (row) => trim(row.connector) === connector
  && trim(row.field) === field;

export function credentialId(json, connector, field) {
  return trim(sheetRows(json, 'credentials').find(sameField(connector, field))?.id) || null;
}

export function withCredential(json, { connector, field, id }) {
  const rows = sheetRows(json, 'credentials');
  const others = rows.filter((row) => !sameField(connector, field)(row));
  const kept = id ? [...others, { connector, field, id }] : others;
  return withRows(json, 'credentials', kept);
}

export async function saveCredential({
  source, client, org, site, connector, field, value, log = () => {},
}) {
  const config = await resolveConfigSite({ source, org, site });
  if (config.error) return config;
  const replaces = credentialId(config.json, connector, field);
  const store = (extra) => client.storeCredential({
    org, site: config.site, connector, field, value, ...extra,
  });
  let stored = await store(replaces ? { replaces } : {});
  if (!stored.ok && stored.error?.code === 'invalid-request' && replaces) {
    log('credential-replace-skipped', { connector, field, message: stored.error.message });
    stored = await store({});
  }
  if (!stored.ok) return { error: stored.error };
  const written = await writeJson({
    source,
    org,
    site: config.site,
    path: TRANSLATION_CONFIG,
    json: withCredential(config.json, { connector, field, id: stored.id }),
    log,
  });
  if (written.error) {
    const cleanup = await client.deleteCredential({ org, site: config.site, id: stored.id });
    if (!cleanup.ok) {
      return fail(written.error.code, `${written.error.message}; credential ${stored.id} is stored in the gateway but not in ${TRANSLATION_CONFIG}: add it as { connector: ${connector}, field: ${field}, id: ${stored.id} } or delete it`, written.error.status);
    }
    return written;
  }
  return { configSite: config.site, id: stored.id, replaced: replaces };
}

export async function removeCredential({
  source, client, org, site, connector, field, log = () => {},
}) {
  const config = await resolveConfigSite({ source, org, site });
  if (config.error) return config;
  const id = credentialId(config.json, connector, field);
  if (!id) return { configSite: config.site, removed: false };
  const deleted = await client.deleteCredential({ org, site: config.site, id });
  if (!deleted.ok && deleted.error?.code !== 'credential-not-found') return { error: deleted.error };
  const written = await writeJson({
    source,
    org,
    site: config.site,
    path: TRANSLATION_CONFIG,
    json: withCredential(config.json, { connector, field }),
    log,
  });
  if (written.error) return written;
  return { configSite: config.site, removed: true };
}

export async function credentialStatus({
  source, client, org, site, connector, fields,
}) {
  const config = await resolveConfigSite({ source, org, site });
  if (config.error) return config;
  const health = await client.credentialHealth({ org, site: config.site });
  if (!health.ok && health.error?.code !== 'translation-config-not-found') return { error: health.error };
  const own = (health.ok && health.connectors[connector]) || {};
  return {
    configSite: config.site,
    fields: Object.fromEntries(fields.map((name) => [name, own[name]?.status ?? 'not-set'])),
  };
}

export function missingCredentials(fields, statuses) {
  return fields.filter((f) => f.required && statuses?.[f.name] !== 'set').map((f) => f.name);
}
