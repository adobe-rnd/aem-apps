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
 * Image sources for the record's form (ui/form), signed in with Studio's token:
 * - Upload from computer, into the record's own DA media folder (or the site's media bus);
 * - AEM Assets: Adobe's Assets Selector, the one EW and Universal Editor open (Content
 *   Advisor included), on the site's repository (aem.repositoryId in its DA config).
 *   A pick stores the delivery URL resolved by da.live's own helpers, as EW does.
 */
import { uploadMedia } from '../../adapters/media.js';
import getNx2 from '../shared/nx.js';
import { openPicker } from '../shared/picker-dialog.js';

const [
  { resolveAssetSelection },
  { buildAssetSelectorProps },
  { createImagesOnlyFilterSchema },
] = await Promise.all([
  import(`${getNx2()}/utils/aem-assets/selection.js`),
  import(`${getNx2()}/utils/aem-assets/selector-props.js`),
  import(`${getNx2()}/utils/aem-assets/filter-schema.js`),
]);

const SELECTOR_URL = 'https://experience.adobe.com/solutions/CQ-assets-selectors/static-assets/resources/assets-selectors.js';
let selectorLoad;
function loadSelector() {
  selectorLoad ??= new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src: SELECTOR_URL });
    script.onload = () => resolve(window.PureJSSelectors);
    script.onerror = () => {
      selectorLoad = null;
      script.remove();
      reject(new Error('The AEM Assets selector could not be loaded.'));
    };
    document.head.append(script);
  });
  return selectorLoad;
}

/**
 * Opens the selector in a dialog. Resolves with { href, alt, name }, { error }, or null when
 * closed. `imagesOnly` (the default) limits it to images, as an image field needs.
 */
async function chooseImage(repoConfig, token, folder, { imagesOnly = true } = {}) {
  const selectors = await loadSelector();
  if (typeof selectors?.renderAssetSelector !== 'function') return { error: 'The AEM Assets selector could not be loaded.' };
  return new Promise((resolve) => {
    let result = null; // what the author chose, unless they closed the modal
    const container = document.createElement('div');
    const picker = openPicker({ title: 'Choose an image from AEM Assets', content: container, onClose: () => resolve(result) });
    const finish = (chosen) => {
      result = chosen;
      picker.close();
    };
    const props = buildAssetSelectorProps({
      imsToken: token,
      repoConfig,
      filterSchema: imagesOnly ? createImagesOnlyFilterSchema() : undefined,
      onClose: () => finish(null),
      handleSelection: ([asset] = []) => {
        if (!asset) return finish(null);
        const {
          href, alt, isImage, error,
        } = resolveAssetSelection({ asset, repoConfig });
        if (error) return finish({ error });
        if (imagesOnly && !isImage) return finish({ error: 'Only images can be chosen here.' });
        return finish({ href, alt, name: asset.name });
      },
    });
    // open where the current image lives (the selector takes a path on author tiers)
    if (folder && repoConfig.tierType === 'author') props.path = folder;
    selectors.renderAssetSelector(container, props);
  });
}

/**
 * The image sources for a record, signed in with Studio's token, for Experience Workspace's
 * form (ui/form): `aem(folder, { imagesOnly })` (AEM Assets, when the site has a repository),
 * resolving with { href, alt }, { error } or null, and `postMedia(path, file)`, the upload EW's
 * own uploader makes (a DA source path, /org/site/…).
 */
export default function imageSource({
  repoConfig, token, daFetch,
}) {
  return {
    aem: repoConfig ? (folder, options) => chooseImage(repoConfig, token, folder, options) : null,
    // as nx2's source.uploadMedia (adapters/media.js)
    postMedia: (fullPath, file) => uploadMedia(daFetch, fullPath, file),
  };
}
