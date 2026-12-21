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
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { createContent } from './content.js';

const root = document.querySelector('main');
const content = createContent();
const renderListeners = new Set();
const notifyRender = (view) => renderListeners.forEach((listener) => listener(view));

createRoot(root).render(
  <StrictMode>
    <App content={content} onRender={notifyRender} />
  </StrictMode>,
);

// The website's only change for the live preview: inside a frame, load the preview adapter.
// The bundler splits it into its own file, so outside the editor it is never fetched.
if (window.parent !== window) {
  const onRender = (listener) => {
    renderListeners.add(listener);
    return () => renderListeners.delete(listener);
  };
  const site = {
    content,
    root,
    onRender,
    // Settles with the next screen: rejects when it is the error screen, as the draft isn't shown.
    rendered: () => new Promise((resolve, reject) => {
      const off = onRender((view) => {
        off();
        if (view === 'error') reject(new Error('The kiosk could not show the record.'));
        else resolve();
      });
    }),
  };
  import('./preview.js').then(({ connectPreview }) => connectPreview(site));
}
