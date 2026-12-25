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
const entities = {
  '&amp;': '&', '&#x26;': '&', '&lt;': '<', '&#x3C;': '<', '&gt;': '>',
};

// The part of the DOM that the search uses, for well-formed HTML. It selects tags and classes only.
export default function DOMParser() {
  this.parseFromString = (html) => {
    const elements = [];
    const querySelectorAll = (selectors) => elements
      .filter(({ names }) => selectors.split(', ').some((selector) => names.includes(selector)));
    const querySelector = (selectors) => querySelectorAll(selectors)[0] ?? null;
    const doc = { textContent: '', querySelectorAll, querySelector };
    const open = [doc];
    Array.from(html.matchAll(/<!--.*?-->|<(\/?)(\w+)((?:"[^"]*"|[^">])*)>|[^<]+/g)).forEach(([text, close, tag, attributes]) => {
      if (text.startsWith('<!--')) return;
      if (!tag) {
        const decoded = text.replace(/&\S+?;/g, (entity) => entities[entity]);
        open.forEach((element) => { element.textContent += decoded; });
      } else if (close) open.pop();
      else {
        const parents = [...open];
        const classes = attributes.match(/ class="([^"]*)"/)?.[1].split(' ') ?? [];
        const element = {
          names: [tag, ...classes.map((name) => `.${name}`)],
          textContent: '',
          querySelector,
          cloneNode: () => element,
          remove: () => parents.forEach((parent) => {
            parent.textContent = parent.textContent.replace(element.textContent, '');
          }),
        };
        elements.push(element);
        if (!['br', 'img'].includes(tag)) open.push(element);
      }
    });
    return Object.assign(doc, { documentElement: doc });
  };
}
