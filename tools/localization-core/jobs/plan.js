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
import { fail } from '../result.js';
import { PATH_PATTERN, fileTypeOf, hashText } from '../shared.js';

const isName = (v) => typeof v === 'string' && v.length > 0;
const isPath = (v) => typeof v === 'string' && PATH_PATTERN.test(v);

/** The root of the source language, without trailing slashes, or ''. */
export const dntRoot = (intent) => (intent.config.dntRoot ?? '').replace(/\/+$/, '');

/**
 * The op for a target: `create` when it does not exist, else `merge` for HTML and `replace`
 * for JSON.
 */
export function opFor(fileType, exists) {
  if (!exists) return 'create';
  return fileType === 'html' ? 'merge' : 'replace';
}

function checkItems(items, root) {
  if (!Array.isArray(items) || !items.length) return fail('invalid-input', 'items must be a non-empty array');
  const targets = new Set();
  const bad = items.findIndex((item) => {
    if (!isPath(item?.source) || !isPath(item.target)) return true;
    return fileTypeOf(item.source) !== fileTypeOf(item.target) || !isName(item.lang);
  });
  if (bad !== -1) {
    return fail('invalid-path', `each item needs a lang and source and target paths that start with / and both end in .html or both in .json: ${JSON.stringify(items[bad])}`);
  }
  const outside = root && items.find((item) => !item.source.startsWith(`${root}/`));
  if (outside) return fail('invalid-path', `source must start with ${root}/: ${outside.source}`);
  const twice = items.find((item) => {
    if (targets.has(item.target)) return true;
    targets.add(item.target);
    return false;
  });
  if (twice) return fail('invalid-input', `${twice.target} is the target of more than one item`);
  return null;
}

/**
 * Checks an intent. Only `translate` with one target site is supported.
 * @returns {null|{ error: object }}
 */
export function checkIntent(intent) {
  if (!intent || typeof intent !== 'object') return fail('invalid-input', 'an intent is needed');
  if (intent.action !== 'translate') return fail('unsupported', `action ${intent.action} is not supported; use translate`);
  if (!isName(intent.source?.site) || !isName(intent.source.lang)) {
    return fail('invalid-input', 'source needs a site and a lang');
  }
  if (!isName(intent.target?.site)) return fail('invalid-input', 'target needs a site');
  const { config } = intent;
  if (!isName(config?.connector)) return fail('invalid-input', 'config.connector is needed');
  if (config.options !== undefined && (typeof config.options !== 'object' || config.options === null)) {
    return fail('invalid-input', 'config.options must be an object');
  }
  const { locations = [] } = config;
  if (!Array.isArray(locations) || !locations.every((l) => typeof l === 'string' && l.startsWith('/'))) {
    return fail('invalid-path', 'config.locations must be an array of paths that start with /');
  }
  if (config.dntRoot !== undefined && typeof config.dntRoot !== 'string') {
    return fail('invalid-input', 'config.dntRoot must be a path');
  }
  return checkItems(intent.items, dntRoot(intent));
}

/**
 * Reads a source page for the plan or for submit.
 * @returns {Promise<{ text: string, hash: string }|{ error: object }>}
 */
export async function readSource(source, org, site, path) {
  const read = await source.read(org, site, path);
  if (read.error) return read;
  if (read.text === null) return fail('da-error', `could not read ${path} (404)`, { status: 404 });
  return { text: read.text, hash: await hashText(read.text) };
}

/**
 * Reads the sources and targets of an intent and works out what each item will do.
 * @returns {Promise<{ plan: object }|{ error: object }>}
 */
export async function buildPlan(source, org, intent) {
  const sources = [...new Set(intent.items.map((i) => i.source))];
  const sourceSite = intent.source.site;
  const read = await Promise.all(sources.map((path) => readSource(source, org, sourceSite, path)));
  const failed = read.find((r) => r.error);
  if (failed) return failed;
  const hashes = Object.fromEntries(sources.map((path, i) => [path, read[i].hash]));
  const { site: targetSite } = intent.target;
  const readTarget = (item) => source.read(org, targetSite, item.target);
  const targets = await Promise.all(intent.items.map(readTarget));
  const missing = targets.find((t) => t.error);
  if (missing) return missing;
  const items = intent.items.map((item, i) => {
    const fileType = fileTypeOf(item.source);
    const exists = targets[i].text !== null;
    return {
      key: item.target,
      lang: item.lang,
      source: { path: item.source, fileType, hash: hashes[item.source] },
      target: { path: item.target, exists },
      op: opFor(fileType, exists),
    };
  });
  const count = (op) => items.filter((i) => i.op === op).length;
  return {
    plan: {
      items,
      summary: {
        items: items.length,
        create: count('create'),
        merge: count('merge'),
        replace: count('replace'),
        languages: [...new Set(items.map((i) => i.lang))],
      },
    },
  };
}
