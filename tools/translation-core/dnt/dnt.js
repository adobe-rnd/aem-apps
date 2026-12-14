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
import decorateTable from './decorate-table.js';
import parseQuery from './parse-query.js';
import { processAltText, resetAltText } from './process-alt-text.js';
import { parseSheetRef } from './sheet-rules.js';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const parseDocument = (DOMParser, html) => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const root = doc.documentElement?.tagName?.toUpperCase();
  if (root === 'HTML') return doc;
  const full = root === 'BODY' || root === 'HEAD' ? `<html>${html}</html>` : `<html><body>${html}</body></html>`;
  return parser.parseFromString(full, 'text/html');
};

const DNT_ELEMENTS = ['code', 'body > .da-metadata'];

function removeDntAttributes(document) {
  const dntEls = document.querySelectorAll('[translate="no"]');
  dntEls.forEach((el) => { el.removeAttribute('translate'); });
}

function makeHrefsRelative(document) {
  const els = document.querySelectorAll('[href^="https://main--"]');
  els.forEach((el) => {
    const url = new URL(el.getAttribute('href'));
    el.setAttribute('href', `${url.pathname}${url.search}${url.hash}`);
  });
}

export function makeIconSpans(html) {
  // Regex that matches :icon: but not when inside alt text double-quoted string
  const iconRegex = /(?<!alt="[^"]*)(?<!src="[^"]*)(?<!srcset="[^"]*)(?<!href="[^"]*)(?<!(?:https?|urn)[^\s<>]*):([a-zA-Z0-9-]+?):/gm;

  if (!iconRegex.test(html)) return html;

  const result = html.replace(
    iconRegex,
    (_, iconName) => `<span class="icon icon-${iconName}"></span>`,
  );
  // Remove any whitespace after </span>
  return result.replace(/<\/span>\s+/g, '</span>');
}

export function resetIcons(doc) {
  const icons = doc.querySelectorAll('span.icon');
  icons.forEach((icon) => {
    const parent = icon.parentElement;
    const iconClass = [...icon.classList].find((cls) => cls.startsWith('icon-'));
    if (!iconClass) return;
    const name = iconClass.split('-').slice(1).join('-');
    const textIcon = doc.createTextNode(`:${name}:`);
    parent.replaceChild(textIcon, icon);
  });
}

function resetHrefs(doc, org, repo) {
  const anchors = doc.querySelectorAll('[href^="/"]');
  anchors.forEach((a) => {
    const href = a.getAttribute('href');
    a.setAttribute('href', `https://main--${repo}--${org}.aem.page${href}`);
  });
}

/**
 * Wraps each occurrence of dntContent under root in a translate="no" span.
 * @param {Node} root Node to search; skipped if inside translate="no".
 * @param {string} dntContent Literal text to protect.
 * @returns {void}
 */
const addDntWrappers = (root, dntContent) => {
  if (!dntContent) return;
  if (root.closest?.('[translate="no"]')) return;

  const document = root.ownerDocument || root;
  const textNodes = [];
  const collect = (parent) => {
    [...parent.childNodes].forEach((node) => {
      if (node.nodeType === ELEMENT_NODE) {
        if (node.getAttribute('translate') !== 'no') collect(node);
      } else if (node.nodeType === TEXT_NODE && node.nodeValue.includes(dntContent)) {
        textNodes.push(node);
      }
    });
  };
  root.normalize?.();
  collect(root);

  textNodes.forEach((textNode) => {
    const parts = textNode.nodeValue.split(dntContent);
    const fragment = document.createDocumentFragment();

    parts.forEach((part, index) => {
      if (part) fragment.append(document.createTextNode(part));
      if (index < parts.length - 1) {
        const wrapper = document.createElement('span');
        wrapper.classList.add('dnt-text');
        wrapper.setAttribute('translate', 'no');
        wrapper.textContent = dntContent;
        fragment.append(wrapper);
      }
    });

    textNode.replaceWith(fragment);
  });
};

const unwrapDntContent = (document) => {
  document.querySelectorAll('.dnt-text').forEach((dntSpan) => {
    const spanParent = dntSpan.parentNode;
    const textBefore = document.createTextNode(dntSpan.textContent);
    const textAfter = document.createTextNode('');

    spanParent.replaceChild(textAfter, dntSpan);
    spanParent.insertBefore(textBefore, textAfter);
    spanParent.normalize();
  });
};

