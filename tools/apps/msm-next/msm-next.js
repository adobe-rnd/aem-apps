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
/* eslint-disable import/no-unresolved, no-console */
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { LitElement, html, nothing } from 'da-lit';
import friendlyError from '../../localization/core/friendly-error.js';
import createLoader from './data/loader.js';
import createMockLocalization from './data/mock/mock-localization.js';
import { MOCK_ORG, MOCK_SITE } from './data/mock/fixture.js';
import {
  flattenRows, flatMatches, visibleSet, matchesKind, matchesQuery, matchesType, countPages,
  ancestors,
  attentionList, nodeKey,
} from './data/tree.js';
import {
  needsAction, editUrl, reasonText, ACTION_LABELS,
} from './data/display.js';
import {
  buildTargetTree, toggleTarget, setMany, descendantIds,
} from './data/targets.js';
import {
  layoutMap, fitView, fitWidth, zoomView, toggleCollapse, clampView, centerOn,
  minimapGeometry, viewFromMinimap,
} from './data/map-layout.js';
import createPublishLoader from './data/publish-states.js';
import {
  mergeRollouts, translatingItems, rolloutStatus, needsMe, visibleRollouts, rolloutTitle,
} from './data/rollout-view.js';
import { needsRollout } from './data/rollout-scope.js';
import { assistantPrompt, structureJobOf } from './data/assistant.js';
import renderTreeTable from './views/tree-table.js';
import renderDetailPanel from './views/detail-panel.js';
import renderActionDrawer from './views/action-drawer.js';
import renderRolloutsView from './views/rollouts-view.js';
import renderMapView from './views/map-view.js';
import renderFolderMenu from './views/folder-menu.js';
import renderConfigView from './views/config-view.js';
import {
  toDraft, toRows, isDirty, isBlank, newRow, copyRow, setValue, toggleAction, setConflict,
  validateDraft,
} from './data/config-draft.js';
import { normalizePath } from '../../localization/core/domain/config.js';
import { folderIndex, setFolder } from './data/folders.js';
import { pageLabel } from './views/common.js';
import { parseSite, siteHash } from './data/site-input.js';
import defineSitePicker from './views/site-picker.js';

const NX = 'https://da.live/nx';
const SDK_TIMEOUT = 5000;
const SETUP_GUIDE = 'https://github.com/adobe-rnd/aem-apps/blob/msm-next/tools/apps/msm-next/README.md';
let styles = null;
try {
  const { default: getStyle } = await import(`${NX}/utils/styles.js`);
  styles = await getStyle(import.meta.url);
} catch (e) {
  console.warn('Failed to load styles:', e);
}

const CARDS = [
  { type: 'all', label: 'All pages' },
  { type: 'source', label: 'Sources' },
  { type: 'copies', label: 'Local copies & translations' },
  { type: 'inherited', label: 'Inherited' },
  { type: 'independent', label: 'Independent' },
];

const KINDS = [
  { kind: 'all', label: 'All' },
  { kind: 'localization', label: 'Localization' },
  { kind: 'variation', label: 'Variations' },
];

const ERROR_LABELS = {
  'action-unavailable': 'This action is not available for the page',
  'action-disabled': 'This action is disabled',
  'option-not-allowed': 'This option is not allowed here',
  'target-unreadable': 'The written page could not be read back',
  'remove-failed': 'The local copy could not be deleted',
};

const ROLLOUT_LIST_LIMIT = 15;
const JOB_CHECK_DELAY = 400;

const pageRef = ({ site, path }) => ({ site, path });

const describeFailure = (result) => {
  const reasons = reasonText(result?.reasons);
  const base = ERROR_LABELS[result?.error] ?? result?.error ?? 'Something went wrong';
  return reasons ? `${base}: ${reasons}` : base;
};

class MsmNextApp extends LitElement {
  static properties = {
    localization: { attribute: false },
    org: { attribute: false },
    site: { attribute: false },
    mode: { attribute: false },
    notice: { attribute: false },
    phase: { state: true },
    error: { state: true },
    tick: { state: true },
    query: { state: true },
    needsActionOnly: { state: true },
    kind: { state: true },
    type: { state: true },
    expanded: { state: true },
    selectedKey: { state: true },
    focusKey: { state: true },
    busy: { state: true },
    toast: { state: true },
    confirm: { state: true },
    view: { state: true },
    tab: { state: true },
    picked: { state: true },
    folderMenuOpen: { state: true },
    drawer: { state: true },
    rollouts: { state: true },
    showCompleted: { state: true },
    cancelConfirmId: { state: true },
    activeRolloutId: { state: true },
    rolloutBusy: { state: true },
    rolloutsLoading: { state: true },
    rolloutsError: { state: true },
    starting: { state: true },
    jobInfo: { state: true },
    checking: { state: true },
    mapState: { state: true },
    configDraft: { state: true },
    configBase: { state: true },
    configSites: { state: true },
    configSelected: { state: true },
    configLoading: { state: true },
    configSaving: { state: true },
    configError: { state: true },
    configSaveError: { state: true },
  };

  constructor() {
    super();
    this.phase = 'loading';
    this.tick = 0;
    this.query = '';
    this.needsActionOnly = false;
    this.kind = 'all';
    this.type = 'all';
    this.expanded = new Set();
    this.busy = new Set();
    this.view = 'tree';
    this.tab = 'pages';
    this.picked = new Set();
    this.folderMenuOpen = false;
    this.drawer = null;
    this.rollouts = [];
    this.rolloutBusy = new Set();
    this.rolloutChecked = new Map();
    this.liveRollouts = new Set();
    this.showCompleted = false;
    this.cancelConfirmId = null;
    this.autoResumedRollouts = new Set();
    this.jobInfo = new Map();
    this.jobChecked = new Set();
    this.checking = new Set();
    this.visibleKeys = [];
    this.configDraft = null;
    this.configBase = [];
    this.configSites = {};
    this.configSelected = null;
    this.configLoading = false;
    this.configSaving = false;
    this.configError = '';
    this.configSaveError = '';
    this.mapState = {
      root: 'all',
      collapsed: new Set(),
      expanded: new Set(),
      collapseLocales: false,
      showIndependent: false,
      view: null,
    };
  }

