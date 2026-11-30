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
import { canTranslate, defaultRefreshAction } from './language.js';

export const REFRESHABLE = ['local copy', 'translation', 'structured content', 'inherited', 'not created'];
const COPIES = ['local copy', 'translation', 'structured content'];
const REFRESHERS = ['rollout', 'translate', 'structure'];
const MISSING = ['inherited', 'not created'];
const EXPLAINED = ['needs-review', 'source-needs-review', 'translation-in-progress', 'assistant-in-progress'];

export function isRelevantAction(entry) {
  if (!entry) return false;
  if (entry.enabled || entry.default) return true;
  return (entry.reasons ?? []).some((reason) => EXPLAINED.includes(reason));
}

export function availableActions({
  status,
  location,
  translationSupported = true,
  backendSupported = true,
  copyEngineAvailable = true,
}) {
  if (!status || !location) return [];
  const { relationship, sync, effectiveSource } = status;
  const has = (value) => sync.includes(value);
  const creates = MISSING.includes(relationship);
  const options = creates ? undefined : [...location.conflictBehavior];
  const waiting = has('waiting for assistant');
  const inProgress = has('translating') || waiting || has('ready to save');
  const progressReason = waiting ? 'assistant-in-progress' : 'translation-in-progress';
  const sourceLanguage = effectiveSource?.location?.language;

  const backendReasons = [
    !backendSupported && 'backend-unsupported',
    !copyEngineAvailable && 'copy-engine-unavailable',
  ].filter(Boolean);

  const blockers = () => [
    has('needs review') && 'needs-review',
    has('blocked by source review') && 'source-needs-review',
    inProgress && progressReason,
    !effectiveSource && 'no-source',
  ].filter(Boolean);

  const entry = (action, reasons, extra = {}) => ({
    action,
    enabled: reasons.length === 0,
    reasons,
    ...extra,
  });

  const result = [];

  if (REFRESHABLE.includes(relationship)) {
    const offered = REFRESHERS.filter((action) => location.actions.includes(action));
    const preferred = offered.length === 1 || !sourceLanguage
      ? offered[0]
      : defaultRefreshAction(sourceLanguage, location.language);

    offered.forEach((action) => {
      const reasons = [];
      if (action === 'translate' && sourceLanguage) {
        if (!canTranslate(sourceLanguage, location.language)) reasons.push('language-not-translatable');
        else if (!translationSupported) reasons.push('connector-unsupported');
      }
      reasons.push(...backendReasons, ...blockers());
      const extra = { creates, default: action === preferred };
      if (options) extra.options = options;
      result.push(entry(action, reasons, extra));
    });
  }

  if (COPIES.includes(relationship)
    && location.actions.includes('link')
    && location.missingPages === 'linked') {
    result.push(entry('reconnect', inProgress ? [progressReason] : [], { destructive: true }));
  }

  if (relationship === 'not created' && location.actions.includes('link')) {
    result.push(entry('link', has('blocked by source review') ? ['source-needs-review'] : []));
  }

  if (COPIES.includes(relationship) || relationship === 'inherited') {
    const unlinkCreates = relationship === 'inherited';
    const reasons = [
      ...(unlinkCreates ? backendReasons : []),
      ...(inProgress ? [progressReason] : []),
    ];
    result.push(entry('unlink', reasons, { creates: unlinkCreates }));
  }

  if (relationship === 'unlinked') {
    result.push(entry('relink', effectiveSource ? [] : ['no-source']));
  }

  if (has('ready to save')) {
    const extra = { creates };
    if (options) extra.options = options;
    const saveReasons = [...backendReasons, ...(has('needs review') ? ['needs-review'] : [])];
    result.push(entry('save', saveReasons, extra));
  }

  return result;
}