const addDntInfoToHtml = (html, dntRules, DOMParser) => {
  const document = parseDocument(DOMParser, html);

  makeHrefsRelative(document);

  document.querySelector('header')?.remove();
  document.querySelector('footer')?.remove();

  dntRules.docRules.forEach((rules, block) => {
    const blockEls = document.querySelectorAll(`.${block}`);
    if (!blockEls.length) return;

    blockEls.forEach((blockEl) => {
      rules.forEach((rule) => {
        decorateTable(blockEl, parseQuery(rule));
      });
    });
  });

  dntRules.contentRules.forEach((dntContent) => {
    addDntWrappers(document.body, dntContent);
  });

  DNT_ELEMENTS.forEach((dntElement) => {
    document.querySelectorAll(dntElement).forEach((el) => {
      el.setAttribute('translate', 'no');
    });
  });

  processAltText(document, addDntWrappers);
  return document.documentElement.outerHTML;
};

const extractPattern = (rule) => {
  const { pattern } = rule;
  let condition = 'exists';
  let match = '*';
  if (pattern && pattern.length > 0) {
    if (pattern !== '*' && pattern.includes('(') && pattern.includes(')')) {
      condition = pattern.substring(0, pattern.indexOf('(')).trim();
      match = (pattern.substring(pattern.indexOf('(') + 1, pattern.indexOf(')')).split('||')).map((item) => item.trim().toLowerCase());
    }
  }
  return { condition, match };
};

function parseConfig(config = {}) {
  const docRules = config['custom-doc-rules']?.data || [];
  const contentRules = config['dnt-content-rules']?.data || [];
  const sheetRules = config['dnt-sheet-rules']?.data || [];
  const dntSheetData = config.dnt?.data || [];

  const rules = {
    docRules: new Map(),
    contentRules: [],
    sheetRules: [],
    dntSheets: [],
    dntSheetToColumns: new Map(),
    dntUniversalColumns: [],
    dntPathRules: [],
  };

  docRules.forEach((rule) => {
    const blockList = rule.block.split(',').map((block) => block.trim());
    blockList.forEach((block) => {
      const blockRules = rules.docRules.get(block) || [];
      blockRules.push(rule.rule);
      rules.docRules.set(block, blockRules);
    });
  });

  contentRules.forEach((contentRule) => {
    rules.contentRules.push(contentRule.content);
  });

  sheetRules.forEach((sheetRule) => {
    if (Object.keys(sheetRule).length > 0) {
      rules.sheetRules.push(extractPattern(sheetRule));
    }
  });

  dntSheetData.forEach((row) => {
    const { path, sheet: dntSheet } = parseSheetRef(row['dnt-sheet']);
    const dntColumnsStr = row['dnt-columns'];
    const dntColumns = dntColumnsStr === '*' ? '*' : dntColumnsStr.split(',').map((col) => col.trim());
    if (path) {
      rules.dntPathRules.push({ path, sheet: dntSheet, columns: dntColumns });
    } else if (dntColumns === '*') {
      rules.dntSheets.push(dntSheet);
    } else if (dntSheet === '*') {
      rules.dntUniversalColumns.push(...dntColumns);
    } else {
      rules.dntSheetToColumns.set(dntSheet, dntColumns);
    }
  });

  return rules;
}

export async function removeDnt({
  org, site, html, ext = 'html', DOMParser,
}) {
  const document = parseDocument(DOMParser, html);

  unwrapDntContent(document);
  resetAltText(document);
  resetIcons(document);
  resetHrefs(document, org, site);
  removeDntAttributes(document);
  if (ext === 'json') {
    const { html2json } = await import('./json2html.js');
    return html2json(document.documentElement.outerHTML, DOMParser);
  }
  return document.documentElement.outerHTML;
}

/**
 * Wraps do-not-translate content in markup for a translation service.
 * @param {string} inputText - Document source (HTML or JSON text).
 * @param {Object} config - Site translate config sheets.
 * @param {Object} [options] - Options.
 * @param {string} [options.fileType] - `html` (default) or `json`.
 * @param {string} [options.path] - Language-agnostic document path, used to match `/path` rules.
 * @param {Function} [options.DOMParser] - DOMParser constructor (browser or linkedom).
 * @returns {Promise<string>} HTML with DNT markup applied.
 */
export async function addDnt(inputText, config, { fileType = 'html', path, DOMParser } = {}) {
  let html = inputText;
  const rules = parseConfig(config);

  if (fileType === 'json') {
    const json = JSON.parse(inputText);
    const { json2html } = await import('./json2html.js');
    const document = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');
    html = json2html(json, rules, path, document);
  }

  if (fileType === 'html') {
    html = makeIconSpans(inputText);
  }
  return addDntInfoToHtml(html, rules, DOMParser);
}
