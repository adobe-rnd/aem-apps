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

export const SKILL = 'structure-content';

export const structureJobOf = (result) => {
  const job = result?.chain?.[0]?.info?.job;
  return job?.kind === 'structure' ? job : null;
};

export function assistantPrompt({
  org, site, path, jobId,
}) {
  const job = `/.da/loc/jobs/${jobId}.json`;
  const answer = `/.da/loc/jobs/${jobId}-result.json`;
  return [
    `Use the ${SKILL} skill to structure ${path} on ${org}/${site} for MSM.`,
    `The job is ${job}. Write the answer to ${answer}.`,
  ].join('\n');
}

export async function sendToChat(actions, text, { clipboard } = {}) {
  if (typeof actions?.setPrompt === 'function') {
    actions.setPrompt(text, { autoSend: true });
    return 'sent';
  }
  const board = clipboard ?? (typeof navigator === 'undefined' ? undefined : navigator.clipboard);
  if (board?.writeText) {
    await board.writeText(text);
    return 'copied';
  }
  return 'unsupported';
}
