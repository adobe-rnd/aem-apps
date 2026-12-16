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
import { expect } from '../expect.js';
import {
  SCREENS, parseRoute, routeHash, sameRoute,
} from '../../../../../tools/apps/schema-editor/core/routes.js';
import { SITE } from '../fixtures.js';

describe('schema routes', () => {
  it('maps a missing hash or site to the none screen', () => {
    expect(parseRoute(null)).to.deep.equal({ screen: SCREENS.NONE });
    expect(parseRoute({ org: 'adobe', site: null })).to.deep.equal({ screen: SCREENS.NONE, org: 'adobe' });
  });

  it('maps an org or site that is not a single path segment to the none screen', () => {
    expect(parseRoute({ org: '..', site: 'docs' })).to.deep.equal({ screen: SCREENS.NONE });
    expect(parseRoute({ org: 'adobe', site: 'a%2Fb' })).to.deep.equal({ screen: SCREENS.NONE, org: 'adobe' });
    expect(parseRoute({ org: 'adobe', site: '.' })).to.deep.equal({ screen: SCREENS.NONE, org: 'adobe' });
  });

  it('maps org/site and the schemas section to the browse screen', () => {
    const browse = { screen: SCREENS.BROWSE, ...SITE };
    expect(parseRoute({ ...SITE, path: null })).to.deep.equal(browse);
    expect(parseRoute({ ...SITE, path: 'schemas' })).to.deep.equal(browse);
    expect(parseRoute({ ...SITE, path: 'schemas/a/b' })).to.deep.equal(browse);
    expect(parseRoute({ ...SITE, path: 'other/card' })).to.deep.equal(browse);
  });

  it('maps org/site/schemas/name to the author screen, stripping .html', () => {
    const route = parseRoute({ ...SITE, path: 'schemas/product-card.html' });
    expect(route).to.deep.equal({
      screen: SCREENS.AUTHOR, ...SITE, name: 'product-card',
    });
  });

  it('still opens the earlier org/site/name links', () => {
    expect(parseRoute({ ...SITE, path: 'product-card' })).to.deep.equal({
      screen: SCREENS.AUTHOR, ...SITE, name: 'product-card',
    });
  });

  it('falls back to browse for an invalid schema name', () => {
    const route = parseRoute({ ...SITE, path: 'schemas/Bad Name' });
    expect(route.screen).to.equal(SCREENS.BROWSE);
    expect(route.invalidName).to.equal('Bad Name');
  });

  it('builds hashes back', () => {
    expect(routeHash({ ...SITE })).to.equal('#/adobe/docs/schemas');
    expect(routeHash({ ...SITE, name: 'card' })).to.equal('#/adobe/docs/schemas/card');
    expect(routeHash({})).to.equal('#');
  });

  it('round-trips through parseRoute', () => {
    const route = {
      screen: SCREENS.AUTHOR, org: 'a', site: 'b', name: 'c',
    };
    const [, org, site, ...path] = routeHash(route).split('/');
    expect(sameRoute(parseRoute({ org, site, path: path.join('/') }), route)).to.equal(true);
  });

  it('compares routes', () => {
    const a = { screen: SCREENS.BROWSE, org: 'a', site: 'b' };
    expect(sameRoute(a, { ...a })).to.equal(true);
    expect(sameRoute(a, { ...a, site: 'c' })).to.equal(false);
    expect(sameRoute(a, undefined)).to.equal(false);
  });
});
