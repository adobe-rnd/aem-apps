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
/* eslint-disable import/no-unresolved, no-restricted-globals, no-use-before-define, no-await-in-loop, no-plusplus, consistent-return, max-len, no-shadow, default-case, no-console */

/**
 * FindReplace Pro - Advanced Search & Replace Tool for DA Platform
 * Features: Text/Regex/HTML search, bulk operations, multi-path support
 */

import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { crawl } from 'https://da.live/nx/public/utils/tree.js';
import { getColorScheme } from 'https://da.live/nx2/scripts/nx.js';
import {
  hideUrls, fillGroups,
  isPageEmpty, getMatchContext, createSearchRegex, createHTMLSearchRegex, formatHTML,
} from './findreplace-pro-utils.js';

// CONFIGURATION - Easily configurable settings
const CONFIG = {
  RESULTS_PER_PAGE: 10, // Number of results to show per page
  MAX_PAGINATION_BUTTONS: 5, // Maximum number of page buttons to show
};

// Labels the backups that Replace makes. Revert finds them by it, so a new label would lose the old backups.
const REPLACE_LABEL = 'Version created by FindReplace Pro';

const app = {
  context: null,
  token: null,
  results: [],
  selectedFiles: new Set(),
  fileCache: new Map(),
  availablePaths: [],
  orgSiteCache: null, // Committed target; editing the toolbar does not switch sites.
  loadingSite: false,
  activeOperation: false,
  folderTreeLoaded: false,
  searchPaths: [], // Array to store multiple search paths
  pagination: {
    currentPage: 1,
    totalPages: 1,
    filteredResults: null,
  },
};

// Global flag to prevent blur handler interference with autocomplete
let isSelectingFromAutocomplete = false;
let isInteractingWithTree = false;
let messageTimeout;
const autocompleteInputs = new WeakSet();

const API = {
  LIST: 'https://admin.da.live/list',
  SOURCE: 'https://admin.da.live/source',
  VERSION_CREATE: 'https://admin.da.live/versionsource',
  VERSION_LIST: 'https://admin.da.live/versionlist',
  PREVIEW: 'https://admin.hlx.page/preview',
  LIVE: 'https://admin.hlx.page/live',
};

// Multi-Path Management Functions
function addSearchPath(path) {
  if (!path || path.trim() === '') return false;

  const normalizedPath = path.trim().startsWith('/') ? path.trim() : `/${path.trim()}`;

  if (app.searchPaths.includes(normalizedPath)) {
    showMessage(`Path "${normalizedPath}" is already added`, 'warning');
    return false;
  }

  // If folder structure is loaded, validate against it
  if (app.availablePaths.length > 0) {
    const pathExists = app.availablePaths.some((availablePath) => (
      availablePath === normalizedPath || availablePath.startsWith(`${normalizedPath}/`)
    ));
    if (!pathExists) {
      showMessage(`Path "${normalizedPath}" does not exist in this site. Type to browse available paths or use autocomplete.`, 'error');
      return false;
    }
  }
  // If folder structure isn't loaded yet, allow custom paths (user can enter any path)

  app.searchPaths.push(normalizedPath);
  renderPathTags();
  updatePathInfo();
  return true;
}

function removeSearchPath(path) {
  const index = app.searchPaths.indexOf(path);
  if (index > -1) {
    app.searchPaths.splice(index, 1);
    renderPathTags();
    updatePathInfo();
  }
}

function renderPathTags() {
  const container = document.getElementById('path-tags');
  if (!container) return;

  container.innerHTML = '';

  app.searchPaths.forEach((path) => {
    const tag = document.createElement('div');
    tag.className = 'path-tag';
    tag.setAttribute('data-path', path);

    tag.innerHTML = `
      <span class="tag-text"></span>
      <button type="button" class="tag-remove">
        <img src="${new URL('./icons/close.svg', import.meta.url).href}" alt="" aria-hidden="true" class="icon icon-sm">
      </button>
    `;

    // Add remove functionality
    const removeBtn = tag.querySelector('.tag-remove');
    tag.querySelector('.tag-text').textContent = path;
    removeBtn.setAttribute('aria-label', `Remove path ${path}`);
    removeBtn.addEventListener('click', () => {
      removeSearchPath(path);
    });

    container.appendChild(tag);
  });
}

function updatePathInfo() {
  const infoContainer = document.getElementById('path-info');
  if (!infoContainer) return;

  const includeSubfolders = document.getElementById('include-subfolders')?.checked || false;
  const infoText = infoContainer.querySelector('.info-text');

  if (app.searchPaths.length === 0) {
    infoText.textContent = includeSubfolders
      ? 'No paths selected - will search entire site including subfolders'
      : 'No paths selected - will search entire site (root level only)';
  } else {
    const pathCount = app.searchPaths.length;
    const subfolderText = includeSubfolders ? ' including subfolders' : '';
    if (pathCount === 1) {
      infoText.textContent = `Will search ${app.searchPaths[0]}${subfolderText}`;
    } else {
      infoText.textContent = `Will search ${pathCount} selected paths${subfolderText}`;
    }
  }
}

function parseOrgSitePath(raw) {
  const parts = raw.trim().replace(/^\/+|\/+$/g, '').split('/');
  if (parts.length !== 2 || parts.some((part) => !part || /[\s?#\\]/.test(part))) {
    return null;
  }
  return { org: parts[0], site: parts[1] };
}

function parseOrgSite() {
  return app.orgSiteCache;
}

function validateOrgSite() {
  const result = parseOrgSite();
  if (!result) {
    showMessage('Enter an organization and site as /org/site, then select Load.', 'error');
    return false;
  }
  return true;
}

function updateSiteUrl({ org, site }) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('org', org);
    url.searchParams.set('site', site);
    window.history.replaceState(null, '', url);
  } catch (error) {
    console.warn('Could not update the loaded site in the URL:', error);
  }
}

function updateSiteToolbar() {
  const busy = app.loadingSite || app.activeOperation;
  const workspace = document.getElementById('app-workspace');
  const loading = document.getElementById('site-loading');
  const input = document.getElementById('org-site-path');
  const loadButton = document.getElementById('load-site-btn');
  const scanButton = document.getElementById('scan-btn');
  const pathInput = document.getElementById('search-path-input');
  if (workspace) workspace.hidden = !app.orgSiteCache || app.loadingSite;
  if (loading) loading.hidden = !app.loadingSite;
  if (input) input.disabled = busy;
  if (loadButton) {
    loadButton.disabled = busy || !app.token;
    loadButton.textContent = app.loadingSite ? 'Loading...' : 'Load';
  }
  if (scanButton) scanButton.disabled = busy || !app.orgSiteCache;
  if (pathInput) pathInput.disabled = busy || !app.orgSiteCache;
  updateActionButtons();
}

async function loadSite(event) {
  event?.preventDefault();
  if (app.loadingSite || app.activeOperation) return;
  if (!app.token) {
    showMessage('Authentication is not ready. Reload the app and try again.', 'error');
    return;
  }

  const input = document.getElementById('org-site-path');
  const status = document.getElementById('org-site-hint');
  const target = parseOrgSitePath(input.value);
  if (!target) {
    input.setAttribute('aria-invalid', 'true');
    const current = app.orgSiteCache;
    status.textContent = `Enter organization and site as /org/site.${current ? ` Still using /${current.org}/${current.site}.` : ''}`;
    status.classList.add('is-error');
    input.focus();
    return;
  }

  app.loadingSite = true;
  input.removeAttribute('aria-invalid');
  status.classList.remove('is-error');
  status.textContent = `Loading /${target.org}/${target.site}...`;
  updateSiteToolbar();

  try {
    const response = await fetch(`${API.LIST}/${target.org}/${target.site}/`, {
      headers: { Authorization: `Bearer ${app.token}` },
    });
    if (!response.ok) {
      throw new Error(`Site access failed (HTTP ${response.status}). Check the path and your permissions.`);
    }
    const items = await response.json();
    if (!Array.isArray(items)) throw new Error('The site returned an invalid folder listing.');

    app.orgSiteCache = target;
    app.results = [];
    app.selectedFiles.clear();
    app.fileCache.clear();
    app.availablePaths = [];
    app.searchPaths = [];
    app.folderTreeLoaded = false;
    resetPagination();
    renderPathTags();
    updatePathInfo();
    document.getElementById('results-list')?.replaceChildren();
    const resultsContainer = document.querySelector('.results-container');
    if (resultsContainer) resultsContainer.style.display = 'none';
    const suggestions = document.getElementById('suggestions-list');
    if (suggestions) {
      suggestions.replaceChildren();
      suggestions.style.display = 'none';
    }
    ['search-path-input', 'filter-results'].forEach((id) => {
      const field = document.getElementById(id);
      if (field) field.value = '';
    });
    ['files-scanned', 'matches-found', 'files-affected'].forEach((id) => {
      const count = document.getElementById(id);
      if (count) count.textContent = '0';
    });
    const revertText = document.getElementById('revert-btn-text');
    if (revertText) revertText.textContent = 'Revert Selected';
    hideSearchPathsLoader();
    hideSearchPathsMessage();
    updateProgress(0, '');
    setAccordionExpanded('config-content', true);
    input.value = `/${target.org}/${target.site}`;
    status.textContent = `Loaded /${target.org}/${target.site}`;
    updateSiteUrl(target);
  } catch (error) {
    console.error('Site loading failed:', target, error);
    const current = app.orgSiteCache;
    status.textContent = `${error.message}${current ? ` Still using /${current.org}/${current.site}.` : ''}`;
    status.classList.add('is-error');
    input.setAttribute('aria-invalid', 'true');
  } finally {
    app.loadingSite = false;
    updateSiteToolbar();
  }
}

async function runSiteOperation(operation) {
  if (app.loadingSite || app.activeOperation || !validateOrgSite()) return;
  app.activeOperation = true;
  updateSiteToolbar();
  // Replace and Revert read and update the matches, so the selection must not change meanwhile
  const resultsContainer = document.querySelector('.results-container');
  resultsContainer.inert = [executeReplace, bulkRevertLastReplacement].includes(operation);
  try {
    await operation();
  } finally {
    resultsContainer.inert = false;
    app.activeOperation = false;
    updateSiteToolbar();
  }
}

function showMessage(text, type = 'info') {
  const toast = document.getElementById('toast');
  const message = document.querySelector('.toast-message');
  const iconImg = document.querySelector('.toast-icon img');

  if (!toast || !message || !iconImg) return;

  // Update message
  message.textContent = text;

  // Update icon based on type
  const iconPaths = {
    success: './icons/check.svg',
    error: './icons/close.svg',
    warning: './icons/close.svg',
    info: './icons/check.svg',
  };

  iconImg.src = new URL(iconPaths[type] || iconPaths.info, import.meta.url).href;

  // Update toast classes
  toast.className = `toast ${type}`;
  toast.classList.remove('hidden');

  // Auto-hide after 5 seconds
  clearTimeout(messageTimeout);
  messageTimeout = setTimeout(() => {
    toast.classList.add('hidden');
  }, 5000);
}

function updateProgress(percent, text) {
  const container = document.querySelector('.progress-container');
  const fill = document.querySelector('.progress-fill');
  const textEl = document.querySelector('.progress-text');

  if (!container) return;

  if (percent === 0) {
    container.style.display = 'none';
    return;
  }

  container.style.display = 'block';
  const progressBar = container.querySelector('.progress-bar');
  if (progressBar) progressBar.setAttribute('aria-valuenow', String(percent));
  if (fill) fill.style.width = `${percent}%`;
  if (textEl) textEl.textContent = text;
}

// List the files directly inside a folder (no subfolders).
// DA returns large folders in pages, so keep requesting until there is no next page.
async function listFolderFiles(folderPath) {
  const files = [];
  let nextPageToken = null;

  do {
    const headers = { Authorization: `Bearer ${app.token}` };
    if (nextPageToken) headers['da-continuation-token'] = nextPageToken;

    const response = await fetch(`${API.LIST}${folderPath}`, { headers });
    if (!response.ok) {
      throw new Error(`Folder listing failed for ${folderPath}: HTTP ${response.status}`);
    }

    // Folders have no extension, so this keeps files only
    const items = await response.json();
    files.push(...items.filter((item) => item.ext));

    nextPageToken = response.headers.get('da-continuation-token');
  } while (nextPageToken);

  return files;
}

async function fetchContent(path, useCache = true) {
  // For empty page detection, always fetch fresh content
  if (useCache && app.fileCache.has(path)) {
    const cachedContent = app.fileCache.get(path);
    return { success: true, content: cachedContent };
  }

  const { token } = app;
  const cleanPath = path.startsWith('/') ? path.substring(1) : path;
  const url = `${API.SOURCE}/${cleanPath}`;

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'reload', // The browser can have an old copy, which a JSON scan would read too
    });

    if (response.ok) {
      const content = await response.text();

      // Cache the content for regular searches
      if (useCache) {
        app.fileCache.set(path, content);
      }
      // DA never matches a weak ETag (W/), and a compressed page comes with one
      return { success: true, content, etag: response.headers.get('etag')?.replace(/^W\//, '') };
    }
    // Non-200 response (404, 500, etc.) - not empty, just inaccessible
    return { success: false, error: `HTTP ${response.status}` };
  } catch (error) {
    // Network error, throttling, etc. - not empty, just failed to fetch
    return { success: false, error: error.message };
  }
}

async function createVersion(path, description = REPLACE_LABEL) {
  const { token } = app;
  const cleanPath = path.startsWith('/') ? path.substring(1) : path;
  const url = `${API.VERSION_CREATE}/${cleanPath}`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        label: description,
      }),
    });

    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        try {
          const result = await response.json();
          if (result?.success === false) {
            console.error('Version creation was rejected:', path, response.status);
            return { success: false, status: response.status };
          }
          return { success: true, status: response.status, data: result };
        } catch (jsonError) {
          console.warn('Version created with an unreadable JSON response:', path, jsonError);
          return { success: true, status: response.status };
        }
      } else {
        return { success: true, status: response.status };
      }
    } else {
      console.error('Version creation failed:', path, response.status);
      return { success: false, status: response.status };
    }
  } catch (error) {
    console.error('Version creation failed:', path, error);
    return { success: false };
  }
}

async function getVersionList(path) {
  const { token } = app;
  const cleanPath = path.startsWith('/') ? path.substring(1) : path;
  const url = `${API.VERSION_LIST}/${cleanPath}`;

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (response.ok) {
      const result = await response.json();

      // The API might return versions in different formats, let's handle both
      if (Array.isArray(result)) {
        return result;
      } if (result.data && Array.isArray(result.data)) {
        return result.data;
      } if (result.versions && Array.isArray(result.versions)) {
        return result.versions;
      }
      return result;
    }
    console.error('Version listing failed:', path, response.status);
    return null;
  } catch (error) {
    console.error('Version listing failed:', path, error);
    return null;
  }
}

