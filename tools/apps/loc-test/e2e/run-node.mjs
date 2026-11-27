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
/* eslint-disable no-console, no-await-in-loop, no-restricted-syntax */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { argv, env, exit } from 'node:process';
import { pathToFileURL } from 'node:url';
import {
  createCore, createApi, fetchFromToken,
} from '@adobe/aem-boilerplate/tools/deps/da-translation-core/core.js';
import { DaMerge, canonicalize } from '@adobe/aem-boilerplate/tools/deps/da-translation-core/canonicalize.js';
import { normalizeSettings, stringify } from '@adobe/aem-boilerplate/tools/apps/loc-test/fixtures.js';
import {
  setupConfig, loadConfig, status, cleanup,
} from '@adobe/aem-boilerplate/tools/apps/loc-test/steps.js';

const MAX = 1500;
const ADMIN_ORIGINS = ['https://admin.da.live', 'https://admin.hlx.page', 'https://api.aem.live'];

const tokenFile = env.DA_TOKEN_FILE;
if (!tokenFile) {
  console.error('Set DA_TOKEN_FILE to a JSON file with access_token.');
  exit(2);
}
const { access_token: token } = JSON.parse(readFileSync(tokenFile, 'utf8'));
if (!token) {
  console.error('DA_TOKEN_FILE has no access_token.');
  exit(2);
}

const [org, site] = (env.SITE || 'shsteimer/da-playground').split('/');
const gateway = env.GATEWAY || 'http://localhost:8787';
const daTools = env.DA_TOOLS || join(homedir(), 'dev/worktrees/da-tools-translation-core');
const { parseHTML } = await import(pathToFileURL(join(daTools, 'node_modules/linkedom/esm/index.js')));
const { document, DOMParser, Node } = parseHTML('<html><body></body></html>');

const settings = normalizeSettings({ org, site, gateway });
const fetchWithToken = fetchFromToken(token, {
  origins: [...ADMIN_ORIGINS, new URL(settings.gateway).origin],
});
const merge = new DaMerge({
  DOMParser, Node, document, canonicalize,
});
const core = createCore({
  org: settings.org, fetch: fetchWithToken, merge, canonicalize, gateway: settings.gateway,
});
const ctx = {
  settings, core, token, api: createApi({ org: settings.org, fetch: fetchWithToken }),
};

const noCleanup = argv.includes('--no-cleanup');
const plan = [
  ['a', 'Set up test config', setupConfig],
  ['b', 'Load config + tree', loadConfig],
  ['c', 'Test connection'],
  ['d', 'Status', status],
  ['e', 'Plan translate'],
  ['f', 'Execute and advance'],
  ['g', 'Show job record and returned page'],
  ['h', 'Clean up', noCleanup ? null : cleanup],
];

const outcomes = [];
for (const [id, label, work] of plan) {
  if (id === 'h' && noCleanup) {
    console.log(`\n== ${id}. ${label}\nskipped (--no-cleanup)`);
    outcomes.push([id, 'skipped (--no-cleanup)']);
  } else if (!work) {
    console.log(`\n== ${id}. ${label}\nskipped (needs browser)`);
    outcomes.push([id, 'skipped (needs browser)']);
  } else {
    console.log(`\n== ${id}. ${label}`);
    try {
      const result = await work(ctx);
      const text = stringify(result);
      console.log(text.length > MAX ? `${text.slice(0, MAX)}\n... (${text.length - MAX} more characters)` : text);
      outcomes.push([id, result?.ok === false ? 'FAIL' : 'PASS']);
    } catch (error) {
      console.log(`threw: ${error?.message ?? error}`);
      outcomes.push([id, 'FAIL']);
    }
  }
}
console.log('\n== Summary');
outcomes.forEach(([id, outcome]) => console.log(`${id}: ${outcome}`));
exit(outcomes.some(([, outcome]) => outcome === 'FAIL') ? 1 : 0);
