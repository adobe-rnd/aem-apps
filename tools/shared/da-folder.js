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

// Request Publish never previews, publishes or requests a path in a `.da`
// folder. Those documents hold site configuration and workflow data, the
// requests sheet (/.da/publish-workflow-requests.json) among them, with
// requester and approver emails and comments, and on Helix 6 a previewed
// /.da/*.json is served publicly on aem.page. The publish-requests worker
// refuses such requests (400 `path-not-allowed`) with the same message.
// Shared by the request-for-publish plugins and the publish-requests inboxes.

/** The refusal, word for word the worker's. */
export const DA_FOLDER_REFUSAL = "Request Publish doesn't handle paths in a .da folder: they hold site configuration and workflow data, which must not be previewed or published.";

const hasDaSegment = (value) => value.split(/[/\\]/)
  .some((segment) => segment.toLowerCase() === '.da');

/**
 * Whether `path` has a `.da` folder segment, in any case and also
 * percent-encoded (`/.da/x`, `/foo/.DA/x`, `/%2Eda/x`), as the worker checks
 * it. Segments are matched, not substrings: `/data`, `/report.data.json` and
 * `/canada` are not in one. Anything but a string is not a path.
 * @param {unknown} path
 * @returns {boolean}
 */
export function isDaFolderPath(path) {
  if (typeof path !== 'string') return false;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch { /* not percent-encoded: the path as it is */ }
  return hasDaSegment(path) || hasDaSegment(decoded);
}