async function getVersionContentByUrl(versionUrl) {
  const { token } = app;
  // DA version-list entries contain API-relative versionsource URLs.
  const url = `https://admin.da.live${versionUrl}`;

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store', // DA answers 403 when the browser has a copy of the version
    });

    if (response.ok) {
      const content = await response.text();
      return content;
    }
    console.error('Version content fetch failed:', versionUrl, response.status);
    return null;
  } catch (error) {
    console.error('Version content fetch failed:', versionUrl, error);
    return null;
  }
}

// Saves only over the version with the `etag`, if there is one. Returns null if the page changed.
async function saveContent(path, content, etag) {
  const { token } = app;
  const cleanPath = path.startsWith('/') ? path.substring(1) : path;
  const url = `${API.SOURCE}/${cleanPath}`;

  try {
    const body = new FormData();
    body.append('data', new Blob([content], { type: 'text/html' }));

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(etag && { 'If-Match': etag }),
      },
      body,
    });

    if (!response.ok) console.error('Content save failed:', path, response.status);
    return response.status === 412 ? null : response.ok;
  } catch (error) {
    console.error('Content save failed:', path, error);
    return false;
  }
}

async function revertToPreFindReplaceVersion(filePath, check = () => ({ success: true }), onRestore = () => {}) {
  try {
    // Get all versions for this file
    const versions = await getVersionList(filePath);

    // Check the page here, as a deleted page has no versions
    const page = await check();
    if (!page.success) return page;

    if (!versions || !Array.isArray(versions)) {
      return { success: false, skipped: false };
    }

    // Get the backup of the last Replace, not a version that an author named or the backup of a Revert
    const [latestVersion] = versions
      .filter((version) => version.url && version.label === REPLACE_LABEL && version.timestamp)
      .sort((a, b) => b.timestamp - a.timestamp);
    if (!latestVersion) return { success: false, noBackup: true };

    const previousContent = await getVersionContentByUrl(latestVersion.url);
    if (!previousContent) {
      return { success: false, skipped: false };
    }

    // Keep version selection before backup creation so the new backup cannot become the restore target.
    const backup = await createVersion(filePath, `Revert(${latestVersion.label})`);
    if (!backup.success) {
      return { success: false, skipped: true };
    }

    // Restore the previous content
    const success = await saveContent(filePath, previousContent, page.etag);
    if (success) await onRestore(previousContent);

    return success === null ? { changed: true } : { success, skipped: false };
  } catch (error) {
    console.error('Version restore failed:', filePath, error);
    return { success: false, skipped: false };
  }
}

async function bulkRevertLastReplacement() {
  // Get selected files from results, not from selectedFiles set
  const selectedResults = app.results.filter((result) => result.selected);
  if (selectedResults.length === 0) {
    showMessage('No files selected for revert', 'error');
    return;
  }

  // Clear cache after revert to ensure fresh content on next scan
  app.fileCache.clear();

  // eslint-disable-next-line no-alert
  const confirmation = confirm(
    `Undo the last Replace in ${selectedResults.length} selected files?\n\n`
    + 'This will restore each file to its newest backup from Replace, however old, without the edits made since. Files will only be restored if a safety backup succeeds.',
  );

  if (!confirmation) return;

  try {
    updateProgress(0, 'Finding pre-replacement versions...');

    const revertPromises = selectedResults.map(async (result, index) => {
      const filePath = result.file.path;
      const fileName = filePath.split('/').pop();
      updateProgress(((index + 1) / selectedResults.length) * 100, `Reverting ${fileName}...`);

      const outcome = await revertToPreFindReplaceVersion(
        filePath,
        // The empty originalContent of a JSON file also lets Revert restore an emptied one
        () => checkPage(filePath, result.originalContent, result.storedContent),
        (content) => updateResult(result, content),
      );
      if (outcome.skipped) {
        updateProgress(((index + 1) / selectedResults.length) * 100, `Skipped ${fileName} - backup creation failed`);
      }
      return { ...outcome, path: filePath };
    });

    const results = await Promise.all(revertPromises);
    const successCount = results.filter((r) => r.success).length;
    const skippedFiles = results.filter((r) => r.skipped).map((r) => r.path);
    const noBackupFiles = results.filter((r) => r.noBackup).map((r) => r.path);
    const failedFiles = results.filter((r) => !r.success && !r.skipped && !r.changed && !r.noBackup).map((r) => r.path);
    const changedText = skipChangedFiles(selectedResults, results);
    // People revert again after a failure, which only the failed files need
    const unselectRestored = successCount > 0 && failedFiles.length + skippedFiles.length > 0;
    if (unselectRestored) unselectFiles(selectedResults.filter((result, index) => results[index].success));

    // Clear entire cache after revert operations to ensure fresh content on next search
    app.fileCache.clear();
    displayResults(app.pagination?.filteredResults);

    updateProgress(100, 'Revert complete!');

    if (failedFiles.length > 0 || skippedFiles.length > 0 || noBackupFiles.length > 0 || changedText) {
      const messages = [`Reverted ${successCount}/${selectedResults.length} files.`];
      if (unselectRestored) messages.push('Unselected the reverted files; select them again to preview or publish them.');
      if (skippedFiles.length > 0) {
        messages.push(`Skipped ${skippedFiles.length} (backup creation failed): ${skippedFiles.map((f) => f.split('/').pop()).join(', ')}.`);
      }
      if (noBackupFiles.length > 0) {
        messages.push(`Skipped ${noBackupFiles.length} without a Replace backup: ${noBackupFiles.map((f) => f.split('/').pop()).join(', ')}.`);
      }
      if (failedFiles.length > 0) {
        messages.push(`Failed ${failedFiles.length}: ${failedFiles.map((f) => f.split('/').pop()).join(', ')}.`);
      }
      showMessage(messages.join(' ') + changedText, 'warning');
    } else {
      showMessage(`Successfully reverted ${successCount} files`, 'success');
    }
  } catch (error) {
    showMessage(`Bulk revert failed: ${error.message}`, 'error');
    updateProgress(0, '');
  }
}

function filterContentByTarget(content, targetType, customSelector) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(content, 'text/html');

    switch (targetType) {
      case 'page-metadata': {
        // Look for metadata table/div at the top of the page
        const metadata = doc.querySelector('.metadata, table[name="metadata"], #metadata');
        return metadata ? metadata.textContent || metadata.innerText || '' : '';
      }

      case 'section-metadata': {
        // Look for section metadata (divs with specific classes or patterns)
        const sections = doc.querySelectorAll('.section-metadata, [class*="section"], [data-aue-type="section"]');
        return Array.from(sections).map((section) => section.textContent || section.innerText || '').join(' ');
      }

      case 'blocks': {
        // Look for block content (divs with specific classes that indicate blocks)
        const blocks = doc.querySelectorAll('.block, [class*="block"], .cards, .hero, .columns, .accordion, .fragment');
        return Array.from(blocks).map((block) => block.textContent || block.innerText || '').join(' ');
      }

      case 'main-content': {
        // Look for main content area, excluding headers, footers, and metadata
        const main = doc.querySelector('main');
        if (main) {
          // Remove metadata and other non-content elements from main
          const mainClone = main.cloneNode(true);
          const metadata = mainClone.querySelector('.metadata, table[name="metadata"], #metadata');
          if (metadata) metadata.remove();
          return mainClone.textContent || mainClone.innerText || '';
        }
        return '';
      }

      case 'custom': {
        if (!customSelector) return '';
        try {
          const elements = doc.querySelectorAll(customSelector);
          return Array.from(elements).map((el) => el.textContent || el.innerText || '').join(' ');
        } catch (e) {
          // Invalid selector
          return '';
        }
      }

      default:
        return content;
    }
  } catch (error) {
    // If DOM parsing fails, return original content
    return content;
  }
}

// The text of an HTML source, with the place of each character in the page
function getText(source, start) {
  const places = [];
  const text = source.replace(/&[#\w]+;|[\s\S]/g, (part, i) => {
    const decoded = part.length > 1
      ? new DOMParser().parseFromString(`<body>${part}`, 'text/html').documentElement.textContent : part;
    // A character reference has one place, an unknown one stays as text
    for (let j = 0; j < decoded.length; j += 1) places.push(start + i + (decoded === part ? j : 0));
    return decoded;
  });
  return { text, places: [...places, start + source.length] };
}

// The texts between the tags of the page that are in the target
function getTargetTexts(content, targetType, customSelector) {
  // The parsed page does not know the places, so number the texts to see which ones it has in the
  // target. White space gets no number, as that could change how the page parses.
  const parts = content.split(/(<!--[\s\S]*?-->|<[a-z/!](?:=\s*(?:"[^"]*"|'[^']*')|=(?!\s*["'])|[^=>])*>)/i);
  const numberedContent = parts
    .map((part, i) => (i % 2 || !/[^\t\n\f\r ]/.test(part) ? part : `\uFDD0${i};${part}`))
    .join('');
  const targetContent = filterContentByTarget(numberedContent, targetType, customSelector);
  const inTarget = new Set(targetContent.match(/\uFDD0\d+;/g));
  let end = 0;
  return parts.flatMap((part, i) => {
    end += part.length;
    return inTarget.has(`\uFDD0${i};`) ? getText(part, end - part.length) : [];
  });
}

function replaceTextInElement(element, regex, replaceTerm) {
  // Walk through all text nodes and replace content
  const walker = document.createTreeWalker(
    element,
    NodeFilter.SHOW_TEXT,
    null,
    false,
  );

  const textNodes = [];
  let node = walker.nextNode();
  while (node) {
    textNodes.push(node);
    node = walker.nextNode();
  }

  textNodes.forEach((textNode) => {
    if (textNode.textContent) {
      textNode.textContent = textNode.textContent.replace(regex, replaceTerm);
    }
  });
}

function replaceInTargetedContent(content, searchTerm, replaceTerm, targetType, customSelector) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(content, 'text/html');

    // Get search options
    const searchType = document.getElementById('search-type')?.value || 'contains';
    const caseSensitive = document.getElementById('case-sensitive')?.checked || false;
    const regex = createSearchRegex(searchTerm, searchType, caseSensitive);

    let targetElements = [];

    switch (targetType) {
      case 'page-metadata': {
        const metadata = doc.querySelector('.metadata, table[name="metadata"], #metadata');
        if (metadata) targetElements = [metadata];
        break;
      }

      case 'section-metadata': {
        targetElements = Array.from(doc.querySelectorAll('.section-metadata, [class*="section"], [data-aue-type="section"]'));
        break;
      }

      case 'blocks': {
        targetElements = Array.from(doc.querySelectorAll('.block, [class*="block"], .cards, .hero, .columns, .accordion, .fragment'));
        break;
      }

      case 'main-content': {
        const main = doc.querySelector('main');
        if (main) {
          targetElements = [main];
          // Remove metadata from replacement scope
          const metadata = main.querySelector('.metadata, table[name="metadata"], #metadata');
          if (metadata) {
            targetElements = Array.from(main.children).filter((child) => child !== metadata);
          }
        }
        break;
      }

      case 'custom': {
        if (customSelector) {
          try {
            targetElements = Array.from(doc.querySelectorAll(customSelector));
          } catch (e) {
            // Invalid selector, return original content
            return content;
          }
        }
        break;
      }
    }

    // Replace text content in target elements
    targetElements.forEach((element) => {
      replaceTextInElement(element, regex, replaceTerm);
    });

    return doc.documentElement.outerHTML;
  } catch (error) {
    // If DOM manipulation fails, return original content
    return content;
  }
}

function searchForElements(content, selector) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(content, 'text/html');
    const elements = doc.querySelectorAll(selector);

    if (elements.length === 0) {
      return { matches: [], updatedContent: content };
    }

    // Create matches for each found element
    const matches = Array.from(elements).map((element, index) => {
      const elementText = element.textContent?.trim() || '';
      const elementHTML = element.outerHTML;

      return {
        index,
        match: `Element ${index + 1}: ${selector}`,
        context: elementText.length > 100 ? `${elementText.substring(0, 100)}...` : elementText,
        line: `Found element: ${selector}`,
        elementHTML: elementHTML.length > 200 ? `${elementHTML.substring(0, 200)}...` : elementHTML,
      };
    });

    return {
      matches,
      updatedContent: content,
      elementCount: elements.length,
      foundElements: true,
    };
  } catch (error) {
    return { matches: [], updatedContent: content };
  }
}

// HTML Mode: Search and replace entire HTML blocks - work directly with raw content
function searchAndReplaceHTML(content, searchTerm, replaceTerm = '', caseSensitive = false) {
  if (!searchTerm) return { matches: [], updatedContent: content };

  // Work directly with raw content - no formatting or normalization
  const searchContent = content;
  const searchType = document.getElementById('search-type')?.value || 'contains';
  const regex = createHTMLSearchRegex(searchTerm, searchType, caseSensitive);

  const lineMatchCounts = {};
  const matches = Array.from(searchContent.matchAll(regex), (match) => {
    // Calculate line numbers from the same content we're searching (raw content)
    const lineNum = searchContent.substring(0, match.index).split('\n').length;

    // Track the sequence of this match on its line
    if (!lineMatchCounts[lineNum]) {
      lineMatchCounts[lineNum] = 0;
    }
    lineMatchCounts[lineNum]++;

    return {
      match: match[0],
      index: match.index,
      line: lineNum,
      context: getMatchContext(searchContent, match.index, 150), // Context from raw content
      sequenceOnLine: lineMatchCounts[lineNum],
    };
  });

  let updatedContent = content;
  if (replaceTerm !== undefined && matches.length > 0) {
    // Use the same processed search term for replacement
    const replacementRegex = createHTMLSearchRegex(searchTerm, searchType, caseSensitive);
    updatedContent = content.replace(replacementRegex, replaceTerm);
  }

  return {
    matches,
    updatedContent,
  };
}

