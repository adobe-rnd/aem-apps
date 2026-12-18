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
/** The signed-in author's email, from their IMS profile ('' when it can't be read). */
export default async function imsEmail(token) {
  const r = await fetch('https://ims-na1.adobelogin.com/ims/profile/v1', { headers: { Authorization: `Bearer ${token}` } })
    .catch(() => null);
  if (!r?.ok) return '';
  return (await r.json().catch(() => null))?.email ?? '';
}
