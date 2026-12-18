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
 * Experience Workspace's Spectrum 2 UI library (da-nx nx2), as its own apps load it. Studio's
 * views are Lit elements built from nx2's components and styles, so they look as EW's do.
 */
const NX = 'https://da.live/nx';

/**
 * Base URL of da-nx's nx2 build, as schema-editor's ui/shared/nx.js has it: modules load as
 * `await import(`${getNx2()}/…`)`, never by a literal URL (lint enforces it). nx2 is expected
 * to become nx; then this returns `NX` and nothing else changes.
 */
export default function getNx2() { return `${NX}2`; }

// nx2's components draw their icons (the dialog's close…) from codeBase/img/icons: Studio's own
// copies, so they load from Studio's origin
const { setConfig } = await import(`${getNx2()}/scripts/nx.js`);
await setConfig({ codeBase: new URL('..', import.meta.url).href.replace(/\/$/, '') });
