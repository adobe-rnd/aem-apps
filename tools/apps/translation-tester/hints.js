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
  'invalid-connector': 'Build the connector with the SDK and serve its dist folder, or fix the gateway CONNECTORS entry.',
  'unsupported-language': 'Change From or To in Run to a language pair the connector lists.',
  'connector-mismatch': 'Pick the connector that created the saved job, or discard the saved job.',
  'stub-job-lost': 'Discard the saved job and press Run for a new one.',
  'item-failed': 'The vendor reported this item as failed or cancelled. Check the vendor project and the log.',
  'not-found': "The file didn't load or connector.js has a syntax error. Rebuild and check the browser console.",
  'egress-denied': "The request isn't https or its host isn't in egressHosts. Add the vendor API host to egressHosts (vendor hosts only).",
  'vendor-error': 'The connector threw, returned a bad shape, returned state that is not plain JSON, returned unrequested items, or the vendor request failed. Read the log entry. Return connectorError(...) instead of throwing.',
  'payload-too-large': 'State is over 64 KB (keep only vendor ids and cursors) or an egress body is over 10 MB.',
  timeout: 'A call took over 30 s. Return sooner and let status poll.',
  'unsupported-message': 'Uploads and download items (url instead of html) are not supported yet.',
  'setup-required': 'Press Run: it creates the missing sample pages.',
  'da-error': 'Check the org, site and path, and your DA access.',
  'backend-unknown': 'Could not tell whether the site runs on Helix 5 or Helix 6 (admin ping failed). Check the org and site, then retry.',
  'auth-failed': 'The vendor sign-in failed: store the credentials again under Connector.',
  unauthenticated: 'The gateway or DA rejected your DA token. Reload da.live and sign in again.',
  'forbidden-target': 'You cannot write a target folder. Use a site where you have write access.',
  'forbidden-config': 'Languages and choices need write access on /.da/loc/config/translation.json of the site.',
  'scope-invalid': 'A target folder is not a row with a source in /.da/loc/config/locations.json. Press Run and the Config stage adds missing rows; a row that exists without a source must get one in the sheet.',
  'connector-not-allowed': 'The connector is not in the connectors sheet of translation.json, or not in the gateway CONNECTORS list. Press Run for the sheet; for the list, edit connectors.dev.json (Dev) or the da-msm config.',
  'translation-config-unreadable': 'You cannot read /.da/loc/config/translation.json of the site. Check your DA access.',
  'translation-config-invalid': 'Fix the file the message names: it must be valid JSON, and a use row in translation.json must name another site that has its own translation config.',
  'secret-missing': 'Store the credential under Connector → Credentials.',
  'secret-invalid': 'The stored id is not valid for this gateway. Each gateway (dev, preview, prod) has its own store: store the credential again.',
  'vendor-sign-in-required': 'The vendor refused the stored credentials. Store them again under Connector → Credentials.',
  'backend-error': 'The gateway could not reach DA, AEM or the connector manifest. In Dev, check that `npm run dev -w packages/sdk` runs in aem-translation-connectors (it serves the connector url).',
  'gateway-error': 'The gateway URL answered, but not as a gateway. Check that it ends with /gateway.',
  'gateway-unreachable': 'Check the gateway URL. For Dev, run `npm run dev` in da-msm.',
  'no-gateway': 'Choose a gateway (Dev, Preview or Prod), or replace <branch> in the Preview URL.',
  'no-connectors': 'The gateway lists no connectors. For Dev, add one to connectors.dev.json in da-msm and restart it.',
  'integrity-mismatch': 'The connector bundle does not match the gateway allow list. Update version and integrity in the gateway CONNECTORS list.',
  'loopback-blocked': 'Chrome lets the da.live app frame reach localhost only when da.live allows it. Start Chrome with the command in the message (a separate profile), or run the tester with aem up and ?ref=local.',
  'invalid-request': 'The gateway rejected the request. Read the message in the log.',
  'rate-limited': 'Wait and retry.',
  'not-allowed': 'The gateway does not list this connector. Pick another one, or add it to the gateway CONNECTORS list (connectors.dev.json in Dev).',
  'dev-only': 'The gateway lists this connector with a local url, which loads only through a loopback http gateway (Dev).',
  'stale-plan': 'A source page changed between the plan and the submit. Press Run for a new job.',
  'connector-changed': 'The gateway now allows another version of the connector than the job started with. Discard the saved job and press Run, or restore that version in the gateway list.',
  'invalid-job': 'The saved job does not fit this org or this tester version. Discard it and press Run.',
  'plan-changed': 'The target page was created or deleted after the plan, so it was not written. Press Run for a new job.',
  'merge-error': 'The translation could not be merged into the existing page. Read the log entry.',
  'not-submitted': 'The vendor never received this item. Press Run for a new job.',
};

export const DA_ACCESS_HINT = "Your DA token can't access this site — check the org/site and that you have write access";

export function hintFor(code, status) {
  if (code === 'da-error' && [401, 403].includes(status)) return DA_ACCESS_HINT;
  return HINTS[code] ?? '';
}

export function describeError(error = {}) {
  return {
    code: error.code ?? 'unknown',
    message: error.message ?? '',
    hint: hintFor(error.code, error.status),
  };
}
