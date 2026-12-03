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
// JSON text as template parts for a `<pre>`, each token in a `tok-<type>` span coloured by
// `highlightStyles`. Kept apart from json-tokens.js, which stays free of lit so it is unit-tested.

import { html } from 'da-lit';
import { loadStyle } from './styles.js';
import { jsonTokens } from './json-tokens.js';

export const highlightStyles = await loadStyle(new URL('./json-highlight.css', import.meta.url).href);

export const highlightJson = (json) => jsonTokens(json)
  .map(({ text, type }) => (type ? html`<span class="tok-${type}">${text}</span>` : text));
