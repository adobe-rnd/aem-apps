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

export function mentionQuery(text, caret, mentions = []) {
  if (mentions.some((mention) => caret > mention.start && caret <= mention.end)) return null;
  const match = text.slice(0, caret).match(/(?:^|[\s([{])@([^@\n\r]{0,80})$/);
  if (!match) return null;
  const start = caret - match[1].length - 1;
  return mentions.some((mention) => mention.start === start)
    ? null : { start, end: caret, query: match[1] };
}

export function editMentions(previous, text, mentions) {
  let start = 0;
  while (start < previous.length && start < text.length && previous[start] === text[start]) {
    start += 1;
  }
  let end = previous.length;
  let newEnd = text.length;
  while (end > start && newEnd > start && previous[end - 1] === text[newEnd - 1]) {
    end -= 1;
    newEnd -= 1;
  }
  const shift = newEnd - end;
  return mentions.flatMap((mention) => {
    if (mention.end <= start) return [mention];
    if (mention.start >= end) {
      return [{ ...mention, start: mention.start + shift, end: mention.end + shift }];
    }
    return [];
  }).filter((mention) => text.slice(mention.start, mention.end) === `@${mention.name}`
    && (!text[mention.start - 1] || /[\s([{]/.test(text[mention.start - 1]))
    && (!text[mention.end] || /[\s.,!?;:)\]}]/.test(text[mention.end])));
}

export function insertMention(draft, query, target) {
  const label = `@${target.name}`;
  const text = `${draft.text.slice(0, query.start)}${label} ${draft.text.slice(query.end)}`;
  const mentions = editMentions(draft.text, text, draft.mentions);
  mentions.push({
    id: target.id,
    type: target.type,
    name: target.name,
    start: query.start,
    end: query.start + label.length,
  });
  return { text, mentions, caret: query.start + label.length + 1 };
}

function caretRect(input) {
  // A textarea does not expose caret geometry, so mirror its text layout.
  const style = getComputedStyle(input);
  const mirror = document.createElement('div');
  [
    'boxSizing', 'width', 'padding', 'borderWidth', 'borderStyle', 'fontFamily',
    'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textAlign',
    'textIndent', 'textTransform', 'tabSize', 'direction', 'wordBreak', 'overflowWrap',
  ].forEach((property) => { mirror.style[property] = style[property]; });
  Object.assign(mirror.style, {
    position: 'fixed',
    inset: '0 auto auto 0',
    visibility: 'hidden',
    whiteSpace: input.wrap === 'off' ? 'pre' : 'pre-wrap',
    pointerEvents: 'none',
  });
  mirror.textContent = input.value.slice(0, input.selectionStart);
  const marker = document.createElement('span');
  marker.textContent = input.value.slice(input.selectionStart) || '.';
  mirror.append(marker);
  input.parentElement.append(mirror);
  const markerBox = marker.getClientRects()[0];
  const box = input.getBoundingClientRect();
  const result = {
    left: box.left + markerBox.left - input.scrollLeft,
    top: box.top + markerBox.top - input.scrollTop,
    bottom: box.top + markerBox.bottom - input.scrollTop,
  };
  mirror.remove();
  return result;
}

export function attachMentionPicker(input, {
  draft, loadTargets, saveDraft, id,
}) {
  let current = { text: draft.text, mentions: [...draft.mentions] };
  let targets = null;
  let loading = false;
  let error = '';
  let dismissed = false;
  let composing = false;
  let active = 0;
  let choices = [];
  const picker = document.createElement('div');
  picker.className = 'mention-picker';
  const list = document.createElement('div');
  list.id = `${id}-options`;
  list.className = 'mention-options';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Workfront users and groups');
  list.setAttribute('popover', 'manual');
  list.hidden = true;
  const status = document.createElement('p');
  status.className = 'mention-status';
  status.setAttribute('role', 'status');
  const recipients = document.createElement('p');
  recipients.className = 'mention-recipients';
  picker.append(list, status, recipients);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-multiline', 'true');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-haspopup', 'listbox');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  let stopPositioning = () => {};
  const close = () => {
    stopPositioning();
    if (list.matches(':popover-open')) list.hidePopover();
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const position = () => {
    if (!input.isConnected || !list.isConnected) {
      close();
      return;
    }
    const caret = caretRect(input);
    const inputBox = input.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0;
    const top = viewport?.offsetTop || 0;
    const width = viewport?.width || window.innerWidth;
    const height = viewport?.height || window.innerHeight;
    if (caret.bottom < Math.max(inputBox.top, top)
      || caret.top > Math.min(inputBox.bottom, top + height)) {
      close();
      return;
    }
    const popupWidth = Math.min(360, width - 16);
    list.style.width = `${popupWidth}px`;
    const below = Math.max(0, top + height - caret.bottom - 12);
    const above = Math.max(0, caret.top - top - 12);
    const placeBelow = below >= Math.min(240, list.scrollHeight) || below >= above;
    const popupHeight = Math.min(240, list.scrollHeight, placeBelow ? below : above);
    list.style.maxHeight = `${popupHeight}px`;
    list.style.left = `${Math.max(left + 8, Math.min(caret.left, left + width - popupWidth - 8))}px`;
    list.style.top = `${placeBelow ? caret.bottom + 4 : caret.top - popupHeight - 4}px`;
  };
  const startPositioning = () => {
    stopPositioning();
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener('scroll', (event) => {
      if (event.target !== input && !list.contains(event.target)) position();
    }, { capture: true, signal });
    window.addEventListener('resize', position, { signal });
    window.visualViewport?.addEventListener('resize', position, { signal });
    window.visualViewport?.addEventListener('scroll', position, { signal });
    const observer = new MutationObserver(() => {
      if (!input.isConnected || !list.isConnected) close();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const resizeObserver = new ResizeObserver(position);
    resizeObserver.observe(input);
    stopPositioning = () => {
      controller.abort();
      observer.disconnect();
      resizeObserver.disconnect();
    };
  };
  const query = () => (composing || dismissed || input.selectionStart !== input.selectionEnd
    ? null : mentionQuery(input.value, input.selectionStart, current.mentions));
  const choose = (target) => {
    const match = query();
    if (!match) return;
    const result = insertMention(current, match, target);
    current = { text: result.text, mentions: result.mentions };
    input.value = current.text;
    input.focus();
    input.setSelectionRange(result.caret, result.caret);
    saveDraft(current);
    dismissed = true;
    // eslint-disable-next-line no-use-before-define
    render();
  };
  const render = () => {
    const match = document.activeElement === input && !input.disabled ? query() : null;
    const search = match?.query.trim().toLocaleLowerCase();
    choices = match && targets
      ? targets.filter((target) => target.name.toLocaleLowerCase().includes(search)) : [];
    active = Math.min(active, Math.max(0, choices.length - 1));
    list.replaceChildren();
    choices.forEach((target, index) => {
      const option = document.createElement('div');
      option.id = `${id}-option-${index}`;
      option.className = 'mention-option';
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === active));
      const name = document.createElement('span');
      name.textContent = target.name;
      const type = document.createElement('span');
      type.className = 'mention-type';
      type.textContent = target.type === 'group' ? 'Group (all accessible members)' : 'User';
      option.append(name, type);
      option.addEventListener('pointerdown', (event) => event.preventDefault());
      option.addEventListener('click', () => choose(target));
      list.append(option);
    });
    if (choices.length && list.isConnected) {
      list.hidden = false;
      if (!list.matches(':popover-open')) list.showPopover();
      position();
      if (!list.hidden) {
        startPositioning();
        input.setAttribute('aria-expanded', 'true');
        input.setAttribute('aria-activedescendant', `${id}-option-${active}`);
        const option = list.children[active];
        if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
        else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
          list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
        }
      }
    } else close();
    status.textContent = '';
    if (match) {
      if (error) status.textContent = `${error} Type @ again to retry loading mentions.`;
      else if (loading) status.textContent = 'Loading Workfront users and groups...';
      else if (targets && !choices.length) status.textContent = 'No matching users or groups.';
    }
    recipients.textContent = current.mentions.length
      ? `Will notify: ${[...new Set(current.mentions.map((mention) => `${mention.name}${mention.type === 'group' ? ' (all accessible group members)' : ''}`))].join(', ')}`
      : '';
  };
  const refresh = async () => {
    render();
    if (!query() || targets || loading) return;
    loading = true;
    error = '';
    render();
    try {
      targets = await loadTargets();
    } catch (failure) {
      error = failure.message;
    } finally {
      loading = false;
      render();
    }
  };
  input.addEventListener('input', () => {
    current = {
      text: input.value, mentions: editMentions(current.text, input.value, current.mentions),
    };
    saveDraft(current);
    dismissed = false;
    active = 0;
    refresh();
  });
  ['click', 'keyup', 'focus'].forEach((eventName) => input.addEventListener(eventName, (event) => {
    if (eventName === 'keyup' && !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    dismissed = false;
    refresh();
  }));
  input.addEventListener('blur', render);
  input.addEventListener('scroll', render);
  input.addEventListener('compositionstart', () => { composing = true; render(); });
  input.addEventListener('compositionend', () => { composing = false; refresh(); });
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && query()) {
      event.preventDefault();
      event.stopPropagation();
      dismissed = true;
      render();
    } else if (!list.hidden && choices.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Enter') choose(choices[active]);
      else {
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        render();
      }
    } else if (event.key === 'Tab') {
      dismissed = true;
      render();
    }
  });
  render();
  return picker;
}
