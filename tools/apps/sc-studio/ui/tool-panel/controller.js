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
 * The tool panel on the right of Studio's frame (ui/tool-panel, <sc-tool-panel>), as Experience
 * Workspace's page editor and form have it. Page mode: Properties, Outline, Files, Page and
 * Versions; record mode: Info, Versions, Locales and References (its Outline stays beside the
 * form).
 * It closes from its header; while it is closed, the canvas header shows the button that opens
 * it again, on the view it last showed.
 */
import './tool-panel.js';

/**
 * @param {object} o
 * @param {HTMLElement} o.panel the <sc-tool-panel>
 * @param {HTMLElement} o.header the <sc-canvas-header>: its show-info button reopens the panel
 * @param {{ id: string, label: string, el: HTMLElement, onShow?: () => void }[]} o.views
 *   in tab order; `onShow` draws a view each time it is shown
 * @returns {{ show: (id: string) => void, active: () => string, refresh: () => void,
 *   update: (id: string, o: { off?: boolean, badge?: string, alert?: string }) => void }}
 */
export default function startTools({ panel, header, views }) {
  views.forEach(({ id, label, el }) => {
    el.dataset.view = id;
    el.setAttribute('aria-label', label);
    el.hidden = false;
  });
  panel.replaceChildren(...views.map((v) => v.el));
  const shown = () => views.find((v) => v.id === panel.active)?.onShow?.();

  function show(id) {
    panel.hidden = false;
    header.infoOpen = true;
    panel.active = id;
    shown();
  }
  panel.addEventListener('view', shown);
  panel.addEventListener('close', () => {
    panel.hidden = true;
    header.infoOpen = false;
    header.focusInfoToggle();
  });
  header.addEventListener('show-info', () => show(panel.active));
  header.infoAvailable = true;
  show(views[0].id);

  return {
    show,
    active: () => panel.active,
    /** Draws the view shown again, when what it shows has changed. */
    refresh: () => { if (!panel.hidden) shown(); },
    /** Takes a view's tab away (`off`) or gives it back, and sets or clears its tab's badge. */
    update(id, tab) {
      panel.setTab(id, tab);
      // a view taken away while shown gives way to the first, without opening a closed panel
      if (tab.off && panel.active === id) {
        panel.active = views[0].id;
        if (!panel.hidden) shown();
      }
    },
  };
}
