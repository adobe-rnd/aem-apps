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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  isLoopbackUrl, loopbackState, chromeOverrideCommand, checkLoopback,
} from '../../../../tools/apps/translation-tester/loopback.js';

const perms = (answers) => ({
  query: async ({ name }) => {
    if (!(name in answers)) throw new TypeError(`unknown permission ${name}`);
    return { state: answers[name] };
  },
});

test('isLoopbackUrl matches localhost, 127.0.0.1 and [::1] only', () => {
  ['http://localhost:8787/gateway', 'http://127.0.0.1:1', 'http://[::1]:8787/x'].forEach((u) => assert.equal(isLoopbackUrl(u), true, u));
  ['https://da-msm.adobeaem.workers.dev/gateway', 'nope', ''].forEach((u) => assert.equal(isLoopbackUrl(u), false, u));
});

test('loopbackState asks the new permission name, then the old alias', async () => {
  assert.equal(await loopbackState(perms({ 'loopback-network': 'denied' })), 'denied');
  assert.equal(await loopbackState(perms({ 'local-network-access': 'prompt' })), 'prompt');
  assert.equal(await loopbackState(perms({})), 'unknown');
  assert.equal(await loopbackState(undefined), 'unknown');
});

test('chromeOverrideCommand covers the gateway port and the usual dev ports', () => {
  const cmd = chromeOverrideCommand(['http://localhost:9999/gateway']);
  assert.match(cmd, /--ip-address-space-overrides=127\.0\.0\.1:9999=public,\[::1\]:9999=public,127\.0\.0\.1:8787=public/);
  assert.match(cmd, /127\.0\.0\.1:7431=public,\[::1\]:7431=public'$/);
});

test('chromeOverrideCommand uses the default port when the URL has none', () => {
  [['http://localhost/gateway', '80'], ['http://localhost:80/gateway', '80'],
    ['https://localhost/gateway', '443'], ['https://127.0.0.1:443/x', '443']].forEach(([url, port]) => {
    assert.match(chromeOverrideCommand([url]), new RegExp(`=127\\.0\\.0\\.1:${port}=public,\\[::1\\]:${port}=public,`), url);
  });
});

test('checkLoopback fails only for a loopback gateway whose permission is denied', async () => {
  const denied = perms({ 'loopback-network': 'denied' });
  const res = await checkLoopback({ url: 'http://localhost:8787/gateway', permissions: denied });
  assert.equal(res.error.code, 'loopback-blocked');
  assert.match(res.error.message, /localhost:8787/);
  assert.equal(await checkLoopback({ url: 'https://da-msm.adobeaem.workers.dev/gateway', permissions: denied }), null);
  assert.equal(await checkLoopback({ url: 'http://localhost:8787/gateway', permissions: perms({ 'loopback-network': 'granted' }) }), null);
  assert.equal(await checkLoopback({ url: 'http://localhost:8787/gateway', permissions: perms({}) }), null);
});

test('chromeOverrideCommand survives zsh word splitting and globbing', { skip: !existsSync('/bin/zsh') }, () => {
  const cmd = chromeOverrideCommand(['http://[::1]:8787/gateway']);
  const args = execFileSync('/bin/zsh', ['-c', cmd.replace(/^open -na "Google Chrome" --args/, "printf '%s\\n'")], { encoding: 'utf8' })
    .trim().split('\n');
  assert.deepEqual(args, [
    '--user-data-dir=/tmp/chrome-lna',
    '--ip-address-space-overrides=127.0.0.1:8787=public,[::1]:8787=public,127.0.0.1:7431=public,[::1]:7431=public',
  ]);
});
