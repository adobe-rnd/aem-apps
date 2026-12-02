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
// Status light props per schemas-panel/helpers/options.js getSchemaChange: unsaved changes.
export const SCHEMA_CHANGES = {
  add: { variant: 'positive', label: 'Will be added', title: 'Saving adds this schema' },
  remove: { variant: 'neutral', label: 'Will be removed', title: 'Saving removes this schema' },
};

export const READ_ONLY = {
  heading: 'View only',
  text: 'You do not have permission to change GraphQL endpoints for this site. Contact your administrator for access.',
};

export const endpointSaved = (name) => `Endpoint "${name}" saved.`;

export const endpointDeleted = (name) => `Endpoint "${name}" deleted.`;
