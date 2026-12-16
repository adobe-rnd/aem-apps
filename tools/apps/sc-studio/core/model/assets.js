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
const IMAGE_FIELD = /image|photo|picture|banner|thumbnail/i;

/** An image field: "image", "heroImage", "bannerImage"… but not "imageAlt". */
const isImageField = (key) => key === 'src' || (IMAGE_FIELD.test(key) && !/alt/i.test(key));

/**
 * The AEM folder an image URL points into (…/content/dam/<folder>/<file>.jpg…), so the Assets
 * Selector can open there with the current image in view, as Universal Editor does. Null for
 * anything else.
 */
export function damFolder(url) {
  try {
    const { pathname } = new URL(url);
    return /^(\/content\/dam\/.*?)\/[^/]+\.(?:jpe?g|png|gif|webp|avif|svg|tiff?)(?:\/|$)/i.exec(pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export default isImageField;