function searchInContent(content, searchTerm, replaceTerm = '') {
  const targetType = document.getElementById('target-type')?.value || 'all';
  const customSelector = document.getElementById('custom-selector')?.value?.trim();

  // Handle element-only search for custom selectors
  if (targetType === 'custom' && !searchTerm && customSelector) {
    return searchForElements(content, customSelector);
  }

  if (!searchTerm) return { matches: [], updatedContent: content };

  // Format HTML content for better line-by-line parsing, or take only the texts in the target
  const targetTexts = targetType === 'all' ? null : getTargetTexts(content, targetType, customSelector);
  let contentForSearch = targetTexts ? targetTexts.map(({ text }) => text).join('\n') : formatHTML(content);

  const excludeUrls = document.getElementById('exclude-urls').checked;
  const contentWithoutUrls = excludeUrls ? hideUrls(contentForSearch) : '';
  if (!excludeUrls && !targetTexts) {
    // Remove class and id attributes (not URLs)
    contentForSearch = contentForSearch
      .replace(/class="[^"]*"/gi, '')
      .replace(/id="[^"]*"/gi, '');
  }

  // Get search options
  const searchType = document.getElementById('search-type')?.value || 'contains';
  const caseSensitive = document.getElementById('case-sensitive')?.checked || false;
  const htmlMode = document.getElementById('html-mode')?.checked || false;

  // HTML Mode: Search and replace entire HTML blocks
  if (htmlMode) {
    return searchAndReplaceHTML(content, searchTerm, replaceTerm, caseSensitive);
  }

  const regex = createSearchRegex(searchTerm, searchType, caseSensitive);

  // In a target, a match is within one text and has its place in the page
  let textIndex = 0;
  const targetMatches = targetTexts?.flatMap(({ text, places }) => {
    const found = Array.from(text.matchAll(regex), (match) => ({
      0: match[0],
      index: textIndex + match.index,
      place: {
        start: places[match.index],
        end: places[match.index + match[0].length],
        groups: { ...[...match], ...match.groups },
        regex: String(regex),
      },
    }));
    textIndex += text.length + 1;
    return found;
  });

  const lineMatchCounts = {}; // Track how many matches per line
  const matches = Array.from(targetMatches ?? contentForSearch.matchAll(regex), (match) => {
    const lineNum = contentForSearch.substring(0, match.index).split('\n').length;

    // Track the sequence of this match on its line
    if (!lineMatchCounts[lineNum]) {
      lineMatchCounts[lineNum] = 0;
    }
    lineMatchCounts[lineNum]++;

    return {
      match: match[0],
      index: match.index,
      line: lineNum,
      context: getMatchContext(contentForSearch, match.index, 75),
      sequenceOnLine: lineMatchCounts[lineNum],
      place: match.place,
    };
  }).filter(({ match, index }) => (
    // After counting, as the replace counts the matches in URLs too. A regex match can be empty.
    !excludeUrls || !contentWithoutUrls.slice(index, index + (match.length || 1)).includes('\0')
  ));

  let updatedContent = content;
  if (replaceTerm && matches.length > 0) {
    if (targetType === 'all') {
      // For 'all' content, use the existing simple replacement approach
      const excludeUrls = document.getElementById('exclude-urls').checked;
      const urlPlaceholders = [];
      let tempContent = content;

      // Only protect URLs if exclude URLs is enabled
      if (excludeUrls) {
        tempContent = tempContent.replace(/href="[^"]*"/gi, (matchedText) => {
          const placeholder = `__HREF_${urlPlaceholders.length}__`;
          urlPlaceholders.push(matchedText);
          return placeholder;
        });

        tempContent = tempContent.replace(/src="[^"]*"/gi, (matchedText) => {
          const placeholder = `__SRC_${urlPlaceholders.length}__`;
          urlPlaceholders.push(matchedText);
          return placeholder;
        });

        tempContent = tempContent.replace(/https?:\/\/[^\s<>"']+/gi, (matchedText) => {
          const placeholder = `__URL_${urlPlaceholders.length}__`;
          urlPlaceholders.push(matchedText);
          return placeholder;
        });
      }

      updatedContent = tempContent.replace(regex, replaceTerm);

      // Only restore URLs if they were protected
      if (excludeUrls) {
        urlPlaceholders.forEach((originalUrl, index) => {
          updatedContent = updatedContent.replace(`__HREF_${index}__`, originalUrl);
          updatedContent = updatedContent.replace(`__SRC_${index}__`, originalUrl);
          updatedContent = updatedContent.replace(`__URL_${index}__`, originalUrl);
        });
      }
    } else {
      // For targeted content, use DOM-based replacement
      updatedContent = replaceInTargetedContent(content, searchTerm, replaceTerm, targetType, customSelector);
    }
  }

  return { matches, updatedContent };
}

// Searches the saved page again, as the next Replace starts from it. The matches come back
// unselected, as the new text can match too.
async function updateResult(result, savedContent) {
  // Helix 6 can store a page in another format than it was sent
  const { content = savedContent } = await fetchContent(result.file.path, false);
  if (result.isJsonFile) {
    result.storedContent = content;
    return; // Its matches are not from a search in a page
  }
  Object.assign(result, { originalContent: content, updatedContent: content, matches: [] });
  try {
    result.matches = searchInContent(content, document.getElementById('search-term').value.trim()).matches;
  } catch (error) {
    // The page is saved, but the search can have an unfinished regular expression by now
  }
}