  connectedCallback() {
    super.connectedCallback();
    if (styles) this.shadowRoot.adoptedStyleSheets = [styles];
    this.loader = createLoader({
      localization: this.localization,
      list: this.localization.list,
      site: this.site,
      onChange: () => { this.tick += 1; },
    });
    this.publishLoader = createPublishLoader({
      localization: this.localization,
      idle: () => this.loader.idle,
      onChange: () => { this.tick += 1; },
    });
    this.unsubscribe = this.localization.subscribe?.(
      (page) => this.refreshKey(nodeKey(page.site, page.path)),
    );
    this.awaitingReturn = new Set();
    this.onReturn = () => {
      if (document.visibilityState === 'hidden') return;
      this.recheckAwaiting();
    };
    window.addEventListener('focus', this.onReturn);
    document.addEventListener('visibilitychange', this.onReturn);
    this.load();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('focus', this.onReturn);
    document.removeEventListener('visibilitychange', this.onReturn);
    this.unsubscribe?.();
    this.publishLoader?.stop();
    clearTimeout(this.jobTimer);
  }

  updated() {
    if (this.phase !== 'ready') return;
    if (this.tab === 'pages') this.scheduleJobCheck();
    if (this.tab === 'pages') this.requestVisiblePublishStates();
    if (this.tab === 'rollouts') this.autoResumeRollout();
    if (this.tab === 'pages' && this.view === 'map' && !this.mapState.view) this.initMapView();
  }

  async load() {
    this.phase = 'loading';
    this.error = '';
    try {
      const tree = await this.loader.load();
      if (!tree) return;
      if (!this.expanded.size && tree.top[0]) this.expanded = new Set([tree.top[0].key]);
      this.jobChecked = new Set();
      this.picked = new Set([...this.picked].filter((key) => tree.nodes.has(key)));
      this.phase = tree.nodes.size ? 'ready' : 'empty';
      this.publishLoader.request([...tree.nodes.values()]);
    } catch (e) {
      console.error(e);
      this.error = friendlyError(e);
      this.phase = 'error';
    }
  }

  refreshKey(key) {
    const node = this.loader.tree.nodes.get(key);
    if (!node) return;
    this.publishLoader.invalidate([node]);
    this.loader.refreshSubtree(node);
  }

  requestVisiblePublishStates() {
    const nodes = this.view === 'map'
      ? this.visibleKeys.map((key) => this.tree.nodes.get(key))
      : this.visibleRows().rows.map((row) => row.node);
    this.publishLoader.request(nodes.filter(Boolean), { priority: true });
  }

  awaitReturn(node) {
    this.awaitingReturn.add(node.key);
  }

  recheckAwaiting() {
    if (!this.awaitingReturn.size || this.phase !== 'ready') return;
    const nodes = [...this.awaitingReturn].map((key) => this.tree.nodes.get(key)).filter(Boolean);
    this.awaitingReturn.clear();
    nodes.forEach((node) => this.recheck(node, true));
  }

  async recheck(node, silent = false) {
    if (this.loader.refreshing.has(node.key)) return;
    this.publishLoader.invalidate([node]);
    await this.loader.refreshSubtree(node);
    if (silent) return;
    const sync = this.results.get(node.key)?.status?.sync ?? [];
    this.showToast(sync.includes('needs review')
      ? `${node.path} still needs review`
      : `${node.path} rechecked`, sync.includes('needs review') ? 'neutral' : 'positive');
  }

  get tree() { return this.loader.tree; }

  get results() { return this.loader.results; }

