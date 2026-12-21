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
import { createContent } from './content.js';
import { toProduct } from './record.js';
import {
  errorView, menuView, missingView, mount, productView,
} from './render.js';

/**
 * The Fréscopa kiosk: a menu of roasts (`#/`) and one screen per roast (`#/roast/<path>`).
 * An ordinary website: it reads published content and knows nothing about the editor, apart
 * from the one line at the end of this file.
 */

/** The route in `hash`: the menu, or the roast at a site path. */
export function route(hash) {
  const value = decodeURIComponent(hash.replace(/^#/, '')) || '/';
  const match = value.match(/^\/roast(\/.+)$/);
  return match ? { view: 'product', path: match[1] } : { view: 'menu' };
}

export function start(root, { content = createContent() } = {}) {
  const renderListeners = new Set();
  const show = mount(root);
  let qty = 1;
  let current = '';
  let ticket = 0;

  async function update() {
    ticket += 1;
    const mine = ticket;
    const at = route(window.location.hash);
    let view;
    try {
      if (at.view === 'product') {
        const data = await content.record(at.path);
        const onQty = (n) => { qty = n; update(); };
        view = data
          ? productView({
            path: at.path, product: toProduct(data), qty, onQty,
          })
          : missingView();
      } else {
        view = menuView(await content.list());
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(error);
      view = errorView(update);
    }
    if (mine !== ticket) return;
    await show(view);
    if (mine !== ticket) return;
    renderListeners.forEach((listener) => listener());
  }

  window.addEventListener('hashchange', () => {
    if (window.location.hash !== current) {
      current = window.location.hash;
      qty = 1;
      window.scrollTo(0, 0);
    }
    update();
  });
  content.onChange(update);
  current = window.location.hash;
  update();

  /** Calls `listener` after each render. Returns an unsubscribe function. */
  const onRender = (listener) => {
    renderListeners.add(listener);
    return () => renderListeners.delete(listener);
  };

  return {
    content,
    root,
    onRender,
    /** Resolves after the next render. */
    rendered: () => new Promise((resolve) => {
      const off = onRender(() => { off(); resolve(); });
    }),
  };
}

const site = start(document.querySelector('main'));

// The website's only change for the live preview: inside a frame, load the preview adapter.
if (window.parent !== window) {
  import('./preview.js').then(({ connectPreview }) => connectPreview(site));
}