async function scanFiles() {
  // Reset pagination for new search
  resetPagination();

  // Validate org/site configuration first
  if (!validateOrgSite()) {
    return;
  }

  const searchTerm = document.getElementById('search-term')?.value?.trim();
  const targetType = document.getElementById('target-type')?.value || 'all';
  const customSelector = document.getElementById('custom-selector')?.value?.trim();
  const findBlankPages = document.getElementById('find-blank-pages')?.checked || false;
  const findJsonFiles = document.getElementById('find-json-files')?.checked || false;

  // For custom selector, allow element-only searches (no search term required)
  // For blank page search, no search term is required
  if (!searchTerm && targetType !== 'custom' && !findBlankPages && !findJsonFiles) {
    showMessage('Please enter a search term', 'error');
    return;
  }

  if (targetType === 'custom' && !customSelector) {
    showMessage('Please enter a CSS selector when using Custom Selector mode', 'error');
    return;
  }

  const replaceTerm = document.getElementById('replace-term')?.value || '';

  try {
    let pathsText;
    if (app.searchPaths.length === 0) {
      pathsText = 'entire site';
    } else if (app.searchPaths.length === 1) {
      [pathsText] = app.searchPaths;
    } else {
      pathsText = `${app.searchPaths.length} selected paths`;
    }
    showMessage(`Scanning files in ${pathsText}...`, 'info');
    updateProgress(10, 'Starting crawl...');

    app.results = [];
    let filesScanned = 0;
    let matchesFound = 0;

    // Get org/site configuration to build proper paths for crawl
    const orgSite = parseOrgSite();
    if (!orgSite) {
      showMessage('Please configure org/site path first', 'error');
      updateProgress(0, '');
      return;
    }

    // Build proper paths with org/site prefix for crawl function
    let crawlPaths;
    if (app.searchPaths.length > 0) {
      // Use specified search paths, ensuring they have org/site prefix
      crawlPaths = app.searchPaths.map((path) => {
        const cleanPath = path.startsWith('/') ? path.substring(1) : path;
        return `/${orgSite.org}/${orgSite.site}/${cleanPath}`.replace(/\/+/g, '/');
      });
    } else {
      // Default to org/site root
      crawlPaths = [`/${orgSite.org}/${orgSite.site}`];
    }

    // Both modes find files the same way and differ only in how each file is checked
    let processItem;
    const scannedPaths = new Set(); // The search paths can overlap, so check each file only once

    // JSON mode: check .json files only
    if (findJsonFiles) {
      const excludePathsInput = document.getElementById('exclude-paths')?.value?.trim() || '';
      const excludePaths = excludePathsInput ? excludePathsInput.split(',').map((p) => p.trim()) : [];
      const modifiedSinceInput = document.getElementById('modified-since')?.value;
      const modifiedSince = modifiedSinceInput ? new Date(modifiedSinceInput) : null;
      const isFilteredOut = (item) => excludePaths.some((excludePath) => (
        item.path.includes(excludePath.startsWith('/') ? excludePath : `/${excludePath}`)
      )) || (modifiedSince && new Date(item.lastModified * 1000) < modifiedSince);
      const { token } = app;

      processItem = async (item) => {
        if (item.ext !== 'json' || isFilteredOut(item) || scannedPaths.has(item.path)) return;
        scannedPaths.add(item.path);

        filesScanned++;
        updateProgress(20 + Math.min((filesScanned / 100) * 70, 70), `Checking ${item.name}...`);
        const cleanPath = item.path.startsWith('/') ? item.path.substring(1) : item.path;
        const url = `${API.SOURCE}/${cleanPath}`;
        try {
          const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
          if (!response.ok) {
            console.error('JSON source fetch failed:', item.path, response.status);
            return;
          }
          const contentText = await response.text();
          // Strict parse after minimal normalization
          const trimmed = contentText.trimStart().replace(/^\uFEFF/, '').replace(/^\)\]\}',?\s*/, '');
          try {
            JSON.parse(trimmed);
          } catch (e) {
            return; // not JSON
          }
          // If no search term, include all JSON files (one generic match)
          if (!searchTerm) {
            app.results.push({
              file: item,
              matches: [{
                match: 'JSON file',
                index: 0,
                line: 1,
                context: 'Detected JSON content',
                sequenceOnLine: 1,
                selected: true,
              }],
              originalContent: '',
              updatedContent: '',
              selected: true,
              foundElements: false,
              elementCount: 0,
              isJsonFile: true,
              storedContent: contentText,
            });
            matchesFound += 1;
            return;
          }
          // Search within raw JSON text using existing regex options
          const searchType = document.getElementById('search-type')?.value || 'contains';
          const caseSensitive = document.getElementById('case-sensitive')?.checked || false;
          const regex = createSearchRegex(searchTerm, searchType, caseSensitive);
          const lineMatchCounts = {};
          const matches = Array.from(trimmed.matchAll(regex), (m) => {
            const idx = m.index;
            const line = trimmed.substring(0, idx).split('\n').length;
            if (!lineMatchCounts[line]) lineMatchCounts[line] = 0;
            lineMatchCounts[line]++;
            return {
              match: m[0],
              index: idx,
              line,
              context: getMatchContext(trimmed, idx, 75),
              sequenceOnLine: lineMatchCounts[line],
              selected: true,
            };
          });
          if (matches.length === 0) return;

          app.results.push({
            file: item,
            matches,
            originalContent: '',
            updatedContent: '',
            selected: true,
            foundElements: false,
            elementCount: 0,
            isJsonFile: true,
            storedContent: contentText,
          });
          matchesFound += matches.length;
        } catch (error) {
          console.error('JSON scan failed:', item.path, error);
        }
      };
    } else {
      processItem = async (item) => {
        // Only process HTML files
        if (!item.path.endsWith('.html') || scannedPaths.has(item.path)) return;
        scannedPaths.add(item.path);

        filesScanned++;
        updateProgress(20 + Math.min((filesScanned / 100) * 70, 70), `Scanning ${item.name}...`);

        // Use cache for all searches for better performance
        const fetchResult = await fetchContent(item.path, true);

        // Handle blank page search
        if (findBlankPages) {
          // Skip files that failed to fetch (network errors, throttling, etc.)
          if (!fetchResult.success) {
            return; // Don't include fetch failures as empty pages
          }

          // For blank page search, check if source API returns no content
          const isBlank = isPageEmpty(fetchResult.content);
          if (isBlank) {
            const result = {
              file: item,
              matches: [{
                match: 'Empty Page',
                index: 0,
                line: 1,
                context: 'Page has no source content',
                sequenceOnLine: 1,
                selected: true,
              }],
              originalContent: fetchResult.content || '',
              updatedContent: fetchResult.content || '',
              selected: true,
              foundElements: false,
              elementCount: 0,
              isBlankPage: true,
            };
            app.results.push(result);
            matchesFound++;
          }
          return; // Continue to next file
        }

        // Regular search logic
        if (!fetchResult.success || !fetchResult.content) return;

        const result = searchInContent(fetchResult.content, searchTerm, replaceTerm);
        if (result.matches.length > 0) {
          const fileResult = {
            file: item,
            matches: result.matches,
            originalContent: fetchResult.content,
            updatedContent: result.updatedContent,
            selected: true,
            foundElements: result.foundElements || false,
            elementCount: result.elementCount || 0,
          };
          app.results.push(fileResult);
          matchesFound += result.matches.length;
        }
      };
    }

    const includeSubfolders = document.getElementById('include-subfolders')?.checked || false;
    if (includeSubfolders) {
      // Process each crawl path using DA's crawl function (includes all subfolders)
      const crawlPromises = crawlPaths.map(async (crawlPath) => {
        const { results } = crawl({
          path: crawlPath,
          callback: processItem,
          throttle: 10, // Same as DA's own search
        });
        return results;
      });
      await Promise.all(crawlPromises);
    } else {
      // Only scan files directly inside each search path, 10 at a time
      const fileLists = await Promise.all(crawlPaths.map(listFolderFiles));
      const queue = fileLists.flat();
      const workers = Array.from({ length: Math.min(10, queue.length) }, async () => {
        while (queue.length) {
          await processItem(queue.shift());
        }
      });
      await Promise.all(workers);
    }

    // Initialize all matches as selected by default and populate selectedFiles
    app.selectedFiles.clear();
    app.results.forEach((result, index) => {
      // Set file as selected since all matches are selected by default
      app.selectedFiles.add(index);
      // Initialize all matches as selected
      result.matches.forEach((match) => {
        if (match.selected === undefined) {
          match.selected = true;
        }
      });
    });

    // filesScanned is already tracked in processItem
    // matchesFound is already tracked in processItem

    updateProgress(100, 'Scan complete!');

    // Update UI
    document.getElementById('files-scanned').textContent = filesScanned;
    document.getElementById('matches-found').textContent = matchesFound;
    document.getElementById('files-affected').textContent = app.results.length;

    displayResults();

    // Show results container and auto-expand accordion
    const resultsContainer = document.querySelector('.results-container');
    resultsContainer.style.display = 'block';

    // Auto-expand the results accordion
    setAccordionExpanded('search-results', true);

    // Auto-collapse config accordion when results appear
    const configAccordion = document.getElementById('config-accordion');
    const configContent = document.getElementById('config-content');
    if (configAccordion && configContent && app.results.length > 0) {
      setAccordionExpanded('config-content', false);
    }

    const executeBtn = document.getElementById('execute-btn');
    const exportBtn = document.getElementById('export-btn');
    const revertBtn = document.getElementById('revert-btn');
    const bulkPublishBtn = document.getElementById('bulk-publish-btn');
    // Disable execute for blank pages and JSON search-only mode
    if (executeBtn) executeBtn.disabled = app.results.length === 0 || findBlankPages || findJsonFiles;
    if (exportBtn) exportBtn.disabled = app.results.length === 0;
    if (revertBtn) revertBtn.disabled = app.results.length === 0;
    if (bulkPublishBtn) bulkPublishBtn.disabled = app.results.length === 0;

    const targetType = document.getElementById('target-type')?.value || 'all';
    const targetLabel = document.querySelector(`#target-type option[value="${targetType}"]`)?.textContent || 'All Content';
    const customSelector = document.getElementById('custom-selector')?.value?.trim();

    let message;
    if (findBlankPages) {
      message = `Found ${app.results.length} empty pages (no source content)`;
    } else if (findJsonFiles) {
      if (!searchTerm) {
        message = `Found ${app.results.length} JSON files`;
      } else {
        message = `Found ${matchesFound} matches in ${app.results.length} JSON files`;
      }
    } else if (targetType === 'custom' && !searchTerm && customSelector) {
      const totalElements = app.results.reduce((total, result) => total + (result.elementCount || 0), 0);
      message = `Found ${totalElements} ${customSelector} elements in ${app.results.length} files`;
    } else {
      message = `Found ${matchesFound} matches in ${app.results.length} files (searching: ${targetLabel})`;
    }

    showMessage(message, 'success');
  } catch (error) {
    showMessage(`Error: ${error.message}`, 'error');
    updateProgress(0, '');
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function updateActionButtons() {
  const hasSelected = app.selectedFiles.size > 0 && app.orgSiteCache
    && !app.loadingSite && !app.activeOperation;
  const executeBtn = document.getElementById('execute-btn');
  const exportBtn = document.getElementById('export-btn');
  const bulkPublishBtn = document.getElementById('bulk-publish-btn');
  const revertBtn = document.getElementById('revert-btn');

  const findBlankPages = document.getElementById('find-blank-pages')?.checked || false;
  const findJsonFiles = document.getElementById('find-json-files')?.checked || false;

  if (executeBtn) executeBtn.disabled = !hasSelected || findBlankPages || findJsonFiles;
  if (exportBtn) exportBtn.disabled = !hasSelected;
  if (bulkPublishBtn) bulkPublishBtn.disabled = !hasSelected;
  if (revertBtn) revertBtn.disabled = !hasSelected;

  // Update button text with count
  updateBulkButtonText();
  updateExportButtonText();
}

function displayResults(filteredResults = null) {
  const list = document.getElementById('results-list');
  if (!list) return;

  list.innerHTML = '';

  // Don't clear selectedFiles here - preserve selection state during pagination

  // Use filtered results if provided, otherwise use all results
  const resultsToShow = filteredResults || app.results;

  // Store filtered results for pagination
  app.pagination.filteredResults = filteredResults;

  if (resultsToShow.length === 0) {
    const message = filteredResults ? 'No results match the filter' : 'No matches found';
    list.innerHTML = `<div style="padding: 20px; text-align: center;">${message}</div>`;
    hidePagination();
    return;
  }

  // Calculate pagination
  const totalResults = resultsToShow.length;
  const totalPages = Math.ceil(totalResults / CONFIG.RESULTS_PER_PAGE);
  const currentPage = Math.min(app.pagination.currentPage, totalPages);
  const startIndex = (currentPage - 1) * CONFIG.RESULTS_PER_PAGE;
  const endIndex = Math.min(startIndex + CONFIG.RESULTS_PER_PAGE, totalResults);

  // Get results for current page
  const pageResults = resultsToShow.slice(startIndex, endIndex);

  // Update pagination state
  app.pagination.currentPage = currentPage;
  app.pagination.totalPages = totalPages;

  pageResults.forEach((result) => {
    // Find the original index in app.results for proper event handling
    const originalIndex = app.results.indexOf(result);
    const item = document.createElement('div');
    item.className = 'result-item';

    const replaceTerm = document.getElementById('replace-term')?.value || '';
    const searchTerm = document.getElementById('search-term')?.value || '';

    const matchesHtml = result.matches.map((match, matchIndex) => {
      // Match selection is already initialized during search

      // Handle element-only searches differently
      if (result.foundElements && !searchTerm) {
        return `
          <div class="match-item">
            <input type="checkbox" class="match-checkbox" data-file-index="${originalIndex}" data-match-index="${matchIndex}" ${match.selected ? 'checked' : ''}>
            <div class="result-preview element-preview">
              <strong>${escapeHtml(match.match)}</strong>
              <br><small style="color: #666;">Content: ${escapeHtml(match.context)}</small>
              ${match.elementHTML ? `<br><small style="color: #888; font-family: monospace;">${escapeHtml(match.elementHTML)}</small>` : ''}
            </div>
          </div>
        `;
      }

      // Regular text search highlighting
      let highlightedContext = escapeHtml(match.context);
      if (searchTerm) {
        // Much simpler approach: find the match position relative to the context start
        const matchText = match.match;
        const originalContext = match.context;

        // Find where this specific match should be in the context
        // Context is created around match.index, so we need to find the relative position
        const contextStart = Math.max(0, match.index - 75); // Same as getMatchContext
        const relativeMatchStart = match.index - contextStart;

        // Only highlight if the match is within the context bounds
        if (relativeMatchStart >= 0 && relativeMatchStart < originalContext.length) {
          const beforeMatch = escapeHtml(originalContext.substring(0, relativeMatchStart));
          const highlightedMatch = escapeHtml(matchText);
          const afterMatch = escapeHtml(originalContext.substring(relativeMatchStart + matchText.length));

          highlightedContext = `${beforeMatch}<span class="highlight-old">${highlightedMatch}</span>${afterMatch}`;
        }
      }

      return `
        <div class="match-item">
          <input type="checkbox" class="match-checkbox" data-file-index="${originalIndex}" data-match-index="${matchIndex}" ${match.selected ? 'checked' : ''}>
          <div class="result-preview">
            Line ${match.line}: ...${highlightedContext}...
            ${replaceTerm ? `<br><small style="color: #007aff;">Replace with: <span class="highlight-new">${escapeHtml(replaceTerm)}</span></small>` : ''}
          </div>
        </div>
      `;
    }).join('');

    const matchCount = result.matches.length;
    const isExpanded = result.expanded === true; // Default to collapsed

    const editorHref = result.isJsonFile
      ? `https://da.live/sheet#${result.file.path.replace(/\.[^/.]+$/, '')}`
      : `https://da.live/edit#${result.file.path.replace('.html', '')}`;

    item.innerHTML = `
      <input type="checkbox" class="result-checkbox" data-index="${originalIndex}" ${result.selected ? 'checked' : ''}>
      <div class="result-content">
        <div class="result-header" data-result-index="${originalIndex}">
          <a target="_blank" rel="noopener" class="result-path"></a>
          <div class="result-meta">
            <span class="match-count">${matchCount} match${matchCount !== 1 ? 'es' : ''}</span>
            <div class="result-toggle">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M7.41 8.84L12 13.42l4.59-4.58L18 10.25l-6 6-6-6z"/>
              </svg>
            </div>
          </div>
        </div>
        <div class="result-matches ${isExpanded ? 'expanded' : 'collapsed'}">
          ${matchesHtml}
        </div>
      </div>
    `;
    const resultLink = item.querySelector('.result-path');
    resultLink.href = editorHref;
    resultLink.textContent = result.file.path;

    // Set initial state
    if (isExpanded) {
      item.classList.add('expanded');
    }

    // Initialize selectedFiles Set based on initial selection state
    if (result.selected) {
      app.selectedFiles.add(originalIndex);
    }

    const checkbox = item.querySelector('.result-checkbox');
    checkbox.addEventListener('change', (e) => {
      const idx = parseInt(e.target.dataset.index, 10);
      app.results[idx].selected = e.target.checked;

      // Also update all individual match checkboxes in this file
      const matchCheckboxes = item.querySelectorAll('.match-checkbox');
      matchCheckboxes.forEach((matchCheckbox) => {
        matchCheckbox.checked = e.target.checked;
        const matchIndex = parseInt(matchCheckbox.dataset.matchIndex, 10);
        app.results[idx].matches[matchIndex].selected = e.target.checked;
      });

      // Clear indeterminate state
      e.target.indeterminate = false;

      if (e.target.checked) {
        app.selectedFiles.add(idx);
      } else {
        app.selectedFiles.delete(idx);
      }

      updateActionButtons();
    });

    // Add event listeners for individual match checkboxes
    const matchCheckboxes = item.querySelectorAll('.match-checkbox');
    matchCheckboxes.forEach((matchCheckbox) => {
      matchCheckbox.addEventListener('change', (e) => {
        const fileIndex = parseInt(e.target.dataset.fileIndex, 10);
        const matchIndex = parseInt(e.target.dataset.matchIndex, 10);

        // Update the match selection state
        app.results[fileIndex].matches[matchIndex].selected = e.target.checked;

        // Check if all matches in this file are selected/unselected
        const allMatches = app.results[fileIndex].matches;
        const selectedMatches = allMatches.filter((match) => match.selected);

        // Update file-level checkbox based on match selection
        const fileCheckbox = item.querySelector('.result-checkbox');
        if (selectedMatches.length === 0) {
          // No matches selected - uncheck file checkbox
          fileCheckbox.checked = false;
          app.results[fileIndex].selected = false;
          app.selectedFiles.delete(fileIndex);
        } else if (selectedMatches.length === allMatches.length) {
          // All matches selected - check file checkbox
          fileCheckbox.checked = true;
          app.results[fileIndex].selected = true;
          app.selectedFiles.add(fileIndex);
        } else {
          // Some matches selected - check file checkbox but mark as partial
          fileCheckbox.checked = true;
          app.results[fileIndex].selected = true;
          app.selectedFiles.add(fileIndex);
          fileCheckbox.indeterminate = true;
        }

        updateActionButtons();
      });
    });

    // Add accordion toggle functionality
    const resultContent = item.querySelector('.result-content');
    resultContent.addEventListener('click', (e) => {
      // Don't trigger if clicking on checkbox or link
      if (e.target.closest('.result-checkbox') || e.target.closest('.match-checkbox') || e.target.closest('a')) return;

      const resultHeader = item.querySelector('.result-header');
      const idx = parseInt(resultHeader.dataset.resultIndex, 10);
      const matchesContainer = item.querySelector('.result-matches');
      const isCurrentlyExpanded = item.classList.contains('expanded');

      // Toggle state
      if (isCurrentlyExpanded) {
        item.classList.remove('expanded');
        matchesContainer.classList.remove('expanded');
        matchesContainer.classList.add('collapsed');
        app.results[idx].expanded = false;
      } else {
        item.classList.add('expanded');
        matchesContainer.classList.remove('collapsed');
        matchesContainer.classList.add('expanded');
        app.results[idx].expanded = true;
      }
    });

    list.appendChild(item);
  });

  // Update pagination controls
  updatePagination(totalResults, startIndex + 1, endIndex);
}

function filterResults() {
  const filterInput = document.getElementById('filter-results');
  if (!filterInput) return;

  // Reset to first page when filtering
  app.pagination.currentPage = 1;

  const filterText = filterInput.value.toLowerCase().trim();

  if (!filterText) {
    // Show all results if filter is empty
    displayResults();
    return;
  }

  // Filter results based on file path or match content
  const filteredResults = app.results.filter((result) => {
    // Check if file path matches
    if (result.file.path.toLowerCase().includes(filterText)) {
      return true;
    }

    // Check if any match content includes the filter text
    return result.matches.some((match) => match.context.toLowerCase().includes(filterText)
             || match.match.toLowerCase().includes(filterText));
  });

  // Display filtered results
  displayResults(filteredResults);
}

function updatePagination(totalResults, startIndex, endIndex) {
  const container = document.getElementById('pagination-container');
  const infoText = document.getElementById('pagination-info-text');
  const pageNumbers = document.getElementById('page-numbers');
  const prevBtn = document.getElementById('prev-page');
  const nextBtn = document.getElementById('next-page');

  if (!container || !infoText || !pageNumbers || !prevBtn || !nextBtn) return;

  // Show pagination if more than one page
  if (app.pagination.totalPages > 1) {
    container.style.display = 'flex';

    // Update info text
    infoText.textContent = `Showing ${startIndex}-${endIndex} of ${totalResults} results`;

    // Update prev/next buttons
    prevBtn.disabled = app.pagination.currentPage === 1;
    nextBtn.disabled = app.pagination.currentPage === app.pagination.totalPages;

    // Generate page numbers
    generatePageNumbers();
  } else {
    container.style.display = 'none';
  }
}

function hidePagination() {
  const container = document.getElementById('pagination-container');
  if (container) container.style.display = 'none';
}

function generatePageNumbers() {
  const pageNumbers = document.getElementById('page-numbers');
  if (!pageNumbers) return;

  pageNumbers.innerHTML = '';

  const { currentPage, totalPages } = app.pagination;
  const maxButtons = CONFIG.MAX_PAGINATION_BUTTONS;

  // Calculate start and end pages to display
  let startPage = Math.max(1, currentPage - Math.floor(maxButtons / 2));
  const endPage = Math.min(totalPages, startPage + maxButtons - 1);

  // Adjust start if we're near the end
  if (endPage === totalPages) {
    startPage = Math.max(1, endPage - maxButtons + 1);
  }

  // Add first page and ellipsis if needed
  if (startPage > 1) {
    addPageButton(1);
    if (startPage > 2) {
      addEllipsis();
    }
  }

  // Add page buttons
  for (let i = startPage; i <= endPage; i++) {
    addPageButton(i, i === currentPage);
  }

  // Add ellipsis and last page if needed
  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      addEllipsis();
    }
    addPageButton(totalPages);
  }
}

function addPageButton(pageNum, isActive = false) {
  const pageNumbers = document.getElementById('page-numbers');
  const button = document.createElement('button');
  button.className = `page-btn ${isActive ? 'active' : ''}`;
  button.textContent = pageNum;
  button.addEventListener('click', () => goToPage(pageNum));
  pageNumbers.appendChild(button);
}

function addEllipsis() {
  const pageNumbers = document.getElementById('page-numbers');
  const ellipsis = document.createElement('span');
  ellipsis.className = 'page-ellipsis';
  ellipsis.textContent = '...';
  pageNumbers.appendChild(ellipsis);
}

function goToPage(pageNum) {
  app.pagination.currentPage = pageNum;
  displayResults(app.pagination.filteredResults);
}

function resetPagination() {
  app.pagination.currentPage = 1;
  app.pagination.totalPages = 1;
  app.pagination.filteredResults = null;
}

