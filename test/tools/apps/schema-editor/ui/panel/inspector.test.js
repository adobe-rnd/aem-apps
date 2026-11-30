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
import { expect } from '../../expect.js';
import { sectionsFor } from '../../../../../../tools/apps/schema-editor/ui/panel/inspector.js';
import { createSchemaModel, documentRole } from '../../../../../../tools/apps/schema-editor/core/model/document.js';
import { findNode } from '../../../../../../tools/apps/schema-editor/core/model/query.js';

describe('inspector sections of a document schema (Helix 6)', () => {
  const model = createSchemaModel({ name: 'article', title: 'Article', document: true });
  const [metadata, data] = model.root.children;
  const sections = (node) => sectionsFor(findNode(model, node.id), documentRole(model, node.id));

  it('only explains the metadata, which is read-only', () => {
    expect(sections(metadata)).to.deep.equal(['metadata']);
    expect(sections(metadata.children[0])).to.deep.equal(['metadata']);
  });

  it('lets data change what it holds, but not be reused or made optional', () => {
    const ids = sections(data);
    expect(ids).to.include('data');
    expect(ids).to.not.include('behavior');
    expect(ids).to.not.include('reuse');
  });

  it('offers a detach, not the Group or List choice, when data uses a component', () => {
    const ref = { ...data, kind: 'ref', refDefId: 'def-1' };
    const entry = { ...findNode(model, data.id), node: ref };
    const ids = sectionsFor(entry, documentRole(model, data.id));
    expect(ids).to.deep.equal(['general', 'reference', 'advanced']);
  });
});
