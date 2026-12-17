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
/* eslint-disable import/no-unresolved, import/prefer-default-export */
import { html } from 'da-lit';
import { DEVICES } from '../content/config.js';

/**
 * A screen of the device's shape, as large as the pane allows. Inside, sizes use container
 * units (cqi), so a page scales like the physical screen without transforms.
 * @param {{ page: string, label: string, device: keyof DEVICES }} page
 * @param {unknown} content the page template
 */
export function deviceFrame({ page, label, device }, content) {
  const { width, height } = DEVICES[device] ?? DEVICES.desktop;
  return html`
    <section class="screen" data-page=${page} data-device=${device} aria-label=${`${label} preview`}
      style=${`--screen-width: ${width}; --screen-height: ${height}`}>
      ${content}
    </section>`;
}
