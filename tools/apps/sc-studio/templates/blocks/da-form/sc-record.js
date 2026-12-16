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
 * Reads a structured content record from the page Edge Delivery renders for it.
 *
 * Experience Workspace renders a record as blocks, one row per field (label | value):
 *   <div class="da-form">…x-schema-name, title…</div>          bookkeeping (da-form.js removes it)
 *   <div class="offer">                                        the record, named after its schema
 *     <div><div><h3>headline</h3></div><div>Spring sale</div></div>
 *     <div><div><h3>cta</h3></div><div>self://#cta-1</div></div>               an object
 *     <div><div><h3>tags</h3></div><div><ul><li>new</li></ul></div></div>        a list
 *     <div><div><h3>items</h3></div><div><ul><li>self://#items-2</li>…</ul></div></div>
 *   </div>
 *   <div class="cta cta-1">…label, url…</div>       objects and list items: their own blocks
 *
 * readRecord(block) turns that back into the record's data, as plain JSON:
 *   { headline: 'Spring sale', cta: { label, url }, tags: ['new'], items: [{ … }] }
 * Values are strings (numbers and booleans too); an image is its URL. Rich text keeps its text.
 *
 * From adobe-rnd/aem-apps tools/apps/sc-studio/templates/blocks/da-form. Copy the folder as it is.
 */

const SELF = /^self:\/\/#([\w-]+)$/;

const fieldRows = (block) => [...block.children].filter((row) => row.children.length >= 2);

// [class~=…] also takes a class that starts with a digit; the id is only [\w-], so no quoting issue
const byClass = (root, id) => root.querySelector(`[class~="${id}"]`);

/** The block a "self://#<name>-<n>" value points to (it carries the class <name>-<n>). */
function linkedBlock(text, root) {
  const [, id] = SELF.exec(text) ?? [];
  return id ? byClass(root, id) : null;
}

function readBlock(block, root, used) {
  const data = {};
  fieldRows(block).forEach((row) => {
    const key = row.children[0].textContent.trim();
    // eslint-disable-next-line no-use-before-define
    if (key) data[key] = readCell(row.children[1], root, used);
  });
  return data;
}

function readText(text, root, used) {
  const nested = linkedBlock(text, root);
  if (!nested) return SELF.test(text) ? null : text;
  if (used.has(nested)) return null; // a record never links to itself; stop instead of looping
  used.add(nested);
  return readBlock(nested, root, used);
}

function readCell(cell, root, used) {
  const only = cell.children.length === 1 ? cell.firstElementChild : null;
  if (only && /^(UL|OL)$/.test(only.tagName)) {
    return [...only.children].map((li) => readText(li.textContent.trim(), root, used));
  }
  const text = cell.textContent.trim();
  const img = cell.querySelector('img');
  if (!text && img) return img.getAttribute('src');
  return readText(text, root, used);
}

/**
 * The record a block shows, as JSON. Removes the blocks of its objects and list items from the
 * page, since the record's block draws them.
 */
export function readRecord(block) {
  const root = block.closest('main') ?? block.ownerDocument;
  const used = new Set();
  const data = readBlock(block, root, used);
  used.forEach((nested) => {
    const wrapper = nested.parentElement;
    (wrapper?.classList.contains(`${nested.className.split(' ')[0]}-wrapper`) ? wrapper : nested).remove();
  });
  return data;
}

/** Every block a record links to with self://#…, so they aren't loaded as blocks of their own. */
export function linkedBlocks(root) {
  const found = new Set();
  root.querySelectorAll('div > div > div').forEach((cell) => {
    const texts = cell.querySelector('li') ? [...cell.querySelectorAll('li')].map((li) => li.textContent) : [cell.textContent];
    texts.forEach((t) => {
      const nested = linkedBlock(t.trim(), root);
      if (nested) found.add(nested);
    });
  });
  return [...found];
}

/** A row's value from the da-form block (x-schema-name, title, …), or ''. */
export function formValue(block, name) {
  const row = fieldRows(block).find((r) => r.children[0].textContent.trim() === name);
  return row?.children[1].textContent.trim() ?? '';
}
