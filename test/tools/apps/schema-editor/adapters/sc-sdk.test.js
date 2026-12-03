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
import { validateSchema, validateData, getSharedSchema } from '@adobe/da-sc-sdk';
import { expect } from '../expect.js';
import { COMPLETE_EXAMPLE } from '../core/model/fixtures.js';
import * as bundle from '../../../../../tools/deps/da-sc-sdk/dist/index.js';

describe('bundled SC SDK', () => {
  // A stale bundle (the package was bumped without `npm run build:da-sc-sdk`) fails here.
  it('ships a validator that agrees with the pinned @adobe/da-sc-sdk', () => {
    const bundled = bundle.validateSchema;
    const invalid = { type: 'object', properties: { a: { type: 'null' } } };

    const example = bundled({ schema: COMPLETE_EXAMPLE });
    expect(example.valid).to.equal(true);
    expect(example.schemaIssues.map(({ reason, severity }) => [reason, severity]))
      .to.deep.equal([['missing-document-schema', 'warning']]);
    expect(bundled({ schema: invalid }).valid).to.equal(false);
    [COMPLETE_EXAMPLE, invalid].forEach((schema) => {
      expect(bundled({ schema })).to.deep.equal(validateSchema({ schema }));
    });
  });

  it('ships the data validator and shared schemas of the pinned @adobe/da-sc-sdk', () => {
    const schema = { type: 'object', properties: { d: { type: 'string', format: 'date' } } };
    ['2024-02-29', '2023-02-29'].forEach((d) => {
      expect(bundle.validateData({ schema, data: { d } }))
        .to.deep.equal(validateData({ schema, data: { d } }));
    });
    [['image', '1.0.0'], ['file', '1.0.0'], ['image', '9.0.0']].forEach(([name, version]) => {
      expect(bundle.getSharedSchema({ name, version }))
        .to.deep.equal(getSharedSchema({ name, version }));
    });
  });
});
