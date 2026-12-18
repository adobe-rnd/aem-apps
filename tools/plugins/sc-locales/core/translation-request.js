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
 * What the panel sends Experience Workspace's translation service (its Google connector,
 * `translate.da.live`) for one record: the record's texts (translatableTexts) as HTML, one
 * `<div id="t{n}">` per text, in requests of at most 5000 characters, as EW's connector sends them.
 * Plain text is escaped, with its line breaks as `<br>`; rich text is sent as it is.
 *
 * Ported unchanged from SC Studio (AEMXSC/sc-studio core/model/translation-request.js).
 */

const MAX_CHUNK = 5000;

/** The language code Google takes: the base language, except Chinese, which keeps its script. */
export const googleLang = (language) => (/^zh/i.test(language) ? language : language.split('-')[0]);

/** The id of the element that carries the text at `index`. */
export const textId = (index) => `t${index}`;

const escapeHtml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const asHtml = ({ text, rich }, i) => `<div id="${textId(i)}">${rich ? text : escapeHtml(text).replaceAll('\n', '<br>')}</div>`;

/**
 * The texts' HTML, in requests of at most 5000 characters each (a longer text goes alone).
 * @param {{ text: string, rich: boolean }[]} texts
 * @returns {string[]}
 */
export const translationBatches = (texts) => texts.map(asHtml).reduce((out, part) => {
  const last = out[out.length - 1];
  return last && last.length + part.length <= MAX_CHUNK
    ? [...out.slice(0, -1), last + part] : [...out, part];
}, []);
