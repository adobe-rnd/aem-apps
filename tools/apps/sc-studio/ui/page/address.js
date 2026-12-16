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
 * Page mode's address: the app's location as Universal Editor shows it (the address follows the
 * app as you navigate in it), opening an app by its URL, and remembering the last one.
 */
import { appUrl } from '../../core/model/address.js';

const LAST_APP = 'sc-studio.app';

/** The last app opened (no argument), or remembers `value`. Storage may be blocked. */
export function remember(value) {
  try {
    if (value === undefined) return window.localStorage.getItem(LAST_APP) ?? '';
    window.localStorage.setItem(LAST_APP, value);
  } catch {
    // storage blocked: the address bar just starts empty
  }
  return '';
}

/**
 * @param {object} ctx page mode's context (page.js)
 * @returns {{ showLocation: (href: string) => void, open: (input: string) => void }}
 */
export function createAddress({
  state, header, frame, setStatus,
}) {
  let opens = 0;

  /** Like Universal Editor's location: the address follows the app as you navigate in it. */
  function showLocation(href) {
    let url;
    try {
      url = new URL(href);
    } catch {
      return;
    }
    if (url.origin !== state.origin) return;
    header.openHref = url.href;
    url.searchParams.delete('tier'); // Studio adds it; the author never typed it
    state.href = url.href;
    header.href = url.href; // the bar shows it at rest, not while the author types
  }

  function open(input) {
    const url = appUrl(input);
    if (!url) {
      setStatus('Enter the app\'s address, e.g. my-app.vercel.app or localhost:3001', 'err');
      return;
    }
    Object.assign(state, {
      origin: url.origin, org: '', site: '', allowed: false, check: null,
    });
    header.openHref = url.href;
    opens += 1;
    const opened = opens; // a later open wins
    if (document.readyState === 'complete') frame.src = url.href;
    else window.addEventListener('load', () => { if (opened === opens) frame.src = url.href; }, { once: true });
    showLocation(url.href);
    remember(state.href);
    setStatus('Opening the app…');
  }

  return { showLocation, open };
}