// Function to replace only selected matches in content, those it does not find stay in notFound
function replaceSelectedMatches(content, matches, searchTerm, replaceTerm, notFound = new Set()) {
  // Get only selected matches, sorted by index in reverse order
  // (to avoid index shifting when replacing from beginning)
  const selectedMatches = matches
    .filter((match) => match.selected)
    .sort((a, b) => b.index - a.index);

  if (selectedMatches.length === 0) {
    return content; // No matches selected, return original content
  }

  const searchType = document.getElementById('search-type')?.value || 'contains';
  const caseSensitive = document.getElementById('case-sensitive')?.checked || false;

  // Matches in a target have their place in the page, which is only right for the same search
  if (selectedMatches[0].place) {
    if (String(createSearchRegex(searchTerm, searchType, caseSensitive)) !== selectedMatches[0].place.regex) {
      selectedMatches.forEach((match) => notFound.add(match));
      return content;
    }
    return selectedMatches.reduce((updated, { place: { start, end, groups } }) => (
      updated.slice(0, start)
      + (searchType === 'regex' ? fillGroups(groups, replaceTerm) : replaceTerm)
      + updated.slice(end)
    ), content);
  }

  // Build unique identifiers for each selected match using text + line + sequence
  const selectedMatchIdentifiers = new Set();
  selectedMatches.forEach((match) => {
    const identifier = `${match.match}|${match.line}|${match.sequenceOnLine || 1}`;
    selectedMatchIdentifiers.add(identifier);
    notFound.add(identifier);
  });

  // Create the replacement regex
  const regex = createSearchRegex(searchTerm, searchType, caseSensitive);

  // We need to track which specific occurrences to replace based on their position and sequence
  // So we'll recreate the search exactly as it was done originally
  const formattedContent = formatHTML(content);

  const lineMatchCounts = {};

  // Use replace function with a callback to selectively replace only chosen matches
  const updatedFormattedContent = formattedContent.replace(regex, (matchText, ...args) => {
    // Get the offset (last argument in replace callback)
    const offset = args[args.length - 2];
    const lineNum = formattedContent.substring(0, offset).split('\n').length;

    // Track the sequence of this match on its line
    if (!lineMatchCounts[lineNum]) {
      lineMatchCounts[lineNum] = 0;
    }
    lineMatchCounts[lineNum]++;

    const identifier = `${matchText}|${lineNum}|${lineMatchCounts[lineNum]}`;

    // Only replace if this match was selected
    if (selectedMatchIdentifiers.has(identifier)) {
      let finalReplaceTerm = replaceTerm;
      notFound.delete(identifier);

      if (searchType === 'regex' && replaceTerm.includes('$')) {
        // Handle regex capture groups
        const flags = caseSensitive ? '' : 'i';
        const regexForReplacement = new RegExp(searchTerm, flags);
        finalReplaceTerm = matchText.replace(regexForReplacement, replaceTerm);
      }

      return finalReplaceTerm;
    }
    // Don't replace this match, return original
    return matchText;
  });

  // Match identities use formatted lines, so preserve that representation when writing replacements.
  return updatedFormattedContent;
}

// Function to replace only selected matches of an HTML Mode search. All of them stay in notFound
// if the search does not find the same matches as the scan.
function replaceSelectedHTML(content, matches, regex, replaceTerm, notFound) {
  const found = Array.from(content.matchAll(regex));
  if (found.length !== matches.length || matches.some(({ match, index }, i) => (
    match !== undefined && (match !== found[i][0] || index !== found[i].index)))) {
    matches.filter((match) => match.selected).forEach((match) => notFound.add(match));
    return content;
  }
  // Every second part is a replacement with its regex groups filled in
  return content.replace(regex, `\uFDD0${replaceTerm}\uFDD0`).split('\uFDD0')
    .map((part, i) => (i % 2 && !matches[(i - 1) / 2].selected ? found[(i - 1) / 2][0] : part))
    .join('');
}

// Reads the page again. It has `changed` if it is gone or has none of the `known` contents.
async function checkPage(path, ...known) {
  const page = await fetchContent(path, false);
  if (page.success && known.includes(page.content)) return page;
  return { success: false, changed: page.success || page.error === 'HTTP 404' };
}

// Unselects the files with their matches, so that Replace, Revert and Publish leave them alone
function unselectFiles(files) {
  files.forEach((result) => {
    result.selected = false;
    result.matches.forEach((match) => { match.selected = false; });
    app.selectedFiles.delete(app.results.indexOf(result));
  });
}

// Unselects the changed files and returns the text that names them
function skipChangedFiles(selected, results) {
  const changedFiles = selected.filter((result, index) => results[index].changed);
  unselectFiles(changedFiles);
  return changedFiles.length
    ? ` Skipped ${changedFiles.length} files that changed since the scan. Scan again to include them: ${changedFiles.map((result) => result.file.path.split('/').slice(3).join('/')).join(', ')}.` : '';
}

async function executeReplace() {
  const findJsonFiles = document.getElementById('find-json-files')?.checked || false;
  if (findJsonFiles) {
    showMessage('Replace is disabled in JSON search-only mode.', 'warning');
    return;
  }
  const selected = app.results.filter((r) => r.selected && r.matches.some((match) => match.selected));

  if (selected.length === 0) {
    showMessage('No matches selected for replacement', 'error');
    return;
  }

  // Clear cache after replacements to ensure fresh content on next scan
  app.fileCache.clear();

  const searchTerm = document.getElementById('search-term')?.value?.trim();
  const replaceEmptyChecked = document.getElementById('replace-empty')?.checked || false;
  let replaceTerm = document.getElementById('replace-term')?.value?.trim() || '';

  // If replace with empty is checked, use non-breaking space to maintain HTML structure
  if (replaceEmptyChecked) {
    replaceTerm = '&nbsp;';
  }

  if (!searchTerm) {
    showMessage('Search term is required', 'error');
    return;
  }

  // For non-empty replacement, require replace term unless empty checkbox is checked
  if (!replaceEmptyChecked && !replaceTerm) {
    showMessage('Replace term is required (or check "Replace with empty" to remove text)', 'error');
    return;
  }

  // Count total selected matches across all files
  const totalSelectedMatches = selected.reduce((total, result) => total + result.matches.filter((match) => match.selected).length, 0);

  const replaceText = replaceEmptyChecked ? '(remove text)' : `"${replaceTerm}"`;
  // eslint-disable-next-line no-alert
  if (!confirm(`Replace ${totalSelectedMatches} selected matches with ${replaceText} in ${selected.length} files?\n\nSAFETY: Backup versions will be created first. Files will only be modified if backup creation succeeds.`)) {
    return;
  }

  try {
    let successCount = 0;
    let versionCount = 0;

    const replacePromises = selected.map(async (result, index) => {
      const fileName = result.file.path.split('/').pop();

      // Step 1: Create version before making changes (REQUIRED)
      updateProgress((index / selected.length) * 50, `Creating backup version for ${fileName}...`);

      // Check the page before the backup, which would create a deleted page again
      const page = await checkPage(result.file.path, result.originalContent);
      if (!page.success) return page;

      const versionResult = await createVersion(result.file.path);

      if (!versionResult.success) {
        // Version creation failed - skip replacement for safety
        updateProgress(((index + 1) / selected.length) * 100, `Skipped ${fileName} - version creation failed`);
        return { success: false, versionCreated: false, skipped: true };
      }

      versionCount++;

      // Step 2: Perform the replacement (only if version was created successfully)
      updateProgress(((index + 0.5) / selected.length) * 100, `Updating ${fileName}...`);

      // Check if HTML mode is enabled
      const htmlMode = document.getElementById('html-mode')?.checked || false;

      const notFound = new Set();
      let updatedContent;
      if (htmlMode) {
        // For HTML mode, use the same logic as searchAndReplaceHTML
        const caseSensitive = document.getElementById('case-sensitive')?.checked || false;
        const searchType = document.getElementById('search-type')?.value || 'contains';
        const replacementRegex = createHTMLSearchRegex(searchTerm, searchType, caseSensitive);
        updatedContent = replaceSelectedHTML(result.originalContent, result.matches, replacementRegex, replaceEmptyChecked ? '' : replaceTerm, notFound);
      } else {
        // Use granular replacement function for selected matches only
        updatedContent = replaceSelectedMatches(result.originalContent, result.matches, searchTerm, replaceTerm, notFound);
      }
      const saved = await saveContent(result.file.path, updatedContent, page.etag);
      if (saved) await updateResult(result, updatedContent);
      return {
        success: saved && !notFound.size,
        changed: saved === null,
        notFound: saved && notFound.size,
        versionCreated: true,
        skipped: false,
      };
    });

    const results = await Promise.all(replacePromises);
    successCount = results.filter((r) => r.success).length;
    versionCount = results.filter((r) => r.versionCreated).length;
    const skippedCount = results.filter((r) => r.skipped).length;
    const failedCount = results.filter((r) => !r.success && !r.skipped && !r.notFound && !r.changed).length;
    const notFoundCounts = results.map((r) => r.notFound).filter(Boolean);
    const notFoundText = notFoundCounts.length
      ? ` Left ${notFoundCounts.length} files incomplete: ${notFoundCounts.reduce((sum, count) => sum + count)} selected matches were not found and not replaced.` : '';
    const changedText = skipChangedFiles(selected, results);

    // Clear entire cache after replace operations to ensure fresh content on next search
    app.fileCache.clear();
    displayResults(app.pagination?.filteredResults);

    updateProgress(100, 'Complete!');

    if (skippedCount > 0) {
      showMessage(`Updated ${successCount}/${selected.length} files. Skipped ${skippedCount} files due to version creation failures. Failed ${failedCount} files while saving changes.${notFoundText} Created ${versionCount} backup versions.${changedText}`, 'warning');
    } else if (failedCount > 0) {
      showMessage(`Updated ${successCount}/${selected.length} files. Failed ${failedCount} files while saving changes.${notFoundText} Created ${versionCount} backup versions.${changedText}`, 'warning');
    } else if (notFoundText || changedText) {
      showMessage(`Updated ${successCount}/${selected.length} files.${notFoundText} Created ${versionCount} backup versions.${changedText}`, 'warning');
    } else if (versionCount === selected.length) {
      showMessage(`Updated ${successCount}/${selected.length} files successfully! Created ${versionCount} backup versions.`, 'success');
    } else {
      showMessage(`Updated ${successCount}/${selected.length} files. Warning: Some backup versions could not be created.`, 'warning');
    }
  } catch (error) {
    showMessage(`Error: ${error.message}`, 'error');
    updateProgress(0, '');
  }
}

// Publishing copies the current preview to live, so preview the latest content first (same as DA)
async function previewAndPublish(path, org, site, token) {
  const options = { method: 'POST', headers: { Authorization: `Bearer ${token}` } };
  const previewResponse = await fetch(`${API.PREVIEW}/${org}/${site}/main${path}`, options);
  if (!previewResponse.ok) return previewResponse;
  return fetch(`${API.LIVE}/${org}/${site}/main${path}`, options);
}

// Bulk jobs run in the background, so wait for the preview job to finish before publishing
async function previewBeforeBulkPublish(paths, org, site, token) {
  const headers = { Authorization: `Bearer ${token}` };
  const response = await fetch(`${API.PREVIEW}/${org}/${site}/main/*`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ forceUpdate: true, paths }),
  });
  if (!response.ok) {
    throw new Error(`Bulk preview failed: ${response.status} ${response.statusText}`);
  }

  const { job, links } = await response.json();
  if (!job) return; // Small batches can finish without a background job

  const timeoutMs = 5 * 60 * 1000;
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
    const statusResponse = await fetch(links.self, { headers });
    if (!statusResponse.ok) {
      throw new Error(`Could not check the preview job: HTTP ${statusResponse.status}`);
    }
    const {
      state, progress = {}, error, cancelled,
    } = await statusResponse.json();
    if (state === 'stopped') {
      if (progress.failed || error || cancelled) {
        throw new Error('Preview did not complete for all files, so nothing was published');
      }
      return;
    }
    updateProgress(30, `Previewing ${progress.processed || 0}/${paths.length} files...`);
  }
  throw new Error('Preview is taking too long, so nothing was published. Try again in a few minutes.');
}

