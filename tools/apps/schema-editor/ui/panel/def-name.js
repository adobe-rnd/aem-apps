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
import { validateDefName } from '../../core/model/keys.js';

/** Why component `def` can't be renamed to `draft`, or null; keeping its name is fine. */
export function defNameError(model, def, draft) {
  if (draft === def.name) return null;
  const others = model.defs.filter((d) => d.id !== def.id).map((d) => d.name);
  return validateDefName(draft, others);
}
