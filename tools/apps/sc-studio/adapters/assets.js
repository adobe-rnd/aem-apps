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
// As schema-editor's adapters (adapters/index.js): EW's modules load from da.live by URL.
// eslint-disable-next-line import/no-unresolved
import { isDynamicMediaEnabled, shouldFilterApprovedAssets } from 'https://da.live/nx2/utils/aem-assets/config.js';

/** The AEM Assets repository from the site's (then the org's) DA config, as EW reads it. */
// eslint-disable-next-line import/prefer-default-export
export function repositoryConfig(...configs) {
  const rows = configs.flatMap((c) => (c?.[':names'] ?? ['data']).flatMap((name) => c?.[name]?.data ?? []));
  const get = (key) => rows.find((r) => r.key === key)?.value || null;
  const repositoryId = get('aem.repositoryId');
  if (!repositoryId) return null;
  const tierType = repositoryId.startsWith('delivery') ? 'delivery' : 'author';
  const customOrigin = get('aem.assets.prod.origin');
  const isDmEnabled = isDynamicMediaEnabled({
    repositoryId, customOrigin, dmDelivery: get('aem.asset.dm.delivery'), smartCrop: get('aem.asset.smartcrop.select'),
  });
  let assetOrigin = customOrigin || repositoryId;
  if (!customOrigin && tierType === 'author') assetOrigin = repositoryId.replace('author', isDmEnabled ? 'delivery' : 'publish');
  return {
    repositoryId,
    tierType,
    assetOrigin,
    assetBasePath: get('aem.assets.prod.basepath') || '/adobe/assets',
    isDmEnabled,
    approvedOnly: shouldFilterApprovedAssets({ tierType, isDmEnabled, configuredValue: get('aem.asset.dm.approvedonly') }),
  };
}
