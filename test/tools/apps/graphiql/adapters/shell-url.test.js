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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createShellUrl } from '../../../../../tools/apps/graphiql/adapters/shell-url.js';

const context = {
  org: 'adobe-rnd', repo: 'aem-apps', path: 'tools/apps/graphiql/graphiql', search: '?ref=local', hash: '#/acme/web/graphql/endpoints',
};

function setup({ framed = true, blocked = false } = {}) {
  const replaced = [];
  const top = {
    location: {
      replace(url) {
        if (blocked) throw new Error('SecurityError');
        replaced.push(url);
      },
    },
  };
  const win = {
    location: { ancestorOrigins: ['https://da.live'] },
    document: { referrer: '' },
  };
  win.top = framed ? top : win;
  return { replaced, shellUrl: createShellUrl(Promise.resolve({ context }), win) };
}

describe('shell url', () => {
  it('mirrors a new route into the shell URL', async () => {
    const { replaced, shellUrl } = setup();
    await shellUrl.mirror('#/acme/web/graphql/endpoints/main');
    assert.deepEqual(replaced, [
      'https://da.live/app/adobe-rnd/aem-apps/tools/apps/graphiql/graphiql?ref=local#/acme/web/graphql/endpoints/main',
    ]);
  });

  it('skips the route the shell already shows', async () => {
    const { replaced, shellUrl } = setup();
    await shellUrl.mirror('#/acme/web/graphql/endpoints');
    await shellUrl.mirror('#/acme/web/graphql/endpoints/main');
    await shellUrl.mirror('#/acme/web/graphql/endpoints/main');
    assert.equal(replaced.length, 1);
  });

  it('does nothing outside the shell', async () => {
    const { replaced, shellUrl } = setup({ framed: false });
    await shellUrl.mirror('#/acme/web/graphql/endpoints/main');
    assert.deepEqual(replaced, []);
  });

  it('tolerates a blocked navigation', async () => {
    const { shellUrl } = setup({ blocked: true });
    await assert.doesNotReject(shellUrl.mirror('#/acme/web/graphql/endpoints/main'));
  });
});
