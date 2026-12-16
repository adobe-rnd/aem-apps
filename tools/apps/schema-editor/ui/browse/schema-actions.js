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

// Schema intents on the browse screen: a catalog call plus its follow-up UX (dialog,
// confirmation, toast), and the menus that offer them. Keeps <se-browse> to listing.

import { importNotice } from '../../core/catalog.js';
import { deriveSchemaName } from '../../core/model/keys.js';
import { confirmDialog } from '../shared/confirm.js';
import { iconFile } from '../shared/icons.js';
import { toast } from '../shared/toast.js';
import { schemaDialog } from './schema-dialog.js';

// nx-menu takes the `icon` file; a button offering the item (the empty list's) its `iconName`.
const newItem = (id, label, iconName, description) => ({
  id, label, iconName, icon: iconFile(iconName), description,
});

const NEW_ITEMS = [
  newItem('blank', 'Blank schema', 'add', 'Start from an empty schema.'),
  newItem('json', 'From JSON Schema…', 'code', 'Paste an existing schema definition.'),
];

const AI_ITEM = newItem('ai', 'Use AI chat', 'ai', 'Describe the schema to the AI.');

/** The New menu; "Use AI chat" only where the site has the AI chat. */
export const newSchemaItems = (withAi) => (withAi ? [...NEW_ITEMS, AI_ITEM] : NEW_ITEMS);

/** Each row's menu; ids name the row actions `<se-browse>` runs. */
export const ROW_ITEMS = [
  { id: 'duplicate', label: 'Duplicate', icon: iconFile('duplicate') },
  { id: 'delete', label: 'Delete', icon: iconFile('delete') },
];

/** Asks for a title and name (and, `fromJson`, the schema to import), then creates it. */
/** Imports tell the author how the schema changes to fit the site's layout, before and after. */
export async function createSchema(catalog, { names, fromJson, onCreated }) {
  const { document, error } = fromJson ? await catalog.layout() : {};
  if (error) {
    toast({ message: `Couldn't start the import: ${error}`, variant: 'negative' });
    return;
  }
  schemaDialog({
    title: fromJson ? 'New schema from JSON Schema' : 'New schema',
    confirmLabel: 'Create',
    busyLabel: 'Creating…',
    existingNames: names,
    withJson: fromJson,
    document,
    onSubmit: async ({ title, name, json }) => {
      const result = await catalog.create({ name, title, json });
      if (!result.ok) return result;
      const notice = json && importNotice(json, { document });
      if (notice?.done) toast({ message: notice.done, variant: 'positive' });
      onCreated(name);
      return result;
    },
  });
}

export function duplicateSchema(catalog, item, { title, names, onCreated }) {
  schemaDialog({
    title: `Duplicate "${title}"`,
    confirmLabel: 'Duplicate',
    busyLabel: 'Duplicating…',
    existingNames: names,
    withTitle: false,
    initialName: deriveSchemaName(`${item.name} copy`, names),
    onSubmit: async ({ name }) => {
      const result = await catalog.duplicate({ from: item.name, name });
      if (result.ok) onCreated(name);
      return result;
    },
  });
}

/**
 * Confirms, then deletes.
 * @returns {Promise<boolean>} whether the schema was deleted
 */
export async function deleteSchema(catalog, item, { title }) {
  const confirmed = await confirmDialog({
    title: `Delete "${title}"?`,
    message: `Documents that use "${item.name}" will no longer open in the form editor.`,
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!confirmed) return false;
  const { ok, error } = await catalog.remove(item);
  if (!ok) {
    toast({ message: `Couldn't delete "${item.name}": ${error}`, variant: 'negative' });
    return false;
  }
  toast({ message: `Deleted "${item.name}".`, variant: 'positive' });
  return true;
}