  showToast(message, tone = 'neutral') {
    this.toast = { message, tone };
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toast = null; }, 6000);
  }

  filtering() {
    return Boolean(this.query.trim()) || this.needsActionOnly
      || this.kind !== 'all' || this.type !== 'all';
  }

  predicate() {
    return (node) => {
      const result = this.results.get(node.key);
      return matchesQuery(node, this.query)
        && matchesKind(node, this.kind)
        && matchesType(result, this.type)
        && (!this.needsActionOnly || needsAction(result));
    };
  }

  visibleRows() {
    if (!this.filtering()) {
      return { rows: flattenRows(this.tree.top, { expanded: this.expanded }), matches: null };
    }
    const { matches } = visibleSet(this.tree, this.predicate());
    return { rows: flatMatches(this.tree.top, matches), matches: null };
  }

  toggle(node) {
    const expanded = new Set(this.expanded);
    if (expanded.has(node.key)) expanded.delete(node.key);
    else expanded.add(node.key);
    this.expanded = expanded;
  }

  select(node, reveal = false) {
    this.selectedKey = node.key;
    this.focusKey = node.key;
    this.confirm = null;
    if (reveal) {
      const expanded = new Set(this.expanded);
      ancestors(this.tree.nodes, node).forEach((ancestor) => expanded.add(ancestor.key));
      this.expanded = expanded;
      this.updateComplete.then(() => this.focusRow(node.key, false));
    }
  }

  focusRow(key, focus = true) {
    const row = this.shadowRoot.querySelector(`tr[data-key="${CSS.escape(key)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    if (focus) row.focus();
  }

  moveFocus(key) {
    this.focusKey = key;
    this.updateComplete.then(() => this.focusRow(key));
  }

  handleKeydown(event, rows) {
    const index = rows.findIndex((row) => row.node.key === this.focusKey);
    const row = rows[index];
    if (!row) return;
    const { node } = row;
    const go = (target) => {
      if (!target) return;
      event.preventDefault();
      this.moveFocus(target.node.key);
    };
    switch (event.key) {
      case 'ArrowDown': go(rows[index + 1]); break;
      case 'ArrowUp': go(rows[index - 1]); break;
      case 'Home': go(rows[0]); break;
      case 'End': go(rows[rows.length - 1]); break;
      case 'ArrowRight':
        event.preventDefault();
        if (row.hasChildren && !row.expanded) this.toggle(node);
        else if (row.expanded) go(rows[index + 1]);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        if (row.expanded && !this.filtering()) this.toggle(node);
        else if (node.parent && !this.filtering()) this.moveFocus(node.parent);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        this.select(node);
        break;
      default:
    }
  }

  async withBusy(node, task) {
    if (this.busy.has(node.key)) return;
    this.busy = new Set([...this.busy, node.key]);
    try {
      await task();
    } catch (e) {
      console.error(e);
      this.showToast(friendlyError(e), 'negative');
    } finally {
      const busy = new Set(this.busy);
      busy.delete(node.key);
      this.busy = busy;
    }
    await this.loader.refreshSubtree(node);
  }

  performAction(node, step) {
    const { action, option, label } = step;
    const parent = node.parent ? this.tree.nodes.get(node.parent) : null;
    if (parent && this.localization.propagate && needsRollout(node, this.tree, action)) {
      return this.rolloutForNode(node, parent, step);
    }
    return this.withBusy(node, async () => {
      const result = await this.localization.execute({
        site: node.site, path: node.path, action, option,
      });
      const name = label ?? ACTION_LABELS[action] ?? action;
      if (result?.ok) this.showToast(`${name}: ${pageLabel(node)} (${node.path}) done`, 'positive');
      else this.showToast(`${name} failed. ${describeFailure(result)}`, 'negative');
    });
  }

  runNext(node, step) {
    if (step.kind === 'drawer' || step.label === 'Update') {
      this.openDrawerFor(node);
      return;
    }
    if (step.kind === 'publish') {
      this.publish(node, false);
      return;
    }
    if (step.kind === 'review') {
      if (this.localization.resolveReview) {
        this.withBusy(node, async () => {
          await this.localization.resolveReview(node.site, node.path);
          this.showToast(`Mock: changes on ${node.path} reviewed and accepted`, 'positive');
        });
        return;
      }
      this.awaitReturn(node);
      window.open(editUrl(this.org, node.site, node.path), '_blank', 'noopener');
      return;
    }
    this.performAction(node, step);
  }

  publish(node, cascade) {
    return this.withBusy(node, async () => {
      const result = await this.localization.publish({ site: node.site, path: node.path, cascade });
      const count = result?.results?.length ?? 0;
      this.publishLoader.request([...this.tree.nodes.values()]);
      if (result?.ok) {
        this.showToast(`Published ${count} page${count === 1 ? '' : 's'}`, 'positive');
      } else {
        const failed = (result?.results ?? []).filter((entry) => !entry.ok);
        this.showToast(`Publish failed for ${failed.length} of ${count}: ${failed[0]?.error ?? ''}`, 'negative');
      }
    });
  }

  pick(node, checked) {
    const picked = new Set(this.picked);
    if (checked) picked.add(node.key);
    else picked.delete(node.key);
    this.picked = picked;
  }

  pickAll(nodes, checked) {
    const picked = new Set(this.picked);
    nodes.forEach((node) => {
      if (checked) picked.add(node.key);
      else picked.delete(node.key);
    });
    this.picked = picked;
  }

  pickFolder(folder, checked) {
    this.picked = setFolder(this.picked, folder, checked);
  }

  folderList() {
    const { rows } = this.visibleRows();
    return folderIndex(rows.filter((row) => !row.node.parent).map((row) => row.node));
  }

  openDrawer(sources, focusLocationId = null) {
    if (!sources.length || !this.loader.model) return;
    const tree = buildTargetTree(this.loader.model, sources.map((node) => node.location.id));
    const selected = focusLocationId && tree.nodes.has(focusLocationId)
      ? toggleTarget(tree, new Set(), focusLocationId, true)
      : new Set(tree.nodes.keys());
    this.drawer = {
      sources, tree, selected, query: '', option: 'merge', busy: false,
    };
    this.updateComplete.then(() => this.shadowRoot.querySelector('.sheet')?.focus());
  }

  openDrawerFor(node) {
    const parent = node.parent ? this.tree.nodes.get(node.parent) : null;
    if (parent) this.openDrawer([parent], node.location.id);
    else this.openDrawer([node]);
  }

  openPickedDrawer() {
    const sources = [...this.picked].map((key) => this.tree.nodes.get(key)).filter(Boolean);
    this.openDrawer(sources);
  }

  patchDrawer(patch) {
    this.drawer = { ...this.drawer, ...patch };
  }

  removeDrawerSource(key) {
    const sources = this.drawer.sources.filter((node) => node.key !== key);
    const tree = buildTargetTree(this.loader.model, sources.map((node) => node.location.id));
    const selected = new Set([...this.drawer.selected].filter((id) => tree.nodes.has(id)));
    this.patchDrawer({ sources, tree, selected });
  }

  drawerContext() {
    return {
      results: this.results,
      rootSite: this.site,
      onClose: () => { this.drawer = null; },
      onRemoveSource: (key) => this.removeDrawerSource(key),
      onToggle: (id, checked) => this.patchDrawer({
        selected: toggleTarget(this.drawer.tree, this.drawer.selected, id, checked),
      }),
      onLevel: (ids, checked) => this.patchDrawer({
        selected: setMany(this.drawer.selected, ids, checked),
      }),
      onAll: (checked) => this.patchDrawer({
        selected: checked ? new Set(this.drawer.tree.nodes.keys()) : new Set(),
      }),
      onQuery: (query) => this.patchDrawer({ query }),
      onOption: (option) => this.patchDrawer({ option }),
      onRollout: () => this.startRolloutFromDrawer(),
    };
  }

  rolloutForNode(node, parent, { action, option }) {
    const targetTree = buildTargetTree(this.loader.model, [parent.location.id]);
    const targets = [node.location.id, ...descendantIds(targetTree, node.location.id)];
    const name = action === 'rollout' ? 'Update' : ACTION_LABELS[action] ?? action;
    return this.startRollout({
      pages: [pageRef(parent)],
      targets,
      option,
      title: `${name} ${pageLabel(node)} (${node.path})`,
    });
  }

  trackRollout(run, busy) {
    this.starting = null;
    this.liveRollouts.add(run.id);
    this.rollouts = mergeRollouts([run], this.rollouts);
    const rolloutBusy = new Set(this.rolloutBusy);
    if (busy) rolloutBusy.add(run.id);
    else rolloutBusy.delete(run.id);
    this.rolloutBusy = rolloutBusy;
  }

  startRolloutFromDrawer() {
    const {
      sources, selected, option, tree,
    } = this.drawer;
    const title = sources.length === 1
      ? `Update ${sources[0].title} (${sources[0].path})`
      : `Update ${sources[0].title} and ${sources.length - 1} more`;
    this.drawer = null;
    this.picked = new Set();
    return this.startRollout({
      pages: sources.map(pageRef),
      targets: selected.size === tree.nodes.size ? undefined : [...selected],
      option,
      title,
    });
  }

  async startRollout({
    pages, targets, option, title,
  }) {
    this.tab = 'rollouts';
    this.starting = title;
    this.activeRolloutId = null;
    this.loadRollouts();
    let run = null;
    try {
      run = await this.localization.propagate({
        pages,
        targets,
        option,
        title,
        onProgress: (current) => {
          this.autoResumedRollouts.add(current.id);
          if (!this.activeRolloutId) this.activeRolloutId = current.id;
          this.trackRollout(current, true);
        },
      });
      this.activeRolloutId = run.id;
      this.trackRollout(run, false);
      const status = rolloutStatus(run);
      this.showToast(`${title}: ${status.label.toLowerCase()}`, status.key === 'attention' ? 'negative' : 'positive');
    } catch (e) {
      console.error(e);
      this.starting = null;
      this.showToast(`Could not start the rollout: ${friendlyError(e)}`, 'negative');
    }
    if (run) this.refreshAfterRollout(run);
  }

  refreshAfterRollout(run) {
    const keys = new Set([
      ...(run.pages ?? []).map((page) => nodeKey(page.site, page.path)),
      ...(run.items ?? []).map((item) => item.key),
    ]);
    const nodes = [...keys].map((key) => this.tree.nodes.get(key)).filter(Boolean);
    nodes.forEach((node) => this.jobChecked.delete(node.key));
    if (nodes.length) this.loader.refreshNodes(nodes);
  }

  async withRollout(run, task) {
    if (this.rolloutBusy.has(run.id)) return;
    this.rolloutBusy = new Set([...this.rolloutBusy, run.id]);
    let current = run;
    try {
      const result = await task();
      if (result?.items) current = result;
    } catch (e) {
      console.error(e);
      this.showToast(friendlyError(e), 'negative');
    }
    this.trackRollout(current, false);
    this.refreshAfterRollout(current);
  }

  cancelRollout(run) {
    this.cancelConfirmId = null;
    if (!this.localization.cancelRun) return Promise.resolve();
    return this.withRollout(run, async () => {
      const updated = await this.localization.cancelRun(run, {
        onProgress: (current) => this.trackRollout(current, true),
      });
      this.showToast(`${rolloutTitle(run)}: cancelled`, 'positive');
      return updated;
    });
  }

  async archiveRollout(run, archived = true) {
    if (!this.localization.archiveRun || this.rolloutBusy.has(run.id)) return;
    try {
      const result = await this.localization.archiveRun(run, archived);
      if (result?.ok === false) {
        this.showToast(result.error === 'run-active'
          ? 'This rollout is still in progress, so it cannot be archived yet.'
          : `Could not ${archived ? 'archive' : 'unarchive'} the rollout: ${result.error}`, 'negative');
        return;
      }
      this.trackRollout(result?.items ? result : run, false);
      if (this.activeRolloutId === run.id && !this.showCompleted) {
        this.activeRolloutId = this.visibleRollouts(null)[0]?.id ?? null;
      }
    } catch (e) {
      console.error(e);
      this.showToast(friendlyError(e), 'negative');
    }
  }

  visibleRollouts(keepId = this.activeRolloutId) {
    return visibleRollouts(this.rollouts, {
      showCompleted: this.showCompleted, busyIds: this.rolloutBusy, keepId,
    });
  }

  retryRollout(run) {
    return this.withRollout(run, () => this.localization.retryRun(run, {
      onProgress: (current) => this.trackRollout(current, true),
    }));
  }

  resumeRollout(run) {
    if (!this.localization.resumeRun) return Promise.resolve();
    return this.withRollout(run, async () => {
      await this.localization.resumeRun(run, {
        onProgress: (current) => this.trackRollout(current, true),
      });
      this.rolloutChecked.set(run.id, new Date().toISOString());
    });
  }

  autoResumeRollout() {
    const run = this.rollouts.find((each) => each.id === this.activeRolloutId);
    if (!run || this.autoResumedRollouts.has(run.id) || this.rolloutBusy.has(run.id)) return;
    if (!translatingItems(run).length || !this.localization.resumeRun) return;
    this.autoResumedRollouts.add(run.id);
    this.resumeRollout(run);
  }

  async loadRollouts() {
    const provider = this.localization.runs;
    if (!provider) {
      this.rolloutsError = 'Rollouts are not available for this backend.';
      return;
    }
    this.rolloutsLoading = true;
    this.rolloutsError = '';
    try {
      const listed = (await provider.list(this.site)).slice(0, ROLLOUT_LIST_LIMIT);
      const read = await Promise.all(listed.map((entry) => provider.read(this.site, entry.id)
        .catch(() => null)));
      const live = this.rollouts.filter((run) => this.liveRollouts.has(run.id));
      this.rollouts = mergeRollouts(live, read.filter(Boolean));
      if (!this.activeRolloutId && !this.starting) {
        this.activeRolloutId = this.visibleRollouts(null)[0]?.id ?? null;
      }
    } catch (e) {
      console.error(e);
      this.rolloutsError = `Could not load rollouts: ${friendlyError(e)}`;
    } finally {
      this.rolloutsLoading = false;
    }
  }

  showTab(tab) {
    this.tab = tab;
    if (tab === 'rollouts') this.loadRollouts();
    if (tab === 'config' && !this.configLoading && (!this.configDraft || !this.configDirty())) {
      this.loadConfig();
    }
  }

  configDirty() {
    return Boolean(this.configDraft) && isDirty(this.configDraft, this.configBase);
  }

  async loadConfig() {
    const { config } = this.localization;
    if (!config) {
      this.configError = 'This environment does not provide configuration access.';
      return;
    }
    this.configLoading = true;
    this.configError = '';
    this.configSaveError = '';
    try {
      const listed = await config.listSites().catch(() => []);
      const names = [...new Set([this.site, ...listed])];
      const entries = await Promise.all(names.map(async (name) => {
        try {
          return [name, await config.read(name)];
        } catch (e) {
          if (name === this.site) throw e;
          return [name, null];
        }
      }));
      const rows = Object.fromEntries(entries)[this.site];
      if (rows === null) throw new Error(`The configuration of ${this.site} is not readable`);
      this.configBase = rows;
      this.configDraft = toDraft(rows);
      this.configSites = Object.fromEntries(
        entries.filter(([name, value]) => name !== this.site && value),
      );
      this.configSelected = this.configDraft[0]?.uid ?? null;
    } catch (e) {
      console.error(e);
      this.configError = friendlyError(e);
    } finally {
      this.configLoading = false;
    }
  }

  configContext() {
    const draft = this.configDraft ?? [];
    const validation = validateDraft({ site: this.site, draft, sites: this.configSites });
    const dirty = this.configDirty();
    const writable = Boolean(this.localization.config?.writable);
    const replace = (row) => {
      this.configDraft = draft.map((each) => (each.uid === row.uid ? row : each));
      this.configSaveError = '';
    };
    const insert = (row, after) => {
      const index = after ? draft.findIndex((each) => each.uid === after.uid) + 1 : draft.length;
      this.configDraft = [...draft.slice(0, index), row, ...draft.slice(index)];
      this.configSelected = row.uid;
      this.configSaveError = '';
    };
    return {
      site: this.site,
      sites: this.configSites,
      draft,
      validation,
      dirty,
      writable,
      saving: this.configSaving,
      saveError: this.configSaveError,
      canSave: writable && dirty && !this.configSaving && !validation.errors.length,
      selectedUid: this.configSelected,
      setValue,
      toggleAction,
      setConflict,
      onSelect: (uid) => { this.configSelected = uid; },
      onChange: replace,
      onAdd: (parent) => insert(newRow(draft, parent
        ? {
          source: normalizePath(parent.values.path),
          language: parent.values.language,
        }
        : {}), parent),
      onDuplicate: (row) => insert(copyRow(draft, row), row),
      onDelete: (row) => {
        const index = draft.findIndex((each) => each.uid === row.uid);
        this.configDraft = draft.filter((each) => each.uid !== row.uid);
        const next = this.configDraft[Math.min(index, this.configDraft.length - 1)];
        this.configSelected = next?.uid ?? null;
        this.configSaveError = '';
      },
      onDiscard: () => {
        this.configDraft = toDraft(this.configBase);
        this.configSelected = this.configDraft[0]?.uid ?? null;
        this.configSaveError = '';
      },
      onSave: () => this.saveConfig(),
    };
  }

  async saveConfig() {
    const rows = toRows(this.configDraft.filter((row) => !isBlank(row)));
    this.configSaving = true;
    this.configSaveError = '';
    try {
      await this.localization.config.write(this.site, rows);
      this.configBase = rows;
      this.configDraft = toDraft(rows);
      this.configSelected = this.configDraft[0]?.uid ?? null;
      this.showToast('Configuration saved', 'positive');
      this.load();
    } catch (e) {
      console.error(e);
      this.configSaveError = `Could not save: ${friendlyError(e)}`;
    } finally {
      this.configSaving = false;
    }
  }

  renderConfigTab() {
    if (this.configLoading || (!this.configDraft && !this.configError)) {
      return html`${this.renderTabs()}<div class="state"><span class="spinner"></span> Loading configuration…</div>`;
    }
    if (this.configError) {
      return html`${this.renderTabs()}<div class="state error-text" role="alert">Could not load configuration: ${this.configError}</div>`;
    }
    return html`${this.renderTabs()}${renderConfigView(this.configContext())}`;
  }

  rolloutsContext() {
    const { model } = this.loader;
    return {
      rollouts: this.visibleRollouts(),
      allRollouts: this.rollouts,
      showCompleted: this.showCompleted,
      cancelConfirmId: this.cancelConfirmId,
      canCancel: Boolean(this.localization.cancelRun),
      canArchive: Boolean(this.localization.archiveRun),
      activeRolloutId: this.activeRolloutId,
      rolloutBusy: this.rolloutBusy,
      rolloutChecked: this.rolloutChecked,
      loading: this.rolloutsLoading,
      error: this.rolloutsError,
      starting: this.starting,
      canResume: Boolean(this.localization.resumeRun),
      locationOf: (id) => model?.locations.get(id) ?? null,
      levelOf: (id, depth) => {
        const location = model?.locations.get(id);
        return location?.level || (location ? `Level ${depth + 1}` : '');
      },
      nodeOf: (key) => this.tree.nodes.get(key),
      onOpen: (run) => { this.activeRolloutId = run.id; },
      onReload: () => this.loadRollouts(),
      onToggleCompleted: (checked) => { this.showCompleted = checked; },
      onAskCancel: (run) => { this.cancelConfirmId = run.id; },
      onDismissCancel: () => { this.cancelConfirmId = null; },
      onCancel: (run) => this.cancelRollout(run),
      onArchive: (run, archived) => this.archiveRollout(run, archived),
      onRetry: (run) => this.retryRollout(run),
      onResume: (run) => this.resumeRollout(run),
      onSendToAssistant: this.localization.sendToAssistant
        ? (node) => this.sendToAssistantFor(node) : null,
      onReveal: (node) => {
        this.tab = 'pages';
        this.view = 'tree';
        this.select(node, true);
      },
    };
  }

  scheduleJobCheck() {
    if (!this.localization.checkJobs || this.jobTimer) return;
    this.jobTimer = setTimeout(() => {
      this.jobTimer = null;
      const keys = [...new Set([...this.visibleKeys, this.selectedKey].filter(Boolean))]
        .filter((key) => !this.jobChecked.has(key))
        .filter((key) => {
          const sync = this.results.get(key)?.status?.sync ?? [];
          return sync.includes('translating') || sync.includes('waiting for assistant');
        });
      if (keys.length) this.checkJobs(keys);
    }, JOB_CHECK_DELAY);
  }

  async checkJobs(keys) {
    const nodes = keys.map((key) => this.tree.nodes.get(key)).filter(Boolean);
    if (!nodes.length) return [];
    nodes.forEach((node) => this.jobChecked.add(node.key));
    this.checking = new Set([...this.checking, ...nodes.map((node) => node.key)]);
    let results = [];
    try {
      results = await this.localization.checkJobs(nodes.map(pageRef));
      const jobInfo = new Map(this.jobInfo);
      const checkedAt = new Date().toISOString();
      results.forEach((result) => {
        jobInfo.set(nodeKey(result.site, result.path), { ...result, checkedAt });
      });
      this.jobInfo = jobInfo;
    } catch (e) {
      console.error(e);
      this.showToast(`Could not check translations: ${friendlyError(e)}`, 'negative');
    } finally {
      const checking = new Set(this.checking);
      nodes.forEach((node) => checking.delete(node.key));
      this.checking = checking;
    }
    const changed = nodes.filter((node, index) => !['translating', 'waiting'].includes(results[index]?.state));
    if (changed.length) await this.loader.refreshNodes(changed);
    return results;
  }

  async checkStatus(node) {
    const [result] = await this.checkJobs([node.key]);
    if (result?.state === 'ready') this.showToast(`${node.path} is ready to save`, 'positive');
    else if (result?.state === 'translating') this.showToast(`${node.path} is still translating`);
    else if (result?.state === 'waiting') this.showToast(`The assistant has not answered for ${node.path} yet`);
  }

  async sendToAssistantFor(node) {
    let job = structureJobOf(this.results.get(node.key));
    if (!job) {
      await this.loader.refreshNodes([node]);
      job = structureJobOf(this.results.get(node.key));
    }
    if (!job) {
      this.showToast(`${node.path} has no assistant job`, 'negative');
      return;
    }
    await this.sendToAssistant(node, job);
  }

  async sendToAssistant(node, job) {
    const text = assistantPrompt({
      org: this.org, site: node.site, path: node.path, jobId: job.jobId,
    });
    try {
      const outcome = await this.localization.sendToAssistant(text);
      if (outcome === 'sent') this.showToast('Sent to the assistant. Check the status once it is done.', 'positive');
      else if (outcome === 'copied') this.showToast('Prompt copied. Paste it into the assistant chat.');
      else this.showToast('Could not reach the assistant', 'negative');
    } catch (e) {
      this.showToast(`Could not reach the assistant: ${friendlyError(e)}`, 'negative');
    }
  }

  mapRoots() {
    const root = this.mapState.root !== 'all' && this.tree.nodes.get(this.mapState.root);
    return root ? [root] : this.tree.top;
  }

  mapLayout() {
    const deps = [this.tick, this.mapState, this.needsActionOnly, this.tree];
    if (this.mapCache && this.mapCache.deps.every((dep, index) => dep === deps[index])) {
      return this.mapCache.layout;
    }
    const layout = layoutMap(this.mapRoots(), this.results, {
      collapsed: this.mapState.collapsed,
      expanded: this.mapState.expanded,
      collapseLocales: this.mapState.collapseLocales,
      showIndependent: this.mapState.showIndependent,
      needsActionOnly: this.needsActionOnly,
    });
    this.mapCache = { deps, layout };
    return layout;
  }

  viewportSize() {
    const viewport = this.shadowRoot.querySelector('.map-viewport');
    const rect = viewport?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
  }

  patchMap(patch) {
    this.mapState = { ...this.mapState, ...patch };
  }

  bound(view) {
    return clampView(view, this.mapLayout(), this.viewportSize());
  }

  mapMatches(layout) {
    const needle = this.query.trim();
    if (!needle) return null;
    const matches = new Set();
    const context = new Set();
    layout.nodes.forEach((entry) => {
      if (!matchesQuery(entry.node, needle)) return;
      matches.add(entry.key);
      ancestors(this.tree.nodes, entry.node).forEach((node) => context.add(node.key));
    });
    return { matches, context };
  }

  centerOnFirstMatch() {
    const layout = this.mapLayout();
    const found = this.mapMatches(layout);
    if (!found?.matches.size) return;
    const entry = layout.nodes
      .filter((item) => found.matches.has(item.key))
      .sort((first, second) => first.x - second.x || first.y - second.y)[0];
    const view = this.pendingView ?? this.mapState.view ?? { x: 0, y: 0, scale: 1 };
    this.pendingView = null;
    this.patchMap({ view: this.bound(centerOn(view, entry, this.viewportSize(), layout.sizes)) });
  }

  onSearchKeydown(event) {
    if (event.key === 'Enter' && this.view === 'map') {
      event.preventDefault();
      this.centerOnFirstMatch();
    }
  }

  initMapView() {
    const size = this.viewportSize();
    if (!size.width) return;
    this.patchMap({ view: this.bound(fitWidth(this.mapLayout(), size)) });
  }

  setMapView(view) {
    this.pendingView = view;
    if (this.viewFrame) return;
    this.viewFrame = requestAnimationFrame(() => {
      const next = this.pendingView;
      this.viewFrame = null;
      this.pendingView = null;
      this.patchMap({ view: this.bound(next) });
    });
  }

  mapContext() {
    const current = () => this.pendingView ?? this.mapState.view ?? { x: 0, y: 0, scale: 1 };
    return {
      results: this.results,
      selectedKey: this.selectedKey,
      mapState: this.mapState,
      needsActionOnly: this.needsActionOnly,
      roots: this.tree.top,
      search: this.mapMatches(this.mapLayout()),
      viewport: this.viewportSize(),
      onSelect: (node) => this.select(node),
      onCollapse: (entry) => this.patchMap(
        toggleCollapse(this.mapState, entry.key, entry.collapsed),
      ),
      onRoot: (root) => this.patchMap({ root, view: null }),
      onOption: (key, value) => {
        if (key === 'needsActionOnly') this.needsActionOnly = value;
        else this.patchMap({ [key]: value });
      },
      onZoom: (factor) => {
        const size = this.viewportSize();
        this.pendingView = null;
        const center = { x: size.width / 2, y: size.height / 2 };
        this.patchMap({ view: this.bound(zoomView(current(), factor, center)) });
      },
      onFit: () => {
        this.pendingView = null;
        this.patchMap({ view: this.bound(fitView(this.mapLayout(), this.viewportSize())) });
      },
      onPointerDown: (event) => {
        if (event.button !== 0 || event.target.closest('button, select, input, a, .map-minimap')) return;
        this.drag = { x: event.clientX, y: event.clientY, view: current() };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.classList.add('dragging');
      },
      onPointerMove: (event) => {
        if (!this.drag) return;
        const { view } = this.drag;
        this.setMapView({
          ...view,
          x: view.x + event.clientX - this.drag.x,
          y: view.y + event.clientY - this.drag.y,
        });
      },
      onMinimap: (event) => {
        if (event.type === 'pointerdown') {
          if (event.button !== 0) return;
          this.miniDrag = true;
          event.currentTarget.setPointerCapture(event.pointerId);
        } else if (!this.miniDrag) return;
        if (event.type === 'pointerup' || event.type === 'pointercancel') {
          this.miniDrag = false;
          return;
        }
        event.preventDefault();
        const layout = this.mapLayout();
        const mini = minimapGeometry(layout);
        const rect = event.currentTarget.getBoundingClientRect();
        const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        this.setMapView(viewFromMinimap(point, current(), this.viewportSize(), mini));
      },
      onPointerUp: (event) => {
        if (!this.drag) return;
        this.drag = null;
        event.currentTarget.classList.remove('dragging');
      },
      onWheel: (event) => {
        event.preventDefault();
        const view = current();
        if (event.ctrlKey || event.metaKey) {
          const rect = event.currentTarget.getBoundingClientRect();
          const factor = Math.exp(-event.deltaY * 0.01);
          this.setMapView(zoomView(view, factor, {
            x: event.clientX - rect.left, y: event.clientY - rect.top,
          }));
          return;
        }
        this.setMapView({ ...view, x: view.x - event.deltaX, y: view.y - event.deltaY });
      },
    };
  }

  renderHeader() {
    return html`
      <header class="app-header">
        <div class="title-group">
          <h1>Multi-site Management</h1>
          <p class="app-context">
            <span>${this.org}</span><span aria-hidden="true">/</span><strong>${this.site}</strong>
            ${this.mode === 'mock' ? html`<span class="badge informative">Mock data</span>` : nothing}
          </p>
        </div>
        <button type="button" class="btn" ?disabled=${this.phase === 'loading'} @click=${() => this.load()}>Refresh</button>
      </header>
      ${this.notice ? html`<p class="app-notice">${this.notice}</p>` : nothing}`;
  }

  renderBanner(counts) {
    const total = this.tree.nodes.size;
    const checking = counts.loaded < total;
    if (!counts.needsAction && !checking) return nothing;
    return html`
      <section class="banner ${counts.needsAction ? 'notice' : ''}" aria-label="Needs action">
        ${counts.needsAction ? html`<span class="banner-icon" aria-hidden="true">!</span>` : html`<span class="spinner"></span>`}
        <p class="banner-text">
          ${counts.needsAction ? html`<span><strong>${counts.needsAction}</strong> ${counts.needsAction === 1 ? 'page needs' : 'pages need'} action</span>` : nothing}
          ${checking ? html`<span class="banner-progress" role="status">Checking status ${counts.loaded} of ${total}…</span>` : nothing}
        </p>
        ${counts.needsAction ? html`
          <button type="button" class="btn ${this.needsActionOnly ? '' : 'notice-btn'}" aria-pressed=${String(this.needsActionOnly)}
            @click=${() => { this.needsActionOnly = !this.needsActionOnly; }}>
            ${this.needsActionOnly ? 'Show all pages' : 'Show pages needing action'}
          </button>` : nothing}
      </section>`;
  }

  renderCards(counts) {
    return html`
      <div class="cards" role="group" aria-label="Filter by page type">
        ${CARDS.map((card) => html`
          <button type="button" class="card ${this.type === card.type ? 'active' : ''}"
            aria-pressed=${String(this.type === card.type)}
            @click=${() => { this.type = card.type; }}>
            <span class="card-count">${counts[card.type]}</span>
            <span class="card-label">${card.label}</span>
          </button>`)}
      </div>`;
  }

  renderToolbar() {
    return html`
      <div class="toolbar">
        <label class="search">
          <span class="visually-hidden">Search pages</span>
          <input type="search" placeholder="Search pages, paths or languages" .value=${this.query}
            @input=${(event) => { this.query = event.target.value; }}
            @keydown=${(event) => this.onSearchKeydown(event)}>
        </label>
        <div class="segmented" role="group" aria-label="View">
          ${['tree', 'map'].map((view) => html`
            <button type="button" aria-pressed=${String(this.view === view)}
              @click=${() => { this.view = view; }}>${view === 'tree' ? 'Tree' : 'Map'}</button>`)}
        </div>
        ${this.filtering() ? html`
          <button type="button" class="btn quiet" @click=${() => this.clearFilters()}>Clear filters</button>` : nothing}
        <span class="spacer"></span>
        <div class="segmented" role="group" aria-label="Location kind">
          ${KINDS.map((entry) => html`
            <button type="button" aria-pressed=${String(this.kind === entry.kind)}
              @click=${() => { this.kind = entry.kind; }}>${entry.label}</button>`)}
        </div>
      </div>`;
  }

  clearFilters() {
    this.query = '';
    this.needsActionOnly = false;
    this.kind = 'all';
    this.type = 'all';
  }

  renderSelectionBar() {
    const count = this.picked.size;
    return html`
      <div class="selection-bar ${count ? 'active' : ''}" role="region" aria-label="Selection">
        <span>${count ? html`<strong>${count}</strong> source page${count === 1 ? '' : 's'} selected` : 'Select source pages to update or create their targets in one rollout.'}</span>
        ${count ? html`<button type="button" class="btn quiet small" @click=${() => { this.picked = new Set(); }}>Clear</button>` : nothing}
        <span class="spacer"></span>
        ${renderFolderMenu(this.folderList(), {
    picked: this.picked,
    open: this.folderMenuOpen,
    filtering: this.filtering(),
    onOpen: () => { this.folderMenuOpen = !this.folderMenuOpen; },
    onClose: () => { this.folderMenuOpen = false; },
    onToggle: (folder, checked) => this.pickFolder(folder, checked),
  })}
        <button type="button" class="btn accent" ?disabled=${!count} @click=${() => this.openPickedDrawer()}>Update / Create…</button>
      </div>`;
  }

  renderWorkspace() {
    const { rows, matches } = this.visibleRows();
    if (!rows.some((row) => row.node.key === this.focusKey) && rows[0]) {
      this.focusKey = rows[0].node.key;
    }
    const selected = this.selectedKey ? this.tree.nodes.get(this.selectedKey) : null;
    const ctx = {
      results: this.results,
      errors: this.loader.errors,
      refreshing: this.loader.refreshing,
      busy: this.busy,
      selectedKey: this.selectedKey,
      focusKey: this.focusKey,
      rootSite: this.site,
      org: this.org,
      matches,
      confirm: this.confirm,
      publishState: this.localization.publishState,
      emptyMessage: this.filtering() ? 'No pages match these filters.' : 'No pages found.',
      attention: selected ? attentionList(selected, this.results) : [],
      onToggle: (node) => this.toggle(node),
      onRecheck: (node) => this.recheck(node),
      onOpenEditor: (node) => this.awaitReturn(node),
      onSelect: (node, reveal) => this.select(node, reveal),
      onNext: (node, step) => this.runNext(node, step),
      onAction: (node, button) => this.performAction(node, button),
      onPublish: (node, cascade) => this.publish(node, cascade),
      onConfirm: (confirm) => { this.confirm = confirm; },
      onKeydown: (event) => this.handleKeydown(event, rows),
      picked: this.picked,
      onPick: (node, checked) => this.pick(node, checked),
      onPickAll: (nodes, checked) => this.pickAll(nodes, checked),
      jobInfo: this.jobInfo,
      checking: this.checking,
      onCheckStatus: this.localization.checkJobs ? (node) => this.checkStatus(node) : null,
      onSendToAssistant: this.localization.sendToAssistant
        ? (node, job) => this.sendToAssistant(node, job) : null,
      onOpenDrawer: this.localization.propagate ? (node) => this.openDrawerFor(node) : null,
    };
    let main;
    if (this.view === 'map') {
      const layout = this.mapLayout();
      this.visibleKeys = layout.nodes.map((entry) => entry.key);
      main = renderMapView(layout, this.mapContext());
    } else {
      this.visibleKeys = rows.map((row) => row.node.key);
      main = html`<section class="table-wrap" aria-label="Tree view">${renderTreeTable(rows, ctx)}</section>`;
    }
    return html`
      ${this.view === 'tree' ? this.renderSelectionBar() : nothing}
      <div class="workspace">
        ${main}
        <aside class="detail" aria-label="Page details">${renderDetailPanel(selected, ctx)}</aside>
      </div>`;
  }

  renderTabs() {
    const active = this.rollouts.filter((run) => needsMe(run, this.rolloutBusy.has(run.id))).length;
    return html`
      <nav class="tabs" aria-label="Sections">
        ${[['pages', 'Pages'], ['rollouts', 'Rollouts'], ['config', 'Configuration']].map(([tab, label]) => html`
          <button type="button" class="tab ${this.tab === tab ? 'active' : ''}" aria-current=${this.tab === tab ? 'page' : 'false'}
            @click=${() => this.showTab(tab)}>${label}
            ${tab === 'rollouts' && (active || this.starting) ? html`<span class="count-pill">${active + (this.starting ? 1 : 0)}</span>` : nothing}
          </button>`)}
      </nav>`;
  }

  renderBody() {
    if (this.tab === 'config' && this.phase !== 'loading') return this.renderConfigTab();
    if (this.phase === 'error') {
      return html`<div class="state error-text" role="alert">Could not load: ${this.error}</div>`;
    }
    if (this.phase === 'loading') {
      return html`<div class="state"><span class="spinner"></span> Loading locations and pages…</div>`;
    }
    if (this.phase === 'empty') {
      return html`<div class="state">No localization locations are configured for <strong>${this.site}</strong>.
        ${this.localization.config ? html`<p><button type="button" class="btn accent" @click=${() => this.showTab('config')}>Configure locations</button></p>` : nothing}</div>`;
    }
    if (this.tab === 'rollouts') {
      return html`${this.renderTabs()}${renderRolloutsView(this.rolloutsContext())}`;
    }
    const counts = countPages(this.tree, this.results, this.kind);
    return html`
      ${this.renderTabs()}
      ${this.renderBanner(counts)}
      ${this.renderCards(counts)}
      ${this.renderToolbar()}
      ${this.renderWorkspace()}`;
  }

  render() {
    return html`
      ${this.renderHeader()}
      ${this.renderBody()}
      ${this.drawer ? renderActionDrawer(this.drawer, this.drawerContext()) : nothing}
      <div class="toast-region" role="status" aria-live="polite">
        ${this.toast ? html`<div class="toast ${this.toast.tone}">${this.toast.message}
          <button type="button" class="toast-close" aria-label="Dismiss" @click=${() => { this.toast = null; }}>×</button></div>` : nothing}
      </div>`;
  }
}

customElements.define('msm-next-app', MsmNextApp);
defineSitePicker({ styles, setupGuide: SETUP_GUIDE });

const timeout = (ms) => new Promise((resolve) => { setTimeout(() => resolve(null), ms); });

async function resolveSetup() {
  const params = new URLSearchParams(window.location.search);
  const mockSetup = (notice) => ({
    mode: 'mock',
    org: MOCK_ORG,
    site: MOCK_SITE,
    localization: createMockLocalization(),
    notice,
  });
  if (params.get('mock') === '1') return mockSetup();
  if (window.self === window.top) return mockSetup('Not running inside DA, so this shows mock data. Open the app from da.live to see real content.');
  const sdk = await Promise.race([DA_SDK, timeout(SDK_TIMEOUT)]);
  if (!sdk?.actions?.daFetch) return mockSetup('DA did not respond, so this shows mock data.');
  const fromHash = parseSite(window.location.hash);
  const org = params.get('org') || fromHash?.org;
  const site = params.get('site') || fromHash?.site;
  if (!org || !site) return { mode: 'pick' };
  const { default: createRealLocalization } = await import('./data/real-localization.js');
  const translateDelay = Number(params.get('translateDelay')) || 0;
  const localization = await createRealLocalization({ org, actions: sdk.actions, translateDelay });
  return {
    mode: 'real',
    org,
    site,
    localization,
    notice: localization.translationError
      ? `Translation is unavailable: ${localization.translationError}`
      : undefined,
  };
}

let current = null;
let mountId = 0;

async function mount() {
  mountId += 1;
  const id = mountId;
  const setup = await resolveSetup();
  if (id !== mountId) return;
  current = setup;
  if (setup.mode === 'pick') {
    const picker = document.createElement('msm-next-site-picker');
    picker.addEventListener('pick', ({ detail }) => { window.location.hash = siteHash(detail); });
    document.body.replaceChildren(picker);
    return;
  }
  const app = document.createElement('msm-next-app');
  Object.assign(app, setup);
  document.body.replaceChildren(app);
}

window.addEventListener('hashchange', () => {
  if (current?.mode === 'mock') return;
  const next = parseSite(window.location.hash);
  if (next && next.org === current?.org && next.site === current?.site) {
    mountId += 1;
    return;
  }
  mount();
});

mount();