async function handleSingleFileOperation(operationType, path, context, org, site, token) {
  let apiUrl;
  const method = operationType === 'unpublish' ? 'DELETE' : 'POST';

  // Use 'main' for publish/unpublish operations, current branch for preview
  const branch = (operationType === 'publish' || operationType === 'unpublish') ? 'main' : (context.ref || 'main');

  if (operationType === 'preview') {
    apiUrl = `${API.PREVIEW}/${org}/${site}/${branch}${path}`;
  } else if (operationType === 'publish' || operationType === 'unpublish') {
    apiUrl = `${API.LIVE}/${org}/${site}/${branch}${path}`;
  }

  updateProgress(50, `${operationType}ing single file: ${path}`);

  const response = operationType === 'publish'
    ? await previewAndPublish(path, org, site, token)
    : await fetch(apiUrl, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

  if (!response.ok) {
    throw new Error(`${operationType} failed: ${response.status} ${response.statusText}`);
  }

  updateProgress(100, `${operationType} completed!`);
  showMessage(`Successfully ${operationType}ed: ${path}`, 'success');
}

async function handleBulkUnpublish(paths, org, site, token) {
  updateProgress(30, 'Processing unpublish requests...');

  // Use 'main' for unpublish operations
  const branch = 'main';

  const unpublishPromises = paths.map(async (path, index) => {
    const url = `${API.LIVE}/${org}/${site}/${branch}${path}`;
    try {
      const response = await fetch(url, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const progress = 30 + ((60 * (index + 1)) / paths.length);
      updateProgress(progress, `Unpublished ${index + 1}/${paths.length}: ${path}`);

      return { path, success: response.ok, status: response.status };
    } catch (error) {
      return { path, success: false, error: error.message };
    }
  });

  const results = await Promise.all(unpublishPromises);
  const successful = results.filter((r) => r.success).length;

  updateProgress(100, 'Unpublish completed!');
  showMessage(`Unpublished ${successful}/${paths.length} files`, successful === paths.length ? 'success' : 'warning');
}

async function handleBulkOperation(operationType, paths, context, org, site, token) {
  const method = 'POST';
  let apiUrl;

  // Use 'main' for publish operations, current branch for preview
  const branch = operationType === 'publish' ? 'main' : (context.ref || 'main');

  if (operationType === 'preview') {
    apiUrl = `${API.PREVIEW}/${org}/${site}/${branch}/*`;
  } else if (operationType === 'publish') {
    apiUrl = `${API.LIVE}/${org}/${site}/${branch}/*`;
  } else if (operationType === 'unpublish') {
    return handleBulkUnpublish(paths, org, site, token);
  }

  if (operationType === 'publish') {
    updateProgress(30, 'Previewing files before publishing...');
    await previewBeforeBulkPublish(paths, org, site, token);
  }

  updateProgress(30, `Sending bulk ${operationType} request...`);

  const payload = {
    forceUpdate: true,
    paths,
    delete: false,
  };

  const response = await fetch(apiUrl, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Bulk ${operationType} failed: ${response.status} ${response.statusText} - ${errorText}`);
  }

  const result = await response.json();

  updateProgress(90, 'Processing...');

  if (result.job) {
    const jobId = result?.job?.name;
    updateProgress(100, `Bulk ${operationType} job started: ${jobId}`);
    showMessage(`Bulk ${operationType} job initiated for ${paths.length} files. Job ID: ${jobId}`, 'success');
  } else {
    updateProgress(100, `Bulk ${operationType} completed!`);
    showMessage(`Bulk ${operationType} completed for ${paths.length} files`, 'success');
  }
}

async function bulkOperation() {
  const operationType = document.getElementById('bulk-operation-type')?.value || 'preview';
  const selected = app.results.filter((result) => result.selected);

  if (selected.length === 0) {
    showMessage('Please select files to process', 'error');
    return;
  }

  // Handle Copy URLs operation separately (no API calls needed)
  if (operationType === 'copy-urls') {
    await copySelectedUrlsFromBulk(selected);
    return;
  }

  // Validate org/site configuration
  if (!validateOrgSite()) {
    return;
  }

  // eslint-disable-next-line no-alert
  const confirmed = confirm(`Are you sure you want to ${operationType} ${selected.length} files?`);
  if (!confirmed) return;

  const { context, token } = app;
  const { org, site } = parseOrgSite();

  try {
    updateProgress(10, 'Starting operation...');

    // Prepare paths for API calls
    const paths = selected.map((result) => {
      // Convert from full path to relative path expected by Admin API
      let { path } = result.file;
      // Remove org/site prefix if present
      const prefix = `/${org}/${site}`;
      if (path.startsWith(`${prefix}/`)) {
        path = path.substring(prefix.length);
      }
      // Remove .html extension for API
      if (path.endsWith('.html')) {
        path = path.substring(0, path.length - 5);
      }
      return path;
    });

    updateProgress(20, `Preparing ${operationType} operation...`);

    // Decide between single file API vs bulk API based on count
    if (selected.length === 1) {
      // Use single file API for one file
      await handleSingleFileOperation(operationType, paths[0], context, org, site, token);
    } else {
      // Use bulk API for multiple files
      await handleBulkOperation(operationType, paths, context, org, site, token);
    }

    // Hide progress after delay
    setTimeout(() => {
      updateProgress(0, '');
    }, 3000);
  } catch (error) {
    showMessage(`${operationType} failed: ${error.message}`, 'error');
    updateProgress(0, '');
  }
}

async function copySelectedUrlsFromBulk(selected) {
  try {
    // Get the organization and site from org-site-path configuration
    // This will construct URL like: https://main--site--org.aem.page
    let baseUrl = null;

    // Get org/site from configuration
    const orgSite = parseOrgSite();
    if (orgSite && orgSite.org && orgSite.site) {
      const { org, site } = orgSite;
      baseUrl = `https://main--${site}--${org}.aem.page`;
    } else if (app.orgSiteCache) {
      const { org, site } = app.orgSiteCache;
      baseUrl = `https://main--${site}--${org}.aem.page`;
    }

    // If no org/site configuration found, show error
    if (!baseUrl) {
      showMessage('Please configure the Org/Site Path to copy URLs', 'error');
      return;
    }

    // Collect URLs from selected files
    const urls = selected.map((result) => {
      let { path } = result.file;

      // Remove org/site prefix if present (using the same org/site from baseUrl)
      if (orgSite && orgSite.org && orgSite.site) {
        const { org, site } = orgSite;
        const prefixToRemove = `/${org}/${site}`;
        if (path.startsWith(prefixToRemove)) {
          path = path.substring(prefixToRemove.length);
        }
      }

      // Ensure path starts with /
      if (!path.startsWith('/')) {
        path = `/${path}`;
      }

      // Remove .html extension if present
      if (path.endsWith('.html')) {
        path = path.slice(0, -5);
      }

      return `${baseUrl}${path}`;
    });

    // Join URLs with newlines
    const urlList = urls.join('\n');

    // Copy to clipboard
    await navigator.clipboard.writeText(urlList);

    showMessage(`Copied ${urls.length} URL${urls.length === 1 ? '' : 's'} to clipboard`, 'success');
  } catch (error) {
    console.error('Error copying URLs:', error);
    showMessage('Failed to copy URLs to clipboard', 'error');
  }
}

async function exportResults() {
  const selected = app.results.filter((r) => r.selected);

  if (selected.length === 0) {
    showMessage('No files selected', 'error');
    return;
  }

  showMessage(`Downloading ${selected.length} files...`, 'info');
  updateProgress(10, 'Preparing downloads...');

  try {
    // Download individual HTML files with proper formatting
    for (let i = 0; i < selected.length; i++) {
      const result = selected[i];
      const fileName = result.file.path.split('/').pop(); // Get filename from path
      const rawContent = result.updatedContent || result.originalContent;

      // Format the HTML for better readability
      const formattedContent = formatHTML(rawContent);

      const blob = new Blob([formattedContent], { type: 'text/html' });
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      // Update progress
      const progress = 20 + ((70 * (i + 1)) / selected.length);
      updateProgress(progress, `Downloaded ${i + 1}/${selected.length}: ${fileName}`);

      // Small delay between downloads to avoid browser blocking
      await new Promise((resolve) => {
        setTimeout(resolve, 200);
      });
    }

    updateProgress(100, 'Export completed!');
    showMessage(`Downloaded ${selected.length} files!`, 'success');

    // Hide progress after a delay
    setTimeout(() => {
      updateProgress(0, '');
    }, 2000);
  } catch (error) {
    showMessage(`Export failed: ${error.message}`, 'error');
  }
}

function showSearchPathsLoader() {
  const loader = document.getElementById('search-paths-loader');
  const message = document.getElementById('search-paths-message');
  const pathInput = document.getElementById('search-path-input');

  if (loader) loader.style.display = 'flex';
  if (message) message.style.display = 'none';
  // Don't disable input during loading - user can still enter custom paths
  if (pathInput) pathInput.disabled = false;
}

function hideSearchPathsLoader() {
  const loader = document.getElementById('search-paths-loader');
  const pathInput = document.getElementById('search-path-input');

  if (loader) loader.style.display = 'none';
  if (pathInput) pathInput.disabled = false;
}

function showSearchPathsMessage() {
  const loader = document.getElementById('search-paths-loader');
  const message = document.getElementById('search-paths-message');
  const pathInput = document.getElementById('search-path-input');

  if (loader) loader.style.display = 'none';
  if (message) message.style.display = 'flex';
  if (pathInput) pathInput.disabled = true;
}

function hideSearchPathsMessage() {
  const message = document.getElementById('search-paths-message');
  const pathInput = document.getElementById('search-path-input');

  if (message) message.style.display = 'none';
  if (pathInput) pathInput.disabled = false;
}

function triggerPathSuggestions() {
  const pathInput = document.getElementById('search-path-input');
  if (!pathInput) return;

  // Focus the input and trigger a synthetic input event to show suggestions
  pathInput.focus();

  // Create and dispatch an input event to trigger suggestions
  const inputEvent = new Event('input', { bubbles: true });
  pathInput.dispatchEvent(inputEvent);
}

async function loadFolderTree() {
  let timeoutId;
  const orgSite = parseOrgSite();
  try {
    const { token } = app;
    if (!token) {
      showSearchPathsMessage();
      return;
    }

    // Use user's org/site configuration instead of DA context
    if (!orgSite) {
      showSearchPathsMessage();
      return;
    }

    // Show loader while loading
    showSearchPathsLoader();

    const folders = new Set();
    const { org, site } = orgSite;
    const path = `/${org}/${site}`;

    const { results } = crawl({
      path,
      callback: (file) => {
        // Extract folder path from file path
        const filePath = file.path.replace(`/${org}/${site}`, '');
        const folderPath = filePath.substring(0, filePath.lastIndexOf('/'));
        if (folderPath && folderPath !== '/') {
          folders.add(folderPath);

          // Also add parent paths
          const parts = folderPath.split('/').filter(Boolean);
          for (let i = 1; i < parts.length; i++) {
            const parentPath = `/${parts.slice(0, i).join('/')}`;
            folders.add(parentPath);
          }
        }
      },
      throttle: 10,
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });

    // Add timeout protection
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('Folder tree load timeout')), 30000);
    });

    await Promise.race([results, timeoutPromise]);
    if (orgSite !== app.orgSiteCache) return;

    app.availablePaths = Array.from(folders)
      .sort();

    // Hide loader and show autocomplete
    hideSearchPathsLoader();
    setupPathAutocomplete();

    // Automatically show suggestions after loading completes
    if (!app.loadingSite) triggerPathSuggestions();
  } catch (error) {
    if (orgSite !== app.orgSiteCache) return;
    console.error('Folder autocomplete failed:', error);
    hideSearchPathsLoader();
    showMessage('Could not load folder structure for autocomplete', 'error');
    app.availablePaths = [];
    app.folderTreeLoaded = false;
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildFolderTree(paths, query = '') {
  // Create a tree structure from flat paths
  const tree = {};

  // If no query, show all paths
  if (!query.trim()) {
    const filteredPaths = paths;

    // Build the tree structure
    filteredPaths.forEach((path) => {
      const parts = path.split('/').filter(Boolean);
      let current = tree;

      parts.forEach((part, index) => {
        if (!current[part]) {
          const nodePath = `/${parts.slice(0, index + 1).join('/')}`;
          current[part] = {
            name: part,
            path: nodePath,
            level: index,
            children: {},
            hasChildren: false,
            expanded: false,
            id: `folder_${parts.slice(0, index + 1).join('_')}`,
          };
        }
        current = current[part].children;
      });
    });
  } else {
    // Advanced search: find paths that contain matching folder names
    let queryLower = query.toLowerCase();

    // Handle leading slash - remove it for matching purposes
    if (queryLower.startsWith('/')) {
      queryLower = queryLower.slice(1);
    }

    // Check if query ends with slash (indicating user wants to expand + exact matching)
    const shouldExpandMatches = queryLower.endsWith('/');
    const useExactMatching = queryLower.endsWith('/');

    // Handle trailing slash - remove it for matching
    if (queryLower.endsWith('/')) {
      queryLower = queryLower.slice(0, -1);
    }

    const relevantPaths = new Set();
    const pathsToExpand = new Set();
    const foldersToExpand = new Set(); // Track folders that should be expanded due to trailing slash

    // Find all paths that have any folder matching the search query
    paths.forEach((path) => {
      const parts = path.split('/').filter(Boolean);

      // Determine if this path matches based on exact vs partial matching rules
      let pathMatches = false;

      if (queryLower.includes('/')) {
        // Multi-segment query like "drafts/piyush"
        const queryParts = queryLower.split('/').filter(Boolean);

        if (useExactMatching) {
          // For trailing slash, check exact sequence matching
          const pathParts = parts.map((p) => p.toLowerCase());
          for (let i = 0; i <= pathParts.length - queryParts.length; i++) {
            let exactMatch = true;
            for (let j = 0; j < queryParts.length; j++) {
              if (pathParts[i + j] !== queryParts[j]) {
                exactMatch = false;
                break;
              }
            }
            if (exactMatch) {
              pathMatches = true;

              // Mark for expansion
              const lastMatchedIndex = i + queryParts.length - 1;
              const lastMatchedPath = `/${parts.slice(0, lastMatchedIndex + 1).join('/')}`;
              foldersToExpand.add(lastMatchedPath);

              // Mark parent paths for expansion
              for (let k = 0; k < lastMatchedIndex; k++) {
                const parentPath = `/${parts.slice(0, k + 1).join('/')}`;
                pathsToExpand.add(parentPath);
              }
              break;
            }
          }
        } else {
          // For non-trailing slash, use partial matching - check if query sequence matches at folder boundaries
          const pathParts = parts.map((p) => p.toLowerCase());
          for (let i = 0; i <= pathParts.length - queryParts.length; i++) {
            let partialMatch = true;
            for (let j = 0; j < queryParts.length; j++) {
              if (!pathParts[i + j].startsWith(queryParts[j])) {
                partialMatch = false;
                break;
              }
            }
            if (partialMatch) {
              pathMatches = true;

              // Mark parent paths for expansion (but don't expand the matched folders)
              for (let k = 0; k < i + queryParts.length - 1; k++) {
                if (k < parts.length) {
                  const parentPath = `/${parts.slice(0, k + 1).join('/')}`;
                  pathsToExpand.add(parentPath);
                }
              }
              break;
            }
          }
        }
      } else {
        // Single segment query like "drafts"
        parts.forEach((part, index) => {
          let matches = false;

          if (useExactMatching) {
            // Exact matching for trailing slash
            matches = part.toLowerCase() === queryLower;
          } else {
            // Partial matching for non-trailing slash - use startsWith for more precise matching
            matches = part.toLowerCase().startsWith(queryLower);
          }

          if (matches) {
            pathMatches = true;

            // Mark parent paths for expansion up to (but not including) the matching folder
            for (let i = 0; i < index; i++) {
              const parentPath = `/${parts.slice(0, i + 1).join('/')}`;
              pathsToExpand.add(parentPath);
            }

            // If trailing slash, mark the matching folder itself for expansion
            if (useExactMatching) {
              const matchingFolderPath = `/${parts.slice(0, index + 1).join('/')}`;
              foldersToExpand.add(matchingFolderPath);
            }
          }
        });
      }

      if (pathMatches) {
        relevantPaths.add(path);
      }
    });

    // If we're expanding folders (trailing slash), include their direct children
    if (shouldExpandMatches && foldersToExpand.size > 0) {
      foldersToExpand.forEach((folderToExpand) => {
        paths.forEach((path) => {
          // Check if this path is a child of the folder we want to expand
          if (path.toLowerCase().startsWith(`${folderToExpand.toLowerCase()}/`)) {
            relevantPaths.add(path);
          }
        });
      });
    }

    // Build the tree structure with only relevant paths
    relevantPaths.forEach((path) => {
      const parts = path.split('/').filter(Boolean);
      let current = tree;

      parts.forEach((part, index) => {
        if (!current[part]) {
          const nodePath = `/${parts.slice(0, index + 1).join('/')}`;

          // Determine if this specific folder should be highlighted
          let isMatch = false;

          if (queryLower.includes('/')) {
            // For path queries like "drafts/anu", find the matching sequence in the path
            const queryParts = queryLower.split('/').filter(Boolean);
            const fullPath = parts.join('/').toLowerCase();
            const queryString = queryParts.join('/');

            // Find where the query sequence starts in the full path
            const matchStartIndex = fullPath.indexOf(queryString);
            if (matchStartIndex !== -1) {
              // Calculate which parts of the path are before the match
              const beforeMatch = fullPath.substring(0, matchStartIndex);
              const beforeParts = beforeMatch ? beforeMatch.split('/').filter(Boolean) : [];
              const queryStartIndex = beforeParts.length;

              // Check if this current folder is part of the matched sequence
              queryParts.forEach((queryPart, queryPartIndex) => {
                const absoluteIndex = queryStartIndex + queryPartIndex;
                if (index === absoluteIndex && part.toLowerCase().startsWith(queryPart)) {
                  isMatch = true;
                }
              });
            }
          } else if (useExactMatching) {
            // Exact matching for trailing slash queries
            isMatch = part.toLowerCase() === queryLower;
          } else {
            // Partial matching for regular queries - use startsWith for consistency
            isMatch = part.toLowerCase().startsWith(queryLower);
          }

          current[part] = {
            name: part,
            path: nodePath,
            level: index,
            children: {},
            hasChildren: false,
            expanded: pathsToExpand.has(nodePath) || foldersToExpand.has(nodePath),
            id: `folder_${parts.slice(0, index + 1).join('_')}`,
            isMatch,
          };
        } else {
          // Update expansion state if this path should be expanded
          if (pathsToExpand.has(current[part].path) || foldersToExpand.has(current[part].path)) {
            current[part].expanded = true;
          }

          // Update match status
          let isMatch = false;

          if (queryLower.includes('/')) {
            const queryParts = queryLower.split('/').filter(Boolean);
            const fullPath = parts.join('/').toLowerCase();
            const queryString = queryParts.join('/');

            const matchStartIndex = fullPath.indexOf(queryString);
            if (matchStartIndex !== -1) {
              const beforeMatch = fullPath.substring(0, matchStartIndex);
              const beforeParts = beforeMatch ? beforeMatch.split('/').filter(Boolean) : [];
              const queryStartIndex = beforeParts.length;

              queryParts.forEach((queryPart, queryPartIndex) => {
                const absoluteIndex = queryStartIndex + queryPartIndex;
                if (index === absoluteIndex && part.toLowerCase().startsWith(queryPart)) {
                  isMatch = true;
                }
              });
            }
          } else if (useExactMatching) {
            // Exact matching for trailing slash queries
            isMatch = part.toLowerCase() === queryLower;
          } else {
            // Partial matching for regular queries - use startsWith for consistency
            isMatch = part.toLowerCase().startsWith(queryLower);
          }

          if (isMatch) {
            current[part].isMatch = true;
          }
        }
        current = current[part].children;
      });
    });
  }

  // Mark nodes that have children
  const markHasChildren = (node) => {
    Object.keys(node).forEach((key) => {
      const item = node[key];
      const childrenKeys = Object.keys(item.children);
      if (childrenKeys.length > 0) {
        item.hasChildren = true;
        markHasChildren(item.children);
      }
    });
  };
  markHasChildren(tree);

  return tree;
}

function renderTreeNodes(tree, parentElement, suggestionsList, pathInput) {
  Object.keys(tree).sort().forEach((key) => {
    const folder = tree[key];
    const item = document.createElement('div');
    item.className = 'suggestion-item';
    item.setAttribute('data-level', folder.level.toString());
    item.setAttribute('data-path', folder.path);
    item.setAttribute('data-id', folder.id);

    if (folder.hasChildren) {
      item.classList.add('has-children');
    } else {
      item.classList.add('leaf-node');
    }

    // Create expand indicator
    const expandIndicator = document.createElement('span');
    expandIndicator.className = 'expand-indicator';
    if (folder.hasChildren) {
      // Set initial state based on folder.expanded
      if (folder.expanded) {
        expandIndicator.classList.add('expanded');
        expandIndicator.innerHTML = '▼';
      } else {
        expandIndicator.innerHTML = '▶';
      }
      expandIndicator.addEventListener('mousedown', (e) => {
        e.preventDefault(); // Prevent input from losing focus
      });

      expandIndicator.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        isInteractingWithTree = true;
        toggleFolder(folder.id, suggestionsList);
        // Keep focus on the input
        pathInput.focus();
        // Reset the flag after a short delay
        setTimeout(() => {
          isInteractingWithTree = false;
        }, 100);
      });
    } else {
      expandIndicator.classList.add('no-children');
    }

    // Create folder icon using text symbol
    const icon = document.createElement('span');
    icon.className = 'folder-icon';
    icon.innerHTML = '📁';
    icon.setAttribute('aria-label', 'Folder');

    // Create folder name
    const nameSpan = document.createElement('span');
    nameSpan.className = 'folder-name';
    if (folder.isMatch) {
      nameSpan.classList.add('search-match');
    }
    nameSpan.textContent = folder.name;

    // Create folder path (for reference)
    const pathSpan = document.createElement('span');
    pathSpan.className = 'folder-path';
    pathSpan.textContent = folder.path;

    item.appendChild(expandIndicator);
    item.appendChild(icon);
    item.appendChild(nameSpan);
    item.appendChild(pathSpan);

    // Prevent item from causing input blur
    item.addEventListener('mousedown', (e) => {
      // Don't prevent default if clicking on expand indicator (it has its own handler)
      if (!e.target.classList.contains('expand-indicator')) {
        e.preventDefault(); // Prevent input from losing focus
      }
    });

    // Add click handler for path selection (not expand/collapse)
    item.addEventListener('click', (e) => {
      // Only trigger expand/collapse if clicking specifically on the expand indicator
      if (e.target.classList.contains('expand-indicator')) {
        // This is handled by the expand indicator's click event
        return;
      }

      // For any other click on the item, select the path
      e.preventDefault();
      e.stopPropagation();
      isSelectingFromAutocomplete = true;
      if (addSearchPath(folder.path)) {
        pathInput.value = '';
      }
      suggestionsList.style.display = 'none';
      pathInput.focus();
      setTimeout(() => {
        isSelectingFromAutocomplete = false;
      }, 100);
    });

    // Add mouse hover handler
    item.addEventListener('mouseenter', () => {
      // Remove previous selection
      suggestionsList.querySelectorAll('.suggestion-item').forEach((i) => {
        i.classList.remove('selected');
      });
      item.classList.add('selected');
    });

    parentElement.appendChild(item);

    // Recursively add children (initially collapsed unless folder is expanded)
    if (folder.hasChildren) {
      const childContainer = document.createElement('div');
      childContainer.className = folder.expanded ? 'child-container' : 'child-container collapsed';
      childContainer.setAttribute('data-parent-id', folder.id);
      renderTreeNodes(folder.children, childContainer, suggestionsList, pathInput);
      parentElement.appendChild(childContainer);
    }
  });
}

