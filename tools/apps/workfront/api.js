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
/* global globalThis */
import loadConfig from './config.js';
import {
  addPageLink, conflictingFields, isLinkedToPage, pageKey, parsePageUrl, taskCapabilities,
  taskDraft, taskUpdates,
} from './model.js';

const API_VERSION = 'v21.0';
const COMMON_FIELDS = 'ID,referenceNumber,name,description,status,plannedCompletionDate,URL,notes:noteText,notes:owner:name,notes:entryDate';
const PROJECT_FIELDS = `${COMMON_FIELDS},ownerID,projectUsers:userID`;
const TASK_FIELDS = `${COMMON_FIELDS},projectID,assignedToID,assignments:assignedToID,assignments:roleID,priority,percentComplete,enteredByID,enteredBy:name,lastUpdateDate`;
const USER_FIELDS = 'ID,name,roleID,userRoles:roleID';
const CURRENT_USER_FIELDS = `${USER_FIELDS},licenseType,accessLevel:accessLevelPermissions:*`;
const PAGE_SIZE = 100;

export class WorkfrontError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'WorkfrontError';
    this.status = options.status;
    this.uncertain = options.uncertain || false;
  }
}

function normalize(raw, type, origin) {
  if (!raw?.ID || typeof raw.name !== 'string') {
    throw new WorkfrontError('Workfront returned an incomplete item.');
  }
  const link = parsePageUrl(raw.URL);
  const statuses = {
    CUR: 'In progress', INP: 'In progress', NEW: 'Not started', PLN: 'Planning', CPL: 'Complete', ONH: 'On hold',
  };
  return {
    id: raw.ID,
    type,
    reference: raw.referenceNumber ? `${type === 'project' ? 'PRJ' : 'TSK'}-${raw.referenceNumber}` : raw.ID,
    name: raw.name,
    description: raw.description || '',
    url: `${origin}/${type}/${encodeURIComponent(raw.ID)}/overview`,
    status: statuses[raw.status] || raw.status || '',
    statusCode: raw.status || '',
    dueDate: raw.plannedCompletionDate || null,
    priority: raw.priority ?? 2,
    percentComplete: raw.percentComplete ?? 0,
    requesterId: raw.enteredByID,
    requesterName: raw.enteredBy?.name || '',
    lastUpdateDate: raw.lastUpdateDate || null,
    projectId: raw.projectID,
    ownerId: raw.ownerID,
    memberIds: [...new Set([
      raw.ownerID, ...(raw.projectUsers || []).map((entry) => entry.userID),
    ].filter(Boolean))],
    assigneeIds: [...new Set([
      raw.assignedToID, ...(raw.assignments || []).map((entry) => entry.assignedToID),
    ].filter(Boolean))],
    // Role-only assignments: a job role is assigned but no specific user has been picked yet.
    roleIds: [...new Set((raw.assignments || [])
      .filter((entry) => !entry.assignedToID).map((entry) => entry.roleID).filter(Boolean))],
    pageUrl: typeof raw.URL === 'string' ? raw.URL.trim() : '',
    siteIds: link ? [link.siteId] : [],
    pageLinks: link?.path ? [link] : [],
    notes: (raw.notes || []).map((note) => ({
      text: note.noteText || '',
      author: note.owner?.name || '',
      date: note.entryDate || null,
    })),
  };
}

