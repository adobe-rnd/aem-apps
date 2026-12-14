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
const PAGE = [
  '<body><header></header><main><div>',
  '<h1>Welcome to {{product-name}}</h1>',
  '<p>Our new release makes publishing faster and simpler for every team.</p>',
  '<p>Install it with <code>npm install</code> and get started :adobe: in minutes.</p>',
  '<p>Read more on the <a href="https://main--da-playground--shsteimer.aem.page/drafts/translation-tester/other">other page</a>.</p>',
  '<p><a href="https://example.com/image.png">https://example.com/image.png | A red bicycle</a></p>',
  '<div class="cards"><div><div>Title</div><div>Body text</div></div></div>',
  '<div class="metadata"><div><div>Title</div><div>Sample page</div></div></div>',
  '</div></main><footer></footer>',
  '</body>',
].join('');

const DATA = {
  total: 3,
  limit: 3,
  offset: 0,
  data: [
    { key: 'greeting', value: 'Hello world' },
    { key: 'farewell', value: 'See you soon' },
    { key: 'cta', value: 'Sign up today' },
  ],
  ':type': 'sheet',
};

export const DNT_SHEET = 'dnt-content-rules';

export function buildDntConfig() {
  const data = [{ content: '{{product-name}}' }];
  return {
    [DNT_SHEET]: {
      total: data.length, limit: data.length, offset: 0, data,
    },
    ':names': [DNT_SHEET],
    ':version': 3,
    ':type': 'multi-sheet',
  };
}

export default {
  'page.html': PAGE,
  'data.json': JSON.stringify(DATA),
};