function toggleFolder(folderId, suggestionsList) {
  const expandIndicator = suggestionsList.querySelector(`[data-id="${folderId}"] .expand-indicator`);
  const childContainer = suggestionsList.querySelector(`[data-parent-id="${folderId}"]`);

  if (!expandIndicator || !childContainer) return;

  const isExpanded = expandIndicator.classList.contains('expanded');

  if (isExpanded) {
    // Collapse
    expandIndicator.classList.remove('expanded');
    expandIndicator.innerHTML = '▶';
    childContainer.classList.add('collapsed');
    // Hide all child items
    childContainer.querySelectorAll('.suggestion-item').forEach((item) => {
      item.classList.add('collapsed');
    });
  } else {
    // Expand
    expandIndicator.classList.add('expanded');
    expandIndicator.innerHTML = '▼';
    childContainer.classList.remove('collapsed');
    // Show immediate child items only
    const immediateChildren = Array.from(childContainer.children).filter((child) => child.classList.contains('suggestion-item') && child.getAttribute('data-level') === (parseInt(childContainer.querySelector('.suggestion-item')?.getAttribute('data-level') || '0', 10)).toString());
    immediateChildren.forEach((item) => {
      item.classList.remove('collapsed');
    });
  }
}

function setupPathAutocomplete() {
  const pathInput = document.getElementById('search-path-input');
  if (!pathInput) return; // Exit if input not found
  // Reloads replace availablePaths, but the input must retain only one set of event handlers.
  if (autocompleteInputs.has(pathInput)) return;
  autocompleteInputs.add(pathInput);

  // Create autocomplete container
  let autocompleteContainer = document.getElementById('autocomplete-container');
  if (!autocompleteContainer) {
    autocompleteContainer = document.createElement('div');
    autocompleteContainer.id = 'autocomplete-container';

    // Create suggestions list
    const suggestionsList = document.createElement('div');
    suggestionsList.id = 'suggestions-list';

    // Wrap input in autocomplete container
    pathInput.parentNode.insertBefore(autocompleteContainer, pathInput);
    autocompleteContainer.appendChild(pathInput);
    autocompleteContainer.appendChild(suggestionsList);
  }

  const suggestionsList = document.getElementById('suggestions-list');
  let selectedIndex = -1;

  // Update placeholder
  pathInput.placeholder = 'Type folder paths or search available folders (e.g., /drafts, /fragments)';

  function showSuggestions(query) {
    // Check if org/site is configured
    const orgSite = parseOrgSite();
    if (!orgSite) {
      suggestionsList.style.display = 'none';
      showSearchPathsMessage();
      return;
    }

    // Don't show suggestions if folder structure isn't loaded
    if (!app.availablePaths || app.availablePaths.length === 0) {
      suggestionsList.style.display = 'none';
      return;
    }

    // Hide any messages since we have data
    hideSearchPathsMessage();

    // Build nested folder structure
    const folderTree = buildFolderTree(app.availablePaths, query);
    if (Object.keys(folderTree).length === 0) {
      suggestionsList.style.display = 'none';
      return;
    }

    suggestionsList.innerHTML = '';
    selectedIndex = -1;

    // Render the tree structure (only top level initially visible)
    renderTreeNodes(folderTree, suggestionsList, suggestionsList, pathInput);

    suggestionsList.style.display = 'block';
  }

  function hideSuggestions() {
    setTimeout(() => {
      // Don't hide if we're interacting with the tree (expanding/collapsing)
      if (isInteractingWithTree) {
        return;
      }
      suggestionsList.style.display = 'none';
    }, 150);
  }

  // Input event handler - filter suggestions as user types
  pathInput.addEventListener('input', (e) => {
    showSuggestions(e.target.value);
  });

  // Focus handler - show suggestions based on current input
  pathInput.addEventListener('focus', () => {
    showSuggestions(pathInput.value);
  });

  // Blur handler
  pathInput.addEventListener('blur', hideSuggestions);

  // Keyboard navigation
  pathInput.addEventListener('keydown', (e) => {
    const items = suggestionsList.querySelectorAll('.suggestion-item:not(.collapsed)');

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, items.length - 1);
      updateSelection(items);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, -1);
      updateSelection(items);
    } else if (e.key === 'ArrowRight' && selectedIndex >= 0) {
      e.preventDefault();
      const selectedItem = items[selectedIndex];
      if (selectedItem && selectedItem.classList.contains('has-children')) {
        const folderId = selectedItem.getAttribute('data-id');
        const expandIndicator = selectedItem.querySelector('.expand-indicator');
        if (!expandIndicator.classList.contains('expanded')) {
          toggleFolder(folderId, suggestionsList);
        }
      }
    } else if (e.key === 'ArrowLeft' && selectedIndex >= 0) {
      e.preventDefault();
      const selectedItem = items[selectedIndex];
      if (selectedItem && selectedItem.classList.contains('has-children')) {
        const folderId = selectedItem.getAttribute('data-id');
        const expandIndicator = selectedItem.querySelector('.expand-indicator');
        if (expandIndicator.classList.contains('expanded')) {
          toggleFolder(folderId, suggestionsList);
        }
      }
    } else if (e.key === 'Enter' && selectedIndex >= 0) {
      e.preventDefault();
      isSelectingFromAutocomplete = true;
      const selectedItem = items[selectedIndex];
      if (selectedItem) {
        const folderPath = selectedItem.getAttribute('data-path');
        if (addSearchPath(folderPath)) {
          pathInput.value = '';
        }
        suggestionsList.style.display = 'none';
      }
      setTimeout(() => {
        isSelectingFromAutocomplete = false;
      }, 100);
    } else if (e.key === 'Escape') {
      suggestionsList.style.display = 'none';
      pathInput.blur();
    }
  });

  function updateSelection(items) {
    items.forEach((item, index) => {
      if (index === selectedIndex) {
        item.classList.add('selected');
      } else {
        item.classList.remove('selected');
      }
    });
  }
}

function updateBulkButtonText() {
  const select = document.getElementById('bulk-operation-type');
  const buttonText = document.getElementById('bulk-btn-text');
  const button = document.getElementById('bulk-publish-btn');

  if (select && buttonText) {
    const operation = select.value;
    if (button) {
      button.classList.toggle('btn-danger', operation === 'unpublish');
      button.classList.toggle('btn-secondary', operation !== 'unpublish');
    }

    const operationText = select.options[select.selectedIndex].textContent;

    // Count selected files
    const selectedCount = app.results.filter((result) => result.selected).length;

    if (selectedCount > 0) {
      buttonText.textContent = `${operationText} (${selectedCount})`;
    } else {
      buttonText.textContent = operationText;
    }
  }
}

function updateExportButtonText() {
  const buttonText = document.getElementById('export-btn-text');

  if (buttonText) {
    // Count selected files
    const selectedCount = app.results.filter((result) => result.selected).length;

    if (selectedCount > 0) {
      buttonText.textContent = `Export Files (${selectedCount})`;
    } else {
      buttonText.textContent = 'Export Files';
    }
  }
}

function setAccordionExpanded(contentId, expanded) {
  const content = document.getElementById(contentId);
  const card = content?.closest('.accordion-card');

  if (content && card) {
    card.classList.toggle('expanded', expanded);
    content.style.display = expanded ? 'block' : 'none';
    const header = card.querySelector('.accordion-header');
    if (header) header.setAttribute('aria-expanded', String(expanded));
    const accordionIcon = card.querySelector('.accordion-icon');
    if (accordionIcon) {
      accordionIcon.src = new URL(`./icons/chevron-${expanded ? 'up' : 'down'}.svg`, import.meta.url).href;
    }
  }
}

function toggleAccordion(contentId) {
  const content = document.getElementById(contentId);
  const card = content?.closest('.accordion-card');
  if (card) setAccordionExpanded(contentId, !card.classList.contains('expanded'));
}

