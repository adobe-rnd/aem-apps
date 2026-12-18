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
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../../../tools/plugins/source-overlay/', import.meta.url);

// Runs a classic page script with the given globals (window, document, ...) in place of
// the real ones, and returns `window`. Anything not passed in falls back to Node's globals.
export function loadClassic(file, globals = {}) {
  const scope = { window: {}, ...globals };
  const source = readFileSync(new URL(file, ROOT), 'utf8');
  // eslint-disable-next-line no-new-func
  new Function(...Object.keys(scope), source)(...Object.values(scope));
  return scope.window;
}

export function loadLib() {
  return loadClassic('page/lib.js').aemSourceOverlayLib;
}

// Just enough of an element for code that builds and measures boxes.
export class FakeElement {
  constructor(tag = 'div', props = {}) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.className = '';
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.isConnected = true;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.classList = {
      add: (name) => { this.className = `${this.className} ${name}`.trim(); },
      contains: (name) => this.className.split(' ').includes(name),
    };
    Object.assign(this, props);
  }

  append(...nodes) {
    nodes.forEach((node) => { node.parentElement = this; });
    this.children.push(...nodes);
  }

  // The descendants with this tag name (or all of them for `*`); like the real one, it does
  // not go into shadow roots.
  querySelectorAll(selector) {
    return this.children.flatMap((child) => [
      ...(selector === '*' || child.tagName === selector.toUpperCase() ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }

  replaceChildren(...nodes) {
    this.children = nodes;
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  attachShadow() {
    this.shadowRoot = new FakeElement('shadow-root');
    return this.shadowRoot;
  }

  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }

  remove() {
    this.removed = true;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  scrollIntoView(options) {
    this.scrolled = options;
  }
}

export function rect(left, top, width, height) {
  return {
    left, top, width, height, right: left + width, bottom: top + height,
  };
}

const COMPOUND = /^([a-z][\w-]*)?((?:\.[\w-]+)*)((?:\[[\w-]+(?:\*="[^"]*")?\])*)$/i;

// One selector part: a tag, .classes and [attr] or [attr*="text"] conditions.
function matchesCompound(element, compound) {
  const [, tag, classes, conditions] = compound.match(COMPOUND);
  return (!tag || element.tagName === tag.toUpperCase())
    && [...classes.matchAll(/\.([\w-]+)/g)].every(([, name]) => element.classList.contains(name))
    && [...conditions.matchAll(/\[([\w-]+)(?:\*="([^"]*)")?\]/g)]
      .every(([, name, part]) => name in element.attrs && element.attrs[name].includes(part || ''));
}

// Parts joined by spaces are descendants of each other.
function matchesPath(element, path) {
  if (!matchesCompound(element, path[path.length - 1])) return false;
  const outer = path.slice(0, -1);
  if (!outer.length) return true;
  let ancestor = element.parentElement;
  while (ancestor && !matchesPath(ancestor, outer)) ancestor = ancestor.parentElement;
  return !!ancestor;
}

function htmlElement(tag, attrs, parentElement) {
  const classes = (attrs.class || '').split(' ').filter(Boolean);
  const element = {
    tagName: tag.toUpperCase(),
    attrs,
    parentElement,
    classList: Object.assign([...classes], { contains: (name) => classes.includes(name) }),
    dataset: {},
    parts: [], // child elements and text
    get children() {
      return element.parts.filter((part) => typeof part !== 'string');
    },
    get textContent() {
      return element.parts.map((part) => (typeof part === 'string' ? part : part.textContent)).join('');
    },
    getAttribute: (name) => attrs[name],
    contains: (other) => other === element
      || (!!other.parentElement && element.contains(other.parentElement)),
    closest: (selector) => (matchesPath(element, selector.split(' '))
      ? element : parentElement && parentElement.closest(selector)),
    querySelectorAll: (selector) => element.children.flatMap((child) => [
      ...(matchesPath(child, selector.split(' ')) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]),
    querySelector: (selector) => element.querySelectorAll(selector)[0] || null,
  };
  return element;
}

// A document of the HTML, with what the page-side code asks of elements: tags, classes,
// attributes, text and the selectors above. It reads well-formed HTML without void tags.
export function parseHtml(html) {
  const body = htmlElement('body', {}, null);
  let current = body;
  [...html.matchAll(/<(\/?)([a-z][\w-]*)([^>]*)>|([^<]+)/gi)].forEach(([, closing, tag, attrs, text]) => {
    if (text) {
      if (text.trim()) current.parts.push(text);
    } else if (closing) {
      current = current.parentElement;
    } else {
      const attributes = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)]
        .map(([, name, value]) => [name, value]));
      const element = htmlElement(tag, attributes, current);
      current.parts.push(element);
      current = element;
    }
  });
  return {
    body,
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
  };
}
