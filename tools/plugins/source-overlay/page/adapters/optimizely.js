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
// Built-in adapter: Optimizely Web experiments that are active on this page.
(() => {
  const { aemSourceOverlay: overlay } = window;

  function collect(ctx) {
    const { optimizely } = ctx.window;
    if (!optimizely || typeof optimizely.get !== 'function') return [];
    const regions = [];
    try {
      const state = optimizely.get('state');
      const { experiments } = optimizely.get('data');
      const variations = state.getVariationMap();
      state.getActiveExperimentIds().forEach((id) => {
        const experiment = experiments[id] || {};
        const chosen = (variations[id] || {}).id;
        const variation = (experiment.variations || []).find((v) => v.id === chosen);
        if (!variation) return;
        const label = `Optimizely "${experiment.name || id}" / "${variation.name || variation.id}"`;
        const changes = (variation.actions || []).flatMap((action) => action.changes || []);
        changes.forEach((change) => {
          const selector = (change.selector || '').trim();
          if (!selector || /^head$/i.test(selector)) {
            ctx.note(`${label}: ${change.type || 'a change'} without a place on the page, not boxed`);
            return;
          }
          const { elements, problem } = ctx.select(selector);
          if (problem) ctx.note(`${label}: "${selector}" matches nothing on this page`);
          elements.forEach((element) => regions.push({
            kind: 'optimizely',
            element,
            label,
            details: [`Type: ${change.type}`, `Selector: ${selector}`, `Experiment: ${id}`],
          }));
        });
      });
    } catch (e) {
      ctx.note(`Could not read Optimizely: ${e.message}`);
    }
    return regions;
  }

  overlay.register({
    id: 'optimizely',
    kinds: { optimizely: { label: 'Optimizely', color: '#7d4e00' } },
    order: 50,
    collect,
  });
})();
