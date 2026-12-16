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
// Event bus of one open record, as schema-editor's session bus: `*State` channels broadcast and
// replay to late subscribers; `*Event` channels only reach those already listening.

/**
 * A bus channel: `emit` calls every subscriber. With `replay`, a new subscriber also gets the
 * last value emitted, so state channels need no separate getter.
 */
export function createChannel({ replay = false } = {}) {
  const listeners = new Set();
  let lastValue;
  let hasValue = false;
  return {
    emit(detail) {
      lastValue = detail;
      hasValue = true;
      listeners.forEach((fn) => fn(detail));
    },
    subscribe(fn) {
      listeners.add(fn);
      if (replay && hasValue) fn(lastValue);
      return () => listeners.delete(fn);
    },
  };
}

export function createRecordBus() {
  return Object.freeze({
    /**
     * { status: 'loading'|'ready'|'error', error, schemaName, schema, title, document, errors,
     * errorPointers }: the record as the SDK holds it, with its validation
     */
    recordState: createChannel({ replay: true }),
    /** { canUndo, canRedo } */
    historyState: createChannel({ replay: true }),
    /** { state: 'idle'|'saving'|'saved'|'error' } */
    saveState: createChannel({ replay: true }),
    /** { text }: the record's state line (saved, previewed, published, errors) */
    statusState: createChannel({ replay: true }),
    /** { busy }: a Preview, Publish or freshness check is running; the form is inert */
    busyState: createChannel({ replay: true }),
    /** the record's `data` after each change: the live draft the channels show */
    draftEvent: createChannel(),
    /** the tiers just published (['preview'] or ['preview', 'live']), for reindexing */
    publishedEvent: createChannel(),
  });
}
