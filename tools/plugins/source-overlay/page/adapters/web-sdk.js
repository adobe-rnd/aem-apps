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
// Built-in adapter: Adobe Target and Adobe Journey Optimizer decisions, read from the
// recorded Web SDK (Edge) traffic.
(() => {
  const { aemSourceOverlay: overlay } = window;
  const EXPERIENCE = 'https://experience.adobe.com/#/@';
  const MAX_PER_SELECTOR = 20;
  const KINDS = {
    target: { label: 'Target', color: '#bf3989' },
    ajo: { label: 'Journey Optimizer', color: '#cf222e' },
    ajoSlot: { label: 'AJO slot (empty)', color: '#cf222e', dashed: true },
  };

  // Site code (config callbacks) must not be able to stop the adapter.
  function attempt(fn, ...args) {
    try {
      return typeof fn === 'function' ? fn(...args) : undefined;
    } catch (e) {
      return undefined;
    }
  }

  const link = (label, href) => (href ? [{ label, href }] : []);

  function targetLinks(config, proposition) {
    const target = config.target || {};
    if (typeof target.activityUrl === 'function') {
      return link('Target activity', attempt(target.activityUrl, proposition));
    }
    return target.tenant ? link('Target activities', `${EXPERIENCE}${target.tenant}/target/activities`) : [];
  }

  function ajoLinks(config, proposition) {
    const ajo = config.ajo || {};
    if (typeof ajo.campaignUrl === 'function') {
      return link('AJO campaign', attempt(ajo.campaignUrl, proposition));
    }
    if (ajo.tenant && ajo.sandbox && proposition.campaignId) {
      const base = `${EXPERIENCE}${ajo.tenant}/sname:${ajo.sandbox}/journey-optimizer/campaigns`;
      return link('AJO campaign', `${base}/summary/${proposition.campaignId}`);
    }
    return ajo.tenant ? link('AJO campaigns', `${EXPERIENCE}${ajo.tenant}/journey-optimizer/campaigns`) : [];
  }

  function targetLabel(proposition, item) {
    const activity = item.meta['activity.name'];
    const experience = item.meta['experience.name'];
    if (activity && experience) return `Target "${activity}" / "${experience}"`;
    return activity ? `Target "${activity}"` : `Target activity ${proposition.activityId}`;
  }

  function targetNames(proposition) {
    return [...new Set(proposition.items
      .flatMap((item) => [item.meta['activity.name'], item.meta['experience.name']]).filter(Boolean))];
  }

  // Elements of an AJO code-based surface: the site's own lookup first, then the
  // data-ajo-surface convention and an id.
  function ajoElements(ctx, proposition) {
    const resolve = ctx.config.ajo && ctx.config.ajo.resolveSurface;
    const custom = attempt(resolve, proposition.scope, ctx.document, proposition);
    if (custom && custom.length) return [...custom];
    const { scope } = proposition;
    const fragment = scope.includes('#') ? scope.slice(scope.indexOf('#')) : '';
    const marked = (value) => [...ctx.document.querySelectorAll('[data-ajo-surface]')]
      .filter((element) => element.getAttribute('data-ajo-surface') === value);
    const byId = fragment ? ctx.document.getElementById(fragment.slice(1)) : null;
    return [...new Set([...(fragment ? marked(fragment) : []), ...marked(proposition.scope), byId])]
      .filter(Boolean);
  }

  function selectorItems(ctx, proposition, {
    kind, labelOf, links, displayed,
  }) {
    const regions = [];
    // click items are metrics (Target counts clicks on them), not content
    const clicks = proposition.items.filter((item) => item.type === 'click');
    if (clicks.length) {
      const what = clicks.length === 1 ? 'click metric' : 'click metrics';
      ctx.note(`${labelOf(clicks[0])}: ${clicks.length} ${what}, not content, not boxed`);
    }
    proposition.items.filter((item) => item.type !== 'click').forEach((item) => {
      const label = labelOf(item);
      if (!item.selector || (item.type === 'customCode' && /^head$/i.test(item.selector.trim()))) {
        if (kind === 'target') ctx.note(`${label}: custom code without a place on the page, not boxed`);
        return;
      }
      const { elements, problem } = ctx.select(item.selector);
      if (problem) {
        const text = problem === 'invalid' ? 'is not a valid selector' : 'matches nothing on this page';
        ctx.note(`${label}: "${item.selector}" ${text}`);
      }
      if (elements.length > MAX_PER_SELECTOR) {
        ctx.note(`${label}: "${item.selector}" matches ${elements.length} elements, boxed the first ${MAX_PER_SELECTOR}`);
      }
      elements.slice(0, MAX_PER_SELECTOR).forEach((element) => regions.push({
        kind,
        element,
        label,
        details: [
          `Type: ${item.type}`, `Selector: ${item.selector}`, `Scope: ${proposition.scope}`,
          `Displayed: ${displayed ? 'yes' : 'no'}`,
        ],
        links,
      }));
    });
    return regions;
  }

  function ajoSlots(ctx, proposition, { label, displayed, links }) {
    const elements = ajoElements(ctx, proposition);
    if (!elements.length) ctx.note(`${label}: no element found for ${proposition.scope}`);
    const kind = proposition.items.length ? 'ajo' : 'ajoSlot';
    const details = [
      `Surface: ${proposition.scope}`, `Offer items: ${proposition.items.length}`,
      `Displayed: ${displayed ? 'yes' : 'no'}`,
    ];
    return elements.map((element) => ({
      kind, element, label, details, links,
    }));
  }

  function decide(ctx, proposition) {
    const displayed = ctx.edge.displayed.has(proposition.id);
    const decision = {
      provider: proposition.provider,
      scope: proposition.scope,
      activityId: proposition.activityId,
      experienceId: proposition.experienceId,
      names: [],
      displayed,
      items: proposition.items.length,
      boxed: 0,
    };
    let regions = [];
    if (proposition.provider === 'TGT') {
      decision.names = targetNames(proposition);
      regions = selectorItems(ctx, proposition, {
        kind: 'target',
        labelOf: (item) => targetLabel(proposition, item),
        links: targetLinks(ctx.config, proposition),
        displayed,
      });
    } else if (proposition.provider === 'AJO') {
      const described = attempt(ctx.config.ajo && ctx.config.ajo.describe, proposition);
      const label = described ? `AJO ${described}` : `AJO campaign ${proposition.campaignId}`;
      const links = ajoLinks(ctx.config, proposition);
      decision.names = described ? [described] : [];
      regions = proposition.items.some((item) => item.selector)
        ? selectorItems(ctx, proposition, {
          kind: 'ajo', labelOf: () => label, links, displayed,
        })
        : ajoSlots(ctx, proposition, { label, displayed, links });
    } else {
      ctx.note(`Left out a ${proposition.provider} decision for ${proposition.scope}`);
    }
    decision.boxed = regions.length;
    ctx.decisions.push(decision);
    return regions;
  }

  function collect(ctx) {
    if (!ctx.edge) {
      ctx.note('Turn on recording to see Target and Journey Optimizer decisions');
      return [];
    }
    if (!ctx.edge.propositions.length) {
      ctx.note(ctx.edge.requests
        ? 'The recorded Web SDK responses hold no Target or Journey Optimizer decisions'
        : 'No Web SDK requests were recorded');
      return [];
    }
    return ctx.edge.propositions.flatMap((proposition) => decide(ctx, proposition));
  }

  overlay.register({
    id: 'web-sdk', kinds: KINDS, order: 30, collect,
  });
})();
