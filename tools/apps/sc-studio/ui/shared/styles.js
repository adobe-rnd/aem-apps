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
 * The nx2 sheets every view adopts: its S2 buttons, form controls and spinner. The page itself
 * links nx2's styles.css (sc-studio.html), whose tokens (`--s2-*`) all of them read.
 */
import getNx2 from './nx.js';

const nx2 = getNx2();
const { loadStyle } = await import(`${nx2}/utils/utils.js`);

export const [buttons, form, spinner] = await Promise.all(
  ['buttons', 'form', 'spinner'].map((name) => loadStyle(`${nx2}/styles/${name}.css`)),
);

// the "···" button and its menu: Studio's own, in the same S2 values
export const menu = await loadStyle(new URL('./menu.css', import.meta.url).href);

// a status as an S2 badge, tinted by its tone: Studio's own, for Info and Locales
export const badge = await loadStyle(new URL('./badge.css', import.meta.url).href);

export { loadStyle };
