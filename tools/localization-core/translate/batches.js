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
import { fail } from '../result.js';

const MAX_BATCH_BYTES = 7 * 1024 * 1024;

const itemBytes = (item) => new TextEncoder().encode(JSON.stringify(item)).length;

/**
 * Splits vendor items into batches of at most `maxBatchItems` items and `maxBatchBytes`
 * bytes, counted as the UTF-8 JSON array of the batch (at most 7 MB).
 * @returns {{ batches: object[][] }|{ error: object }}
 */
export default function toBatches(items, capabilities = {}) {
  const maxItems = capabilities.maxBatchItems ?? Infinity;
  const maxBytes = Math.min(capabilities.maxBatchBytes ?? MAX_BATCH_BYTES, MAX_BATCH_BYTES);
  const tooBig = items.find((item) => itemBytes(item) + 2 > maxBytes);
  if (tooBig) return fail('payload-too-large', `${tooBig.id} is over the ${maxBytes} byte batch limit`);
  const batches = items.reduce((acc, item) => {
    const bytes = itemBytes(item);
    const last = acc.at(-1);
    if (last && last.items.length < maxItems && last.bytes + 1 + bytes <= maxBytes) {
      last.items.push(item);
      last.bytes += 1 + bytes;
    } else {
      acc.push({ items: [item], bytes: 2 + bytes });
    }
    return acc;
  }, []);
  return { batches: batches.map((b) => b.items) };
}
