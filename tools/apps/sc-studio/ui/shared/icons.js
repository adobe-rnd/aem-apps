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
 * S2 icons, as Experience Workspace's views draw them: an SVG `<use>` of the icon file. The
 * files are Studio's own copies (ui/img/icons), from Studio's origin, so `<use>` can read them.
 */
import { html } from 'da-lit';

const href = (name) => new URL(`../img/icons/s2-icon-${name}-20-n.svg#icon`, import.meta.url).href;

/** An S2 icon by its file's name (`more`, `close`…), coloured by the text (currentColor). */
export default (name, viewBox = '0 0 20 20') => html`<svg class="icon" viewBox=${viewBox} aria-hidden="true"><use href=${href(name)}></use></svg>`;
