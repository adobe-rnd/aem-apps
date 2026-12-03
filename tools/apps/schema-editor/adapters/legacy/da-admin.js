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
// LEGACY(step 1): the DA admin backend of sites before Helix 6. Retirement step 1 deletes it
// — see compatibility-and-retirement.md
// See helix6-native-json/compatibility-and-retirement.md in the structured content docs.

// The SDK's fetch adds the user's token to any URL, so only known DA admins are used.
const DA_ADMINS = [
  'https://admin.da.live',
  'https://stage-admin.da.live',
  'https://admin.da.page',
  'https://stage-admin.da.page',
  'http://localhost:8787',
];

// eslint-disable-next-line import/prefer-default-export
export function createDaAdmin(sdk) {
  const admin = Promise.resolve(sdk).then(({ context }) => (
    DA_ADMINS.includes(context?.daOrigin) ? context.daOrigin : DA_ADMINS[0]));

  // The URLs that read, write and list an absolute path, `/{org}/{site}/...`.
  async function locate(path) {
    const daAdmin = await admin;
    return { source: `${daAdmin}/source${path}`, list: `${daAdmin}/list${path}` };
  }

  // DA lists `{ name, ext?, path, lastModified }` already.
  const items = (page) => page;

  // DA takes a form upload.
  function upload(text, type) {
    const body = new FormData();
    body.append('data', new Blob([text], { type }));
    return { method: 'POST', body };
  }

  // The DA config docs of a site, org first.
  async function configUrls({ org, site }) {
    const daAdmin = await admin;
    return [`${daAdmin}/config/${org}/`, `${daAdmin}/config/${org}/${site}/`];
  }

  return {
    locate, items, upload, configUrls,
  };
}
