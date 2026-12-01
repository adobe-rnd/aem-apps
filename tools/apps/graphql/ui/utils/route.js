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
import { isValidEndpointName } from '../../core/endpoint.js';

export const ENDPOINTS_SECTION = 'graphql/endpoints';

const SECTION = ENDPOINTS_SECTION.split('/');

// The earlier `endpoints/{endpoint}` links still open; the app then replaces the hash.
function endpointSegments(segments) {
  if (SECTION.every((part, i) => segments[i] === part)) return segments.slice(SECTION.length);
  return segments[0] === SECTION.at(-1) ? segments.slice(1) : [];
}

// #/{org}/{site}/graphql/endpoints/{endpoint}; anything else within a site opens the list.
export function toRoute(details) {
  if (!details?.org) return undefined;
  const { org, site, path } = details;
  if (!site) return { org };
  const rest = endpointSegments((path || '').split('/').filter(Boolean));
  if (!rest.length) return { org, site };
  const endpoint = rest.join('/');
  return isValidEndpointName(endpoint) ? { org, site, endpoint } : { org, site };
}

export function buildHash({ org, site, endpoint } = {}) {
  if (!org) return '';
  if (!site) return `#/${org}`;
  return `#/${[org, site, ENDPOINTS_SECTION, endpoint].filter(Boolean).join('/')}`;
}

const ROUTE_KEYS = ['org', 'site', 'endpoint'];

export const isSameRoute = ({ route, other }) => ROUTE_KEYS
  .every((key) => route?.[key] === other?.[key]);

export const getSchemaEditorHref = ({ origin, org, site }) => `${origin}/apps/schema#/${org}/${site}`;

// GraphiQL is only on the `graphiql` code branch until it is merged to main.
const GRAPHIQL_APP = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/graphiql/graphiql?ref=graphiql';

export const getGraphiqlHref = ({ org, site, endpoint }) => `${GRAPHIQL_APP}#/${org}/${site}/${endpoint}`;
