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
 * A site's locations, as Multi-site Management (aem-apps msm-next) defines them in the site
 * config's `locations` sheet: one row per location folder, naming its source. Studio reads the
 * same sheet, so there is one setup for pages and records:
 *
 *   | path   | language | label             | source | actions   | missingPages |
 *   | /en-us | en-US    | United States     |        |           |              |
 *   | /fr-ca | fr-CA    | Canada (French)   | /en-us | translate | linked       |
 *
 * A record has the same path in every location (`/en-us/offers/spring` and `/fr-ca/offers/spring`),
 * as Multi-site Management requires. A location set to `missingPages: linked` serves its source's
 * record until it has its own copy. Sources in another site (`site:/path`) aren't followed here.
 */

const MAX_CHAIN = 6; // a location and up to five sources, as Multi-site Management allows

const folder = (value) => {
  const p = `/${String(value ?? '').trim().replace(/^\/+|\/+$/g, '')}`;
  return p === '/' ? '/' : p;
};

/** The `locations` sheet's rows as locations; rows without a language are left out. */
export function parseLocations(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => typeof r?.language === 'string' && r.language.trim())
    .map((r) => {
      const source = String(r.source ?? '').trim();
      return {
        path: folder(r.path),
        language: r.language.trim(),
        label: String(r.label ?? '').trim() || r.language.trim(),
        source: source && !source.includes(':') ? folder(source) : '',
        actions: String(r.actions ?? '').split(',').map((a) => a.trim()).filter(Boolean),
        linked: String(r.missingPages ?? '').trim() === 'linked',
      };
    });
}

/** The location a path is in: the longest folder that contains it, or null. */
export function locationOf(path, locations) {
  return [...locations]
    .filter((l) => l.path === '/' || path === l.path || path.startsWith(`${l.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}

const within = (path, loc) => (loc.path === '/' ? path : path.slice(loc.path.length));
const join = (loc, rel) => (loc.path === '/' ? rel : `${loc.path}${rel}`);

/** The same record in every location of the site: [{ location, path }], the given one included. */
export function counterparts(path, locations) {
  const home = locationOf(path, locations);
  if (!home) return [];
  const rel = within(path, home);
  return locations.map((location) => ({ location, path: join(location, rel) }));
}

/** A location, then its source, its source's source…: where its records fall back to. */
export function sourceChain(location, locations) {
  const chain = [];
  let at = location;
  while (at && !chain.includes(at) && chain.length < MAX_CHAIN) {
    chain.push(at);
    const from = at.source;
    at = from ? locations.find((l) => l.path === from) : null;
  }
  return chain;
}

/**
 * Where to look for a referenced record from a record in a location: the reference's record in the
 * record's own location, then in each source up the chain, then the path as stored. A reference to
 * `/en-us/alerts/storm` from `/fr-ca/offers/spring` tries `/fr-ca/alerts/storm` first.
 */
export function localizedPaths(refPath, recordPath, locations) {
  const home = locationOf(recordPath, locations);
  const refHome = locationOf(refPath, locations);
  if (!home || !refHome) return [refPath];
  const rel = within(refPath, refHome);
  return [...new Set([...sourceChain(home, locations).map((l) => join(l, rel)), refPath])];
}

/** How a location gets its copies, from its `actions`: `translate`, `rollout` or '' (neither). */
const viaOf = (actions) => ['translate', 'rollout'].find((a) => actions.includes(a)) ?? '';

/**
 * The record's copy in each location, as the Locales panel shows it: `[{ label, language, path,
 * current, state, via, source?, waiting?, stale?, from? }]`. `state` is `own` (the location has its
 * own copy), `inherited` (it serves its source's: `missingPages: linked`) or `missing`. `via`: how
 * the location gets its copies (`translate`, `rollout` or ''). `source`: its source location's
 * label. `waiting`: it has no copy and neither has its source, so there is nothing to make it from
 * yet. `stale`: its copy was saved before its source's. `from` (`{ path, language }`): the
 * source's record to translate it from, when the location translates and has no copy yet or a
 * stale one. The open record never gets `from`, so it is never replaced under the author.
 * @param {{ location: object, path: string, own: boolean, edited: number|null }[]} copies each
 *   counterpart (counterparts()), whether it has its own copy and when that was last saved (ms)
 * @param {string} current the open record's path
 */
export function localeStates(copies, current) {
  return copies.map(({
    location, path, own, edited,
  }) => {
    let state = 'missing';
    if (own) state = 'own';
    else if (location.linked) state = 'inherited';
    const source = copies.find((c) => c.location.path === location.source);
    const row = {
      label: location.label,
      language: location.language,
      path,
      current: path === current,
      state,
      via: viaOf(location.actions),
      ...(source && { source: source.location.label }),
    };
    if (!source) return row;
    if (!source.own) return own ? row : { ...row, waiting: true };
    const stale = own && Boolean(edited) && source.edited > edited;
    const translates = !row.current && location.actions.includes('translate')
      && (!own || stale);
    return {
      ...row,
      ...(stale && { stale }),
      ...(translates && { from: { path: source.path, language: source.location.language } }),
    };
  });
}

// what an own copy and a missing one are called, by how the location gets its copies
const VIA = {
  translate: { own: 'Translated', missing: 'Not translated' },
  rollout: { own: 'Rolled out', missing: 'Not rolled out' },
};

/**
 * A `localeStates` row as the Locales panel badges it: `{ label, tone, hint? }`, the tone as the
 * record's status has it (ok, warn, muted) plus `info` for the open record; `hint` says what to
 * do about it, where there is something to do.
 */
export function localeBadge(row) {
  const changed = `${row.source} changed after this copy`;
  if (row.current) {
    // the open record is never replaced under the author, but they are told its source moved on
    return { label: 'This record', tone: 'info', ...(row.stale && { hint: changed }) };
  }
  if (row.stale) {
    // Studio translates it again (Retranslate), or else Multi-site Management does
    let hint = changed;
    if (!row.from && row.via) {
      const redo = row.via === 'rollout' ? 'Roll it out' : 'Translate it';
      hint = `${redo} again in Multi-site Management`;
    }
    return { label: 'Out of date', tone: 'warn', hint };
  }
  if (row.state === 'own') {
    return { label: VIA[row.via]?.own ?? (row.source ? 'Own copy' : 'Source'), tone: 'ok' };
  }
  // a linked location serves its source's copy, when that source has one
  if (row.state === 'inherited' && row.source && !row.waiting) {
    return { label: `Uses ${row.source}`, tone: 'muted' };
  }
  const label = VIA[row.via]?.missing ?? 'Not created';
  if (row.waiting) return { label, tone: 'muted', hint: `Needs ${row.source} first` };
  // what Studio can't make here (a rollout, a source in another site) is MSM's
  if (row.via && !row.from) {
    const verb = row.via === 'rollout' ? 'Roll out' : 'Translate';
    return { label, tone: 'muted', hint: `${verb} in Multi-site Management` };
  }
  return { label, tone: 'muted' };
}

/**
 * The Locales tab's badge while copies are out of date: `badge`, the count it shows, and
 * `alert`, what it says to a screen reader. Both '' when none is.
 */
export function outOfDateTab(rows) {
  const n = (rows ?? []).filter((row) => row.stale).length;
  if (!n) return { badge: '', alert: '' };
  return { badge: String(n), alert: `${n} ${n === 1 ? 'copy' : 'copies'} out of date` };
}
