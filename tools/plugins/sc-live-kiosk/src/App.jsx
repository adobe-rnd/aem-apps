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
import { useEffect, useRef, useState } from 'react';
import { toProduct } from './record.js';
import { route } from './route.js';
import {
  LoadError, Menu, Missing, Product,
} from './screens.jsx';

function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return hash;
}

/** What the route shows, from `content`; reloads when the content changes. */
function useScreen(content, hash, attempt) {
  const [screen, setScreen] = useState(null);
  const ticket = useRef(0);
  useEffect(() => {
    const at = route(hash);
    const load = async () => {
      ticket.current += 1;
      const mine = ticket.current;
      let next;
      try {
        if (at.view === 'product') {
          const data = await content.record(at.path);
          next = data ? { view: 'product', path: at.path, product: toProduct(data) } : { view: 'missing' };
        } else {
          next = { view: 'menu', items: await content.list() };
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(error);
        next = { view: 'error' };
      }
      if (mine === ticket.current) setScreen(next);
    };
    load();
    const off = content.onChange(load);
    return () => {
      ticket.current += 1;
      off();
    };
  }, [content, hash, attempt]);
  return screen;
}

/**
 * The Fréscopa kiosk. An ordinary React app: it reads published content through `content` and
 * knows nothing about the editor.
 * @param {{ content: ReturnType<import('./content.js').createContent>,
 *   onRender?: (view: string) => void }} props `onRender` runs after each screen is on the page,
 *   with its view: `product`, `menu`, `missing` or `error`
 */
export default function App({ content, onRender = () => {} }) {
  const hash = useRoute();
  const [attempt, setAttempt] = useState(0);
  const screen = useScreen(content, hash, attempt);

  useEffect(() => window.scrollTo(0, 0), [hash]);
  useEffect(() => { if (screen) onRender(screen.view); }, [screen, onRender]);

  switch (screen?.view) {
    case 'product':
      // A new roast starts with a fresh quantity; a draft of the same roast keeps it.
      return <Product key={screen.path} path={screen.path} product={screen.product} />;
    case 'missing': return <Missing />;
    case 'error': return <LoadError onRetry={() => setAttempt((n) => n + 1)} />;
    case 'menu': return <Menu items={screen.items} />;
    default: return null;
  }
}