function setupEventListeners() {
  const scanBtn = document.getElementById('scan-btn');
  const executeBtn = document.getElementById('execute-btn');
  const exportBtn = document.getElementById('export-btn');
  const revertBtn = document.getElementById('revert-btn');
  const bulkPublishBtn = document.getElementById('bulk-publish-btn');
  const toggleAll = document.getElementById('toggle-all');
  const clearSelection = document.getElementById('clear-selection');
  const expandAll = document.getElementById('expand-all');
  const collapseAll = document.getElementById('collapse-all');

  if (scanBtn) scanBtn.addEventListener('click', () => runSiteOperation(scanFiles));
  if (executeBtn) executeBtn.addEventListener('click', () => runSiteOperation(executeReplace));
  if (exportBtn) exportBtn.addEventListener('click', () => runSiteOperation(exportResults));
  if (revertBtn) revertBtn.addEventListener('click', () => runSiteOperation(bulkRevertLastReplacement));
  if (bulkPublishBtn) bulkPublishBtn.addEventListener('click', () => runSiteOperation(bulkOperation));

  const siteForm = document.getElementById('site-form');
  if (siteForm) siteForm.addEventListener('submit', loadSite);
  const orgSiteInput = document.getElementById('org-site-path');
  if (orgSiteInput) {
    orgSiteInput.addEventListener('input', () => {
      orgSiteInput.removeAttribute('aria-invalid');
      const status = document.getElementById('org-site-hint');
      status.classList.remove('is-error');
      const current = app.orgSiteCache;
      status.textContent = current
        ? `Loaded /${current.org}/${current.site}. Select Load to apply changes.`
        : 'Enter an organization and site, then select Load.';
    });
  }

  // Update button text when dropdown changes
  const bulkOperationSelect = document.getElementById('bulk-operation-type');
  if (bulkOperationSelect) {
    bulkOperationSelect.addEventListener('change', updateBulkButtonText);
    updateBulkButtonText(); // Set initial text
  }

  // Set initial export button text
  updateExportButtonText();

  // Multi-path input functionality with validation
  const pathInput = document.getElementById('search-path-input');
  if (pathInput) {
    pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        // Check if autocomplete suggestions are visible
        const suggestionsList = document.getElementById('suggestions-list');
        const isAutocompleteActive = suggestionsList && suggestionsList.style.display !== 'none';

        if (!isAutocompleteActive) {
          e.preventDefault();
          const path = pathInput.value.trim();
          if (addSearchPath(path)) {
            pathInput.value = '';
          }
        }
      }
    });

    pathInput.addEventListener('blur', () => {
      // Don't process blur if user is selecting from autocomplete
      if (isSelectingFromAutocomplete) {
        return;
      }
      const path = pathInput.value.trim();
      if (path && addSearchPath(path)) {
        pathInput.value = '';
      }
    });
  }

  // Include subfolders checkbox
  const includeSubfoldersCheckbox = document.getElementById('include-subfolders');
  if (includeSubfoldersCheckbox) {
    includeSubfoldersCheckbox.addEventListener('change', updatePathInfo);
  }

  // HTML mode functionality
  const htmlModeCheckbox = document.getElementById('html-mode');
  const htmlModeHelp = document.getElementById('html-mode-help');
  const searchTermTextarea = document.getElementById('search-term');
  const replaceTermTextarea = document.getElementById('replace-term');
  const replaceEmptyEl = document.getElementById('replace-empty');
  const searchTypeSelect = document.getElementById('search-type');
  const replaceTermHelp = document.getElementById('replace-term-help');
  const findJsonFilesCheckbox = document.getElementById('find-json-files');
  const findBlankPagesCheckbox = document.getElementById('find-blank-pages');

  const updateReplacementHint = () => {
    if (!replaceTermTextarea) return;

    const isJsonMode = findJsonFilesCheckbox?.checked || false;
    const isBlankPageMode = findBlankPagesCheckbox?.checked || false;
    const replaceEmpty = replaceEmptyEl?.checked || false;
    if (isJsonMode) {
      replaceTermTextarea.placeholder = 'Not available in JSON mode';
    } else if (isBlankPageMode) {
      replaceTermTextarea.placeholder = 'Not available for empty pages';
    } else if (replaceEmpty) {
      replaceTermTextarea.placeholder = 'Matched content will be removed';
    } else {
      replaceTermTextarea.placeholder = htmlModeCheckbox?.checked
        ? 'Enter replacement HTML'
        : 'Enter replacement text';
    }

    const showRegexHelp = searchTypeSelect?.value === 'regex'
      && !isJsonMode && !isBlankPageMode && !replaceEmpty;
    if (replaceTermHelp) {
      replaceTermHelp.hidden = !showRegexHelp;
      if (showRegexHelp) {
        replaceTermTextarea.setAttribute('aria-describedby', 'replace-term-help');
      } else {
        replaceTermTextarea.removeAttribute('aria-describedby');
      }
    }
  };
  if (searchTypeSelect) {
    searchTypeSelect.addEventListener('change', updateReplacementHint);
  }

  if (htmlModeCheckbox && htmlModeHelp) {
    htmlModeCheckbox.addEventListener('change', () => {
      if (htmlModeCheckbox.checked) {
        htmlModeHelp.style.display = 'block';
        if (searchTermTextarea) {
          searchTermTextarea.placeholder = 'Enter HTML to find (e.g., <div class="hero">...</div>)';
        }
      } else {
        htmlModeHelp.style.display = 'none';
        if (searchTermTextarea) {
          searchTermTextarea.placeholder = 'Enter search term or regex pattern';
        }
      }
      updateReplacementHint();
    });
  }

  // JSON search-only mode: disable replace and HTML-specific controls
  if (findJsonFilesCheckbox && searchTermTextarea) {
    const disableControls = ['html-mode', 'target-type', 'custom-selector', 'exclude-urls'];
    const originalSearchPlaceholder = searchTermTextarea.placeholder;
    const toggleJsonMode = (isJsonMode) => {
      searchTermTextarea.disabled = false;
      searchTermTextarea.placeholder = isJsonMode
        ? 'Enter text or regex to find in JSON'
        : originalSearchPlaceholder;
      disableControls.forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.disabled = isJsonMode;
          el.classList.toggle('blank-page-disabled', isJsonMode);
        }
      });
      if (replaceTermTextarea) {
        replaceTermTextarea.disabled = isJsonMode;
        replaceTermTextarea.classList.toggle('blank-page-disabled', isJsonMode);
      }
      if (replaceEmptyEl) {
        replaceEmptyEl.disabled = isJsonMode;
        replaceEmptyEl.classList.toggle('blank-page-disabled', isJsonMode);
      }
      updateReplacementHint();
      updateActionButtons();
    };
    // Initialize and bind
    toggleJsonMode(findJsonFilesCheckbox.checked);
    findJsonFilesCheckbox.addEventListener('change', () => {
      toggleJsonMode(findJsonFilesCheckbox.checked);
    });
  }

  // Filter results functionality
  const filterInput = document.getElementById('filter-results');
  if (filterInput) {
    filterInput.addEventListener('input', filterResults);
    filterInput.addEventListener('keyup', filterResults);
  }

  // Pagination functionality
  const prevBtn = document.getElementById('prev-page');
  const nextBtn = document.getElementById('next-page');

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (app.pagination.currentPage > 1) {
        goToPage(app.pagination.currentPage - 1);
      }
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (app.pagination.currentPage < app.pagination.totalPages) {
        goToPage(app.pagination.currentPage + 1);
      }
    });
  }

  // Accordion functionality
  const accordionHeaders = document.querySelectorAll('.accordion-header[data-accordion-target]');
  accordionHeaders.forEach((header) => {
    header.addEventListener('click', () => {
      const targetId = header.getAttribute('data-accordion-target');
      toggleAccordion(targetId);
    });
    header.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleAccordion(header.getAttribute('data-accordion-target'));
      }
    });
    setAccordionExpanded(header.getAttribute('data-accordion-target'), header.getAttribute('aria-expanded') === 'true');
  });

  // Load folder tree on-demand when user focuses on base path field
  const searchPathInput = document.getElementById('search-path-input');
  if (searchPathInput) {
    searchPathInput.addEventListener('focus', () => {
      if (!app.folderTreeLoaded && !app.loadingSite && parseOrgSite()) {
        app.folderTreeLoaded = true;
        loadFolderTree().catch((error) => {
          console.error('Folder autocomplete initialization failed:', error);
        });
      }
    });
  }

  if (toggleAll) {
    toggleAll.addEventListener('click', () => {
      // Work directly with app.results data instead of DOM elements
      const allSelected = app.results.every((result) => result.selected
        && result.matches.every((match) => match.selected));
      const newSelectionState = !allSelected;

      // Update all results data
      app.results.forEach((result, index) => {
        result.selected = newSelectionState;

        // Also update all matches within each result
        result.matches.forEach((match) => {
          match.selected = newSelectionState;
        });

        if (newSelectionState) {
          app.selectedFiles.add(index);
        } else {
          app.selectedFiles.delete(index);
        }
      });

      // Update visible DOM elements
      document.querySelectorAll('.result-checkbox').forEach((cb) => {
        cb.checked = newSelectionState;
        cb.indeterminate = false;
      });

      // Update visible match checkboxes
      document.querySelectorAll('.match-checkbox').forEach((matchCb) => {
        matchCb.checked = newSelectionState;
      });

      updateActionButtons();
    });
  }

  if (clearSelection) {
    clearSelection.addEventListener('click', () => {
      // Clear all results data
      app.results.forEach((result) => {
        result.selected = false;
        // Also clear all matches within each result
        result.matches.forEach((match) => {
          match.selected = false;
        });
      });

      // Clear selected files set
      app.selectedFiles.clear();

      // Update visible DOM elements
      document.querySelectorAll('.result-checkbox').forEach((cb) => {
        cb.checked = false;
        cb.indeterminate = false;
      });

      // Update visible match checkboxes
      document.querySelectorAll('.match-checkbox').forEach((matchCb) => {
        matchCb.checked = false;
      });

      updateActionButtons();
    });
  }

  if (expandAll) {
    expandAll.addEventListener('click', () => {
      document.querySelectorAll('.result-item').forEach((item) => {
        const matchesContainer = item.querySelector('.result-matches');
        const resultHeader = item.querySelector('.result-header');
        const idx = parseInt(resultHeader.dataset.resultIndex, 10);

        item.classList.add('expanded');
        matchesContainer.classList.remove('collapsed');
        matchesContainer.classList.add('expanded');
        if (app.results[idx]) {
          app.results[idx].expanded = true;
        }
      });
    });
  }

  if (collapseAll) {
    collapseAll.addEventListener('click', () => {
      document.querySelectorAll('.result-item').forEach((item) => {
        const matchesContainer = item.querySelector('.result-matches');
        const resultHeader = item.querySelector('.result-header');
        const idx = parseInt(resultHeader.dataset.resultIndex, 10);

        item.classList.remove('expanded');
        matchesContainer.classList.remove('expanded');
        matchesContainer.classList.add('collapsed');
        if (app.results[idx]) {
          app.results[idx].expanded = false;
        }
      });
    });
  }

  const targetType = document.getElementById('target-type');
  if (targetType) {
    targetType.addEventListener('change', (e) => {
      const customSelector = document.querySelector('.custom-selector');
      const searchTermHelp = document.getElementById('search-term-help');
      const searchTermTextarea = document.getElementById('search-term');

      if (customSelector) {
        customSelector.style.display = e.target.value === 'custom' ? 'block' : 'none';
      }

      if (searchTermHelp) {
        searchTermHelp.style.display = e.target.value === 'custom' ? 'block' : 'none';
      }

      if (searchTermTextarea) {
        if (e.target.value === 'custom') {
          searchTermTextarea.placeholder = 'Optional: Enter text to find within elements, or leave empty to find all pages with these elements';
        } else {
          searchTermTextarea.placeholder = 'Enter text to find (supports regex when search type is set to Regular Expression)';
        }
      }
    });
  }

  const toastCloseBtn = document.querySelector('.toast-close');
  if (toastCloseBtn) {
    toastCloseBtn.addEventListener('click', () => {
      clearTimeout(messageTimeout);
      document.getElementById('toast').classList.add('hidden');
    });
  }

  // Replace with empty checkbox functionality
  const replaceEmptyCheckbox = document.getElementById('replace-empty');

  if (replaceEmptyCheckbox && replaceTermTextarea) {
    // When checkbox is checked, disable textarea
    replaceEmptyCheckbox.addEventListener('change', () => {
      if (replaceEmptyCheckbox.checked) {
        replaceTermTextarea.disabled = true;
        replaceTermTextarea.value = '';
      } else {
        replaceTermTextarea.disabled = false;
      }
      updateReplacementHint();
    });

    // When user types in textarea, uncheck the checkbox
    replaceTermTextarea.addEventListener('input', () => {
      if (replaceEmptyCheckbox.checked && replaceTermTextarea.value.length > 0) {
        replaceEmptyCheckbox.checked = false;
        replaceTermTextarea.disabled = false;
        updateReplacementHint();
      }
    });
  }

  // Blank pages functionality with improved UX
  if (findBlankPagesCheckbox && searchTermTextarea) {
    // Define controls that should be disabled during blank page search
    const searchControls = [
      { id: 'search-type', originalPlaceholder: null },
      { id: 'case-sensitive', originalPlaceholder: null },
      { id: 'html-mode', originalPlaceholder: null },
      { id: 'target-type', originalPlaceholder: null },
      { id: 'custom-selector', originalPlaceholder: null },
      { id: 'exclude-urls', originalPlaceholder: null },
    ];

    const replaceControls = ['replace-term', 'replace-empty'];

    // Store original placeholders
    const searchTermOriginalPlaceholder = searchTermTextarea.placeholder;

    const toggleBlankPageMode = (isBlankPageMode) => {
      // Toggle search term
      searchTermTextarea.disabled = isBlankPageMode;
      searchTermTextarea.placeholder = isBlankPageMode
        ? 'Search term not needed when finding empty pages'
        : searchTermOriginalPlaceholder;

      // Toggle search controls
      searchControls.forEach((control) => {
        const element = document.getElementById(control.id);
        if (element) {
          element.disabled = isBlankPageMode;
          // Add visual styling for disabled state
          element.classList.toggle('blank-page-disabled', isBlankPageMode);
        }
      });

      // Toggle replace controls
      replaceControls.forEach((id) => {
        const element = document.getElementById(id);
        if (element) {
          element.disabled = isBlankPageMode;
          element.classList.toggle('blank-page-disabled', isBlankPageMode);
        }
      });
      updateReplacementHint();

      // Update parent containers for better visual feedback
      const searchSection = document.querySelector('.search-section');
      const replaceSection = document.querySelector('.replace-section');
      if (searchSection) searchSection.classList.toggle('blank-page-mode', isBlankPageMode);
      if (replaceSection) replaceSection.classList.toggle('blank-page-mode', isBlankPageMode);
    };

    findBlankPagesCheckbox.addEventListener('change', () => {
      toggleBlankPageMode(findBlankPagesCheckbox.checked);
    });
  }
  updateReplacementHint();
}

async function init() {
  try {
    const colorScheme = getColorScheme() === 'dark-scheme' ? 'dark' : 'light';
    document.documentElement.style.colorScheme = colorScheme;
    document.documentElement.dataset.colorScheme = colorScheme;

    const { context, token, actions } = await DA_SDK;

    app.context = context;
    app.token = token;
    app.actions = actions;

    setupEventListeners();

    // Initialize path tags and info
    renderPathTags();
    updatePathInfo();

    // Show message for search paths since org/site won't be configured initially
    showSearchPathsMessage();
    updateSiteToolbar();

    const params = new URLSearchParams(window.location.search);
    const org = params.get('org') || '';
    const site = params.get('site') || '';
    if (org || site) {
      document.getElementById('org-site-path').value = `/${org}/${site}`;
      await loadSite();
    }
  } catch (error) {
    console.error('FindReplace Pro initialization failed:', error);
    showMessage('Failed to initialize app', 'error');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