export function createWorkfrontClient({
  workfrontOrigin, proxyOrigin, getToken = () => '', fetchImpl = globalThis.fetch,
}) {
  let origin;
  try {
    const url = new URL(workfrontOrigin);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.workfront.com') || url.username || url.password) {
      throw new Error('Invalid origin');
    }
    origin = url.origin;
  } catch {
    throw new WorkfrontError('Configure a valid HTTPS Workfront origin.');
  }
  let apiBase = origin;
  if (proxyOrigin) {
    try {
      const url = new URL(proxyOrigin);
      const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
      const credentials = url.username || url.password;
      if ((url.protocol !== 'https:' && !local) || credentials || url.search || url.hash) {
        throw new Error('Invalid proxy');
      }
      // Keep the path so an Adobe I/O Runtime action URL can be used as the proxy.
      apiBase = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    } catch {
      throw new WorkfrontError('Configure a valid HTTPS Workfront proxy URL.');
    }
  }
  const base = `${apiBase}/attask/api/${API_VERSION}`;
  const pendingLinks = new Map();
  let mentionTargets;

  async function request(resource, parameters = {}, method = 'GET') {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const params = new URLSearchParams(parameters);
    const writing = method !== 'GET';
    try {
      const token = getToken();
      if (!token) throw new WorkfrontError('The Experience Workspace Workfront token is unavailable. Reopen the plugin and retry.');
      const response = await fetchImpl(`${base}/${resource}${writing ? '' : `?${params}`}`, {
        method,
        credentials: 'omit',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(proxyOrigin ? { 'X-Workfront-Origin': origin } : {}),
          ...(writing ? { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' } : {}),
        },
        body: writing ? params : undefined,
      });
      if (response.status === 401) throw new WorkfrontError('Workfront rejected the Experience Workspace token. Check that this token has access to the configured Workfront tenant.', { status: 401 });
      if (response.status === 403) throw new WorkfrontError('You do not have permission to perform this Workfront action.', { status: 403 });
      if (!response.ok) {
        const detail = await response.json().then((body) => body?.error?.message, () => '');
        throw new WorkfrontError(`Workfront could not complete the request (${response.status})${detail ? `: ${detail}` : '.'}`, { status: response.status, uncertain: writing && response.status >= 500 });
      }
      const payload = await response.json();
      if (payload.error) throw new WorkfrontError(payload.error.message || 'Workfront rejected the request.');
      return Object.hasOwn(payload, 'data') ? payload.data : payload;
    } catch (error) {
      if (error instanceof WorkfrontError) throw error;
      throw new WorkfrontError(writing
        ? 'The write could not be confirmed. Check Workfront before trying again.'
        : 'Workfront could not be reached. Check your connection and retry.', { uncertain: writing });
    } finally {
      clearTimeout(timeout);
    }
  }

  async function readAll(resource, fields) {
    const records = [];
    const seen = new Set();
    for (let offset = 0; ; offset += PAGE_SIZE) {
      // Pages must be processed sequentially to detect repeated results.
      // eslint-disable-next-line no-await-in-loop
      const batch = await request(`${resource}/search`, {
        fields, $$LIMIT: PAGE_SIZE, $$FIRST: offset, ID_Sort: 'asc',
      });
      if (!Array.isArray(batch)) throw new WorkfrontError('Workfront returned an invalid result list.');
      if (batch.length && batch.every((entry) => seen.has(entry.ID))) {
        throw new WorkfrontError('Workfront is not advancing through result pages.');
      }
      batch.forEach((entry) => {
        if (!seen.has(entry.ID)) records.push(entry);
        seen.add(entry.ID);
      });
      if (batch.length < PAGE_SIZE) return records;
    }
  }

  async function readTask(taskId) {
    const raw = await request(`task/${encodeURIComponent(taskId)}`, { fields: TASK_FIELDS });
    return normalize(raw, 'task', origin);
  }

  async function loadMentionTargets() {
    if (mentionTargets) return mentionTargets;
    const [users, groups] = await Promise.all([
      readAll('user', 'ID,name,homeGroupID,userGroups:groupID'),
      readAll('group', 'ID,name'),
    ]);
    if ([...users, ...groups].some((entry) => !entry.ID || typeof entry.name !== 'string')) {
      throw new WorkfrontError('Workfront returned an incomplete mention directory.');
    }
    mentionTargets = [
      ...users.map((user) => ({ id: user.ID, name: user.name, type: 'user' })),
      ...groups.map((group) => ({
        id: group.ID,
        name: group.name,
        type: 'group',
        memberIds: users.filter((user) => user.homeGroupID === group.ID
          || (user.userGroups || []).some((membership) => membership.groupID === group.ID))
          .map((user) => user.ID),
      })),
    ].sort((first, second) => first.name.localeCompare(second.name)
      || first.type.localeCompare(second.type));
    return mentionTargets;
  }

  // Workfront has no conditional writes, so these checks narrow, but cannot close, the race window.
  async function verifyLink(taskId, page) {
    let verified;
    try {
      verified = await readTask(taskId);
    } catch {
      throw new WorkfrontError('The page link was saved but could not be verified. Refresh and check Workfront before making further changes.', { uncertain: true });
    }
    if (!isLinkedToPage(verified, page)) {
      throw new WorkfrontError(`Someone else changed the link of "${verified.name}" at the same time${verified.pageUrl ? ` to ${verified.pageUrl}` : ''}. Refresh and check Workfront.`, { uncertain: true });
    }
  }

  async function writeTask(taskId, updates) {
    const raw = await request(`task/${encodeURIComponent(taskId)}`, {
      ...updates, fields: TASK_FIELDS,
    }, 'PUT');
    try {
      return normalize(raw, 'task', origin);
    } catch {
      throw new WorkfrontError('The task may have changed, but its response was incomplete. Refresh and check Workfront before trying again.', { uncertain: true });
    }
  }

  return {
    mode: 'live',
    origin,
    loadMentionTargets,
    async load() {
      mentionTargets = null;
      const [currentUsers, projects, tasks, users] = await Promise.all([
        request('user/search', { ID: '$$USER.ID', fields: CURRENT_USER_FIELDS }),
        readAll('project', PROJECT_FIELDS),
        readAll('task', TASK_FIELDS),
        readAll('user', USER_FIELDS),
      ]);
      const currentUser = Array.isArray(currentUsers) ? currentUsers[0] : null;
      if (!currentUser?.ID) throw new WorkfrontError('Workfront did not identify the current user.');
      const people = new Map(users.map((user) => [user.ID, user]));
      people.set(currentUser.ID, currentUser);
      return {
        userId: currentUser.ID,
        capabilities: taskCapabilities(currentUser),
        projects: projects.map((raw) => normalize(raw, 'project', origin)),
        tasks: tasks.map((raw) => normalize(raw, 'task', origin)),
        users: [...people.values()].map((user) => ({
          id: user.ID,
          name: user.name,
          roleIds: [...new Set([
            user.roleID, ...(user.userRoles || []).map((entry) => entry.roleID),
          ].filter(Boolean))],
        })).sort((first, second) => first.name.localeCompare(second.name)),
      };
    },
    linkPage(taskId, page) {
      const key = `${taskId}:${pageKey(page)}`;
      if (pendingLinks.has(key)) return pendingLinks.get(key);
      const operation = (async () => {
        const latest = await readTask(taskId);
        const result = addPageLink(latest, page);
        if (!result.added) return result;
        await request(`task/${encodeURIComponent(taskId)}`, { URL: result.item.pageUrl }, 'PUT');
        await verifyLink(taskId, page);
        return result;
      })().finally(() => pendingLinks.delete(key));
      pendingLinks.set(key, operation);
      return operation;
    },
    async updateTask(task, values) {
      const updates = taskUpdates(task, values);
      if (!Object.keys(updates).length) return task;
      const conflicts = conflictingFields(task, await readTask(task.id), updates);
      if (conflicts.length) {
        throw new WorkfrontError(`Someone else changed the ${conflicts.join(', ')} of "${task.name}" in Workfront. Your changes were not saved. Refresh to load the latest values, then edit again.`);
      }
      return writeTask(task.id, updates);
    },
    completeTask(taskId) {
      return writeTask(taskId, { status: 'CPL', percentComplete: 100 });
    },
    async addNote(taskId, text, mentions = []) {
      if (!text.trim()) throw new WorkfrontError('Enter an update before posting.');
      const recipients = new Set();
      if (mentions.length) {
        const directory = await loadMentionTargets();
        mentions.forEach((mention) => {
          const target = directory.find((entry) => entry.id === mention.id
            && entry.type === mention.type);
          if (!target) throw new WorkfrontError('A mentioned user or group is no longer available. Refresh and select the mention again.');
          if (target.type === 'group' && !target.memberIds.length) {
            throw new WorkfrontError(`The group "${target.name}" has no accessible members. Remove its mention before posting.`);
          }
          (target.type === 'group' ? target.memberIds : [target.id])
            .forEach((userId) => recipients.add(userId));
        });
      }
      const values = { noteObjCode: 'TASK', objID: taskId, noteText: text.trim() };
      const updates = recipients.size ? {
        updates: JSON.stringify({
          ...values,
          tags: [...recipients].map((userId) => ({
            objID: userId, objObjCode: 'USER', userID: userId,
          })),
        }),
      } : values;
      const raw = await request('note', {
        ...updates,
        fields: 'ID,noteText,owner:name,entryDate',
      }, 'POST');
      if (!raw?.ID || typeof raw.noteText !== 'string') {
        throw new WorkfrontError('The update may have been posted, but its response was incomplete. Refresh and check Workfront before posting again.', { uncertain: true });
      }
      return { text: raw.noteText, author: raw.owner?.name || '', date: raw.entryDate || null };
    },
    async createTask(values, page) {
      const draft = taskDraft(values, page);
      const raw = await request('task', {
        name: draft.name,
        projectID: draft.projectId,
        description: draft.description,
        URL: draft.pageUrl,
        priority: draft.priority,
        ...(draft.dueDate ? { plannedCompletionDate: draft.dueDate } : {}),
        ...(draft.assigneeIds.length ? { assignedToID: draft.assigneeIds[0] } : {}),
        fields: TASK_FIELDS,
      }, 'POST');
      try {
        return normalize(raw, 'task', origin);
      } catch {
        throw new WorkfrontError('The task may have been created, but its response was incomplete. Check Workfront before trying again.', { uncertain: true });
      }
    },
  };
}

export async function connectWorkfront(host, search = '') {
  if (new URLSearchParams(search).has('demo')) {
    const { createDemoClient, DEMO_CONTEXT } = await import('./demo.js');
    const context = host.context || { ...DEMO_CONTEXT };
    return { client: createDemoClient(context), context };
  }
  if (!host.embedded || !host.context) {
    throw new Error('Open Workfront from the Experience Workspace editor to load page context.');
  }
  const config = await loadConfig(host.context.siteId, host.actions?.daFetch);
  return {
    client: createWorkfrontClient({ ...config, getToken: () => host.getToken() }),
    context: host.context,
  };
}
