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
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addressTarget, appUrl, editingAddress, restingAddress, schemeFor,
} from '../../../../../../tools/apps/sc-studio/core/model/address.js';

test('appUrl: https, or http on localhost, on the preview tier', () => {
  assert.equal(appUrl('my-app.vercel.app/x').href, 'https://my-app.vercel.app/x?tier=preview');
  assert.equal(appUrl('localhost:3000').href, 'http://localhost:3000/?tier=preview');
  assert.equal(appUrl('https://a.test/?tier=live').searchParams.get('tier'), 'live', 'a tier given is kept');
  assert.equal(appUrl('http://a.test/'), null);
  assert.equal(appUrl(['javascript', 'alert(1)'].join(':')), null);
  assert.equal(appUrl(''), null);
});

test('restingAddress and editingAddress: no scheme; at rest no lone /', () => {
  assert.equal(restingAddress('https://a.test/'), 'a.test');
  assert.equal(restingAddress('https://a.test/p?q=1'), 'a.test/p?q=1');
  assert.equal(restingAddress('not a url'), 'not a url');
  assert.equal(editingAddress('https://a.test/'), 'a.test/');
});

test('schemeFor and addressTarget: the scheme segment, and what Enter opens', () => {
  assert.equal(schemeFor('localhost:3000', 'https://a.test/'), 'http');
  assert.equal(schemeFor('b.test', 'http://localhost:3000/'), 'https', 'only localhost is http');
  assert.equal(schemeFor('b.test'), 'https');
  assert.equal(addressTarget('b.test/x', 'https', 'https://a.test/'), 'https://b.test/x');
  assert.equal(addressTarget('http://localhost:1/', 'https', 'https://a.test/'), 'http://localhost:1/');
  assert.equal(addressTarget('localhost:1', 'https', 'https://a.test/'), 'localhost:1');
  assert.equal(addressTarget('b.test', 'https', ''), 'b.test', 'no app yet: as typed');
});
