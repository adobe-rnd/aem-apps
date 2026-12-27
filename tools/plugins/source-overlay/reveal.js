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
// How the palette scrolls an entry into view. top and bottom are the entry's edges from
// getBoundingClientRect(), height is the height of the palette's window. Returns the
// `block` for scrollIntoView(), or null when the entry is already fully visible.
export default function revealBlock(top, bottom, height) {
  if (top >= 0 && bottom <= height) return null;
  // taller than the window: put its start (the label) at the top
  if (bottom - top > height) return 'start';
  // nowhere in the window: centre it. Partly in the window: move it the least.
  if (bottom <= 0 || top >= height) return 'center';
  return 'nearest';
}
