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
export const HINTS = {
  'invalid-connector': 'Build the connector with the SDK and choose the files from dist, not src.',
  'missing-files': 'Choose both connector.json and connector.js.',
  'not-found': "The file didn't load or connector.js has a syntax error. Rebuild and check the browser console.",
  'egress-denied': "The request isn't https or its host isn't in egressHosts. Add the vendor API host to egressHosts (vendor hosts only).",
  'vendor-error': 'The connector threw, returned a bad shape, returned state that is not plain JSON, returned unrequested items, or the vendor request failed (network or CORS). Read the log entry. Return connectorError(...) instead of throwing.',
  'payload-too-large': 'State is over 64 KB (keep only vendor ids and cursors) or an egress body is over 10 MB.',
  timeout: 'A call took over 30 s. Return sooner and let status poll.',
  'unsupported-message': 'Uploads and download items (url instead of html) are not supported yet.',
  'setup-required': 'Run Setup first.',
  'da-error': 'Check the org, site and path, and your DA access.',
  'auth-failed': 'Check the egress headers.',
  'rate-limited': 'Wait and retry.',
};

export function hintFor(code) {
  return HINTS[code] ?? '';
}

export function describeError(error = {}) {
  return {
    code: error.code ?? 'unknown',
    message: error.message ?? '',
    hint: hintFor(error.code),
  };
}
