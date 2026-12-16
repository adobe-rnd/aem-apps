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
 * Experience Workspace's toast (da-nx nx2 `blocks/shared/toast`), as schema-editor's
 * ui/shared/toast.js shows it: Preview and Publish confirm with it, or say what went wrong.
 */
import getNx2 from './nx.js';

const {
  showToast, VARIANT_ERROR, VARIANT_SUCCESS, VARIANT_WARNING,
} = await import(`${getNx2()}/blocks/shared/toast/toast.js`);

const VARIANTS = { success: VARIANT_SUCCESS, warning: VARIANT_WARNING, error: VARIANT_ERROR };

/** Shows EW's toast: kind is 'success', 'warning' or 'error'. */
// eslint-disable-next-line import/prefer-default-export
export function toast(text, kind = 'success') {
  showToast({ text, variant: VARIANTS[kind] ?? VARIANT_SUCCESS });
}
