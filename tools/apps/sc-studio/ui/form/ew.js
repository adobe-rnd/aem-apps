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
 * Experience Workspace's form, loaded from da.live as Studio loads nx2. da-live's modules find
 * nx2 through its scripts/utils.js, which da.live's own pages point at nx2 on start: Studio
 * does the same before they load.
 */
export const DA = 'https://da.live';

const { setNx } = await import(`${DA}/scripts/utils.js`);
setNx(`${DA}/nx`, { hostname: 'da.live', search: '' });

export const [{ NAV_ORIGIN }] = await Promise.all([
  import(`${DA}/blocks/form/events.js`),
  import(`${DA}/blocks/form/views/editor.js`),
]);

/** EW's field view, <ew-form-fields>, to extend. */
export const EwFormFields = customElements.get('ew-form-fields');
