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
/** The kiosk's routes: the menu (`#/`) and one screen per roast (`#/roast/<path>`). */
export function route(hash) {
  let value;
  try {
    value = decodeURIComponent(hash.replace(/^#/, '')) || '/';
  } catch {
    return { view: 'menu' };
  }
  const match = value.match(/^\/roast(\/.+)$/);
  return match ? { view: 'product', path: match[1] } : { view: 'menu' };
}

/** The link to a roast's screen, its path segments encoded. */
export const roastLink = (path) => `#/roast${path.split('/').map(encodeURIComponent).join('/')}`;
