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
/*
 * da-form: the block Experience Workspace writes at the top of every structured content record
 * (x-schema-name, title, …). It's bookkeeping for the editor, not page content. This block:
 *   - removes it from the page;
 *   - gives the page the record's title (the served <title> is the first label,
 *     such as "x-schema-name");
 *   - stops the record's objects and list items (blocks linked as self://#…) from loading as blocks
 *     of their own: the record's block, named after its schema, draws them with readRecord().
 *
 * From adobe-rnd/aem-apps tools/apps/sc-studio/templates/blocks/da-form. Copy the folder as it is.
 */
import { formValue, linkedBlocks } from './sc-record.js';

function setTitle(title) {
  if (!title) return;
  document.title = title;
  document.querySelectorAll('meta[property="og:title"], meta[name="twitter:title"]')
    .forEach((meta) => meta.setAttribute('content', title));
}

export default function decorate(block) {
  setTitle(formValue(block, 'title'));
  linkedBlocks(block.closest('main') ?? document).forEach((nested) => {
    nested.dataset.blockStatus = 'loaded'; // aem.js skips loaded blocks
    nested.hidden = true; // until the record's block reads and removes it
  });
  (block.closest('.da-form-wrapper') ?? block).remove();
}
