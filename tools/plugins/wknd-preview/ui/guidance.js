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
/* eslint-disable import/no-unresolved, no-underscore-dangle */
import { PAGES } from '../content/config.js';

const FIELD = {
  adventure: 'headline', alert: 'title', note: 'headline', hero: 'title',
};
/**
 * What the page tells the author when it can't show the record yet: what is happening, and what
 * to do next. Pure, so every state is testable; `guidance-panel.js` renders it.
 *
 * @typedef {{
 *   tone: 'wait' | 'info' | 'warn',
 *   title: string,
 *   body: string,
 *   steps?: string[],
 *   link?: { label: string, href: string },
 * }} Guidance
 */

const where = (context) => (context ? `${context.org}/${context.site}${context.path}` : 'this record');

function errorGuidance(error, { status, context, origin }) {
  const inEditor = status !== 'standalone';
  const link = error.url ? { label: 'Open the record JSON ↗', href: error.url } : undefined;
  const host = error.url ? new URL(error.url).host : 'the site';
  switch (error.reason) {
    case 'blocked':
      return {
        tone: 'warn',
        title: 'The browser blocked the record',
        body: `This page asked ${host} for the record, and the site does not allow requests from this page's origin (CORS).`,
        steps: inEditor
          ? ['Reload the editor; if it keeps failing, check the site is reachable.']
          : [
            'Open the record in the DA Live form editor and choose WKND preview: the editor sends the record directly, so CORS does not apply.',
            `Or allow ${origin || 'this page\'s origin'} in the site's CORS headers to use this page on its own.`,
          ],
        link,
      };
    case 'not-found':
      return {
        tone: 'warn',
        title: 'No previewed record at this path',
        body: `Nothing is previewed at ${where(context)}. This page reads the previewed version, not the draft.`,
        steps: [
          'Check the path: it is the record\'s path in DA, without .json.',
          'Preview the record in DA Live, then reload this page.',
        ],
        link,
      };
    case 'invalid':
      return {
        tone: 'warn',
        title: 'This is not a structured content record',
        body: `${host} answered, but not with record JSON (metadata and data).`,
        steps: ['Check the path points to a structured content record, not a page or sheet.'],
        link,
      };
    default:
      return {
        tone: 'warn',
        title: 'The record could not be loaded',
        body: error.status
          ? `${host} answered ${error.status}.`
          : (error.message || 'Something went wrong while loading the record.'),
        steps: ['Try again in a moment by reloading the page.'],
        link,
      };
  }
}

/**
 * @param {object} state
 * @param {string} state.status the source status
 * @param {{ metadata?: object, data: object } | null | undefined} state.record last received:
 *   undefined before the first one, null when the editor has no document open
 * @param {{ page: string, label: string } | undefined} [state.page] the screen on show
 * @param {boolean} [state.unsupported] the record's schema has no screens
 * @param {Error | undefined} state.error
 * @param {{ org: string, site: string, path: string } | undefined} state.context
 * @param {string} [state.origin] this page's origin, named in the CORS advice
 * @returns {Guidance}
 */
export function guidanceFor({
  status, record, page, unsupported, error, context, origin,
}) {
  if (error) return errorGuidance(error, { status, context, origin });
  if (status === 'connecting') {
    return {
      tone: 'wait',
      title: 'Connecting to the editor',
      body: 'Waiting for DA Live to send the open record. This takes a moment.',
    };
  }
  if (record === undefined) {
    return {
      tone: 'wait',
      title: 'Loading the record',
      body: status === 'live'
        ? 'Connected. The editor sends the record as soon as it has loaded it.'
        : `Reading the previewed version of ${where(context)}.`,
    };
  }
  if (!record?.data) {
    return {
      tone: 'info',
      title: 'No record open',
      body: 'The editor has no record loaded. Open one in the form editor and it shows here right away.',
    };
  }
  const schemaName = record.metadata?.schemaName;
  if (unsupported || !page) {
    return {
      tone: 'info',
      title: 'Not a WKND record',
      body: `WKND preview shows adventures, trail alerts, field notes and the home hero. This record${schemaName ? ` uses the ${schemaName} schema` : ' has no schema'}.`,
      steps: [
        'Use JSON Preview in the editor to see the data, or choose another preview app.',
        'To show another schema here, add rows for it to a wknd-preview sheet in the site config.',
      ],
    };
  }
  const field = FIELD[PAGES[page.page]?.kind] ?? 'title';
  return {
    tone: 'info',
    title: `Add a ${field} to show the ${page.label.toLowerCase()}`,
    body: `The ${page.label.toLowerCase()} appears once the ${field} is filled in.`,
    steps: [
      status === 'live'
        ? `Type a ${field} in the form: the preview updates as you type, before you save.`
        : `Add a ${field} in the form editor and preview the record again.`,
    ],
  };
}

const BUILT_IN = 'Built-in screens';

/**
 * A one-line note in the bar on where the screens come from, or null when they need no comment.
 * @param {object} state
 * @param {{ state?: 'loading' | 'ready' | 'error', error?: { reason: string, status?: number },
 *   match?: 'schema' | 'built-in' | 'any' | 'none', unknown?: string[] }} state.config
 * @param {string} [state.schemaName]
 * @returns {{ tone: 'wait' | 'idle' | 'info' | 'warn', text: string } | null}
 */
export function configNoteFor({ config, schemaName }) {
  if (!config?.state || config.state === 'loading') return { tone: 'wait', text: 'Reading site config…' };
  if (config.match === 'none') {
    return { tone: 'info', text: `No WKND screens for ${schemaName || 'this record'}` };
  }
  if (config.state === 'error' && config.match === 'built-in') {
    switch (config.error?.reason) {
      case 'denied':
        return { tone: 'warn', text: `${BUILT_IN} · no access to the site config` };
      case 'no-token':
      case 'no-config':
      case 'no-sheet':
        return null;
      default:
        return { tone: 'warn', text: `${BUILT_IN} · site config not read` };
    }
  }
  if (config.unknown?.length) {
    return { tone: 'warn', text: `Skipped unknown screens: ${config.unknown.join(', ')}` };
  }
  return null;
}
