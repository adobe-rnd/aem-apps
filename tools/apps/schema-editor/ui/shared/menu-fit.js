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

const BUFFER = 10;

const watched = new WeakSet();

/**
 * nx-popover never flips a `below-*` menu: near the viewport bottom it clamps its height and
 * scrolls. When the whole menu fits above its anchor, move it there, keeping its alignment.
 */
function flipAbove(popover) {
  const { anchor } = popover;
  // Unclamped (it fits), mid-placement, or already flipped: nothing to do.
  if (!popover.open || !anchor || !popover.style.maxHeight) return;
  const gap = parseFloat(getComputedStyle(popover).getPropertyValue('--popover-gap')) || 0;
  const rect = anchor.getBoundingClientRect();
  const { maxHeight } = popover.style;
  popover.style.maxHeight = '';
  const pop = popover.getBoundingClientRect();
  const top = rect.top - gap - pop.height;
  if (top < BUFFER) {
    popover.style.maxHeight = maxHeight;
    return;
  }
  popover.style.top = `${top}px`;
}

/** nx-popover end-aligns a menu that overflows right, which can push it off the left edge. */
function keepInView(popover) {
  if (!popover.open || popover.getBoundingClientRect().left >= BUFFER) return;
  popover.style.left = `${BUFFER}px`;
}

/**
 * Watches an `nx-popover` so that whenever it is placed (on open, scroll or resize) clamped below
 * its anchor, it flips above instead of scrolling, and never starts past the viewport's left edge.
 */
export function fitPopover(popover) {
  if (!popover || watched.has(popover)) return;
  watched.add(popover);
  // Runs after each of nx-popover's style writes, before paint, so the clamped menu never shows.
  // Unobserved while it measures and moves the menu: its own style writes would call it again.
  const options = { attributes: true, attributeFilter: ['style'] };
  const observer = new MutationObserver(() => {
    observer.disconnect();
    flipAbove(popover);
    keepInView(popover);
    observer.observe(popover, options);
  });
  observer.observe(popover, options);
}

/** Click handler for an `nx-menu` trigger (bind it on the slotted trigger button): `fitPopover`. */
export function fitMenuOnOpen(e) {
  fitPopover(e.currentTarget.closest('nx-menu')?.shadowRoot?.querySelector('nx-popover'));
}
