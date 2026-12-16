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
 * Page mode's address bar, as Universal Editor's location: at rest the app's host and path;
 * while typing, the scheme as its own segment (http for localhost, the app's own otherwise).
 */

export const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const hostOf = (typed) => typed.split(/[:/]/)[0];

/**
 * An http(s) app URL, opened on the preview tier (drafts and previewed records). A bare
 * host gets a scheme, as in Universal Editor: http for localhost, https otherwise.
 * @param {string} input
 * @returns {URL | null} null for anything else than https, or http on localhost
 */
export function appUrl(input) {
  const text = String(input ?? '').trim();
  const local = LOCAL_HOST.test(hostOf(text));
  let url;
  try {
    url = new URL(HAS_SCHEME.test(text) ? text : `${local ? 'http' : 'https'}://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && !(LOCAL_HOST.test(url.hostname) && url.protocol === 'http:')) return null;
  if (!url.searchParams.has('tier')) url.searchParams.set('tier', 'preview');
  return url;
}

/** The location at rest: host and path, no scheme (as Universal Editor shows it). */
export function restingAddress(href) {
  try {
    const url = new URL(href);
    return `${url.host}${url.pathname === '/' ? '' : url.pathname}${url.search}`;
  } catch {
    return href ?? '';
  }
}

/** The address to edit: everything after the scheme. */
export function editingAddress(href) {
  const url = new URL(href);
  return `${url.host}${url.pathname}${url.search}`;
}

/**
 * The scheme segment while typing: localhost is http; other hosts keep the app's (http
 * becomes https: only localhost may be http).
 * @param {string} typed what's in the box
 * @param {string} [href] the app's address now
 */
export function schemeFor(typed, href) {
  const current = href ? new URL(href).protocol.slice(0, -1) : 'https';
  return LOCAL_HOST.test(hostOf(typed.trim())) ? 'http' : current.replace(/^http$/, 'https');
}

/**
 * What to open when the author presses Enter: what they typed, with the scheme segment in
 * front unless they typed one (or it's localhost, always http) or no app is open yet.
 */
export function addressTarget(typed, scheme, href) {
  const text = typed.trim();
  const own = HAS_SCHEME.test(text) || LOCAL_HOST.test(hostOf(text));
  return own || !href ? text : `${scheme}://${text}`;
}
