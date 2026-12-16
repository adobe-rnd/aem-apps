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
 * The asset sources of Experience Workspace's image and file fields (da-live
 * blocks/form/assets/sources.js), signed in with Studio's token. EW's own sources sign in
 * through nx2's IMS, which has no session in Studio's frame (another origin), so Studio builds
 * the same two, in EW's shape ({ id, label, select }), on its own token: Upload runs EW's
 * uploader (its file checks and size limit) over Studio's upload; AEM Assets opens the Assets
 * Selector as EW does, images only for an image field.
 */
import { DA } from './ew.js';
import { damFolder } from '../../core/model/assets.js';

const [
  { uploadFile },
  { CANCELLED, SOURCE_LABELS },
  { ASSET_TYPES, findAssetType },
  { SUPPORTED_IMAGE_TYPES },
] = await Promise.all([
  import(`${DA}/blocks/form/assets/sources.js`),
  import(`${DA}/blocks/form/assets/constants.js`),
  import(`${DA}/blocks/form/assets/asset-types.js`),
  import(`${DA}/blocks/shared/constants.js`),
]);

const UPLOADABLE = ASSET_TYPES.filter((t) => t.uploadable).map((t) => t.name);

/**
 * @param {{ org: string, site: string, path: string }} doc the record
 * @param {{ aem?: Function, postMedia: Function }} images Studio's image sources
 *   (ui/form/image-source.js)
 * @returns {object[]} EW's asset sources
 */
export default function assetSources(doc, images) {
  const folder = doc.path.slice(0, doc.path.lastIndexOf('/'));
  // as EW's document details: the folder an upload goes to, and the record's name
  const details = {
    owner: doc.org, repo: doc.site, parent: `/${doc.org}/${doc.site}${folder}`, name: doc.path.split('/').pop(),
  };
  const upload = {
    id: 'upload',
    label: SOURCE_LABELS.upload,
    assetTypes: UPLOADABLE,
    fileTypes: SUPPORTED_IMAGE_TYPES,
    select: ({ file }) => uploadFile({
      details, file, upload: (path, { body }) => images.postMedia(path, body),
    }),
  };
  const aem = images.aem && {
    id: 'aem-assets',
    label: SOURCE_LABELS.aemAssets,
    // `value`: the field's image now (the form adds it), so the selector opens in its folder
    select: async ({ assetType, value }) => {
      const imagesOnly = findAssetType(assetType)?.aemSelectsImagesOnly ?? false;
      return (await images.aem(damFolder(value) ?? '', { imagesOnly })) ?? CANCELLED;
    },
  };
  return [upload, aem].filter(Boolean);
}
