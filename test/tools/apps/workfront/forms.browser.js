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
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const find = (selector) => document.querySelector(selector);
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const enter = (selector, value) => {
  const control = find(selector);
  control.value = value;
  control.dispatchEvent(new Event('input', { bubbles: true }));
  return control;
};
const checkError = (control) => {
  const error = document.getElementById(`${control.id}-error`);
  assert(control.getAttribute('aria-invalid') === 'true', `${control.id}: missing invalid state`);
  assert(control.getAttribute('aria-describedby')?.split(/\s+/).includes(error?.id), `${control.id}: missing error association`);
  assert(error?.textContent.trim(), `${control.id}: missing error text`);
  assert(!control.labels[0]?.contains(error), `${control.id}: error text is part of the field label`);
  assert(document.activeElement === control, `${control.id}: invalid field not focused`);
};
const checkClear = (control) => {
  assert(!control.hasAttribute('aria-invalid'), `${control.id}: invalid state not cleared`);
  assert(!document.getElementById(`${control.id}-error`), `${control.id}: error not cleared`);
};

export default async function runFormTests() {
  assert(new URLSearchParams(window.location.search).has('demo'), 'Run only in demo mode.');
  assert(!find('#new-task').disabled, 'Wait for demo data to load.');
  const results = [];
  find('#new-task').click();
  const name = enter('#task-name', '   ');
  find('#create-form').requestSubmit();
  checkError(name);
  assert(find('#create-error').hidden, 'Field validation became a request error.');
  name.setAttribute('aria-describedby', `${name.id}-error task-page`);
  enter('#task-name', 'Accessible form regression');
  checkClear(name);
  assert(name.getAttribute('aria-describedby') === 'task-page', 'Unrelated description was removed.');
  name.removeAttribute('aria-describedby');
  results.push('PASS create: whitespace name is associated, focused, and cleared on correction');

  enter('#task-name', '');
  find('#create-form').requestSubmit();
  checkError(name);
  find('[data-close="create-dialog"]').click();
  find('#new-task').click();
  checkClear(name);
  assert(!name.hasAttribute('aria-describedby'), 'Reopening retained an error association.');
  results.push('PASS create: required name errors reset when reopened');

  enter('#task-name', 'Accessible form regression');
  find('#create-form').requestSubmit();
  await tick();
  assert(!find('#create-dialog').open, 'Valid creation did not close the dialog.');
  const toast = document.querySelector('nx-toast');
  await toast?.updateComplete;
  assert(toast?.shadowRoot.querySelector('[role="status"]')?.textContent.includes('demo only'), 'Missing shared success notification.');
  toast.shadowRoot.querySelector('button').click();
  assert(!toast.isConnected, 'Shared toast could not be dismissed.');
  results.push('PASS create: valid submission succeeds with a dismissible shared demo notification');

  const edit = [...document.querySelectorAll('button')].find((control) => control.textContent.trim() === 'Edit task');
  assert(edit, 'Created task has no edit action.');
  edit.click();
  const editName = enter('#edit-name', '   ');
  find('#edit-form').requestSubmit();
  checkError(editName);
  assert(find('#edit-error').hidden, 'Edit validation became a request error.');
  enter('#edit-name', 'Corrected form regression');
  checkClear(editName);
  const progress = enter('#edit-progress', '101');
  find('#edit-form').requestSubmit();
  checkError(progress);
  enter('#edit-progress', '50');
  checkClear(progress);
  results.push('PASS edit: name and progress errors are associated and clear when corrected');

  enter('#edit-name', ' ');
  find('#edit-form').requestSubmit();
  checkError(editName);
  find('[data-close="edit-dialog"]').click();
  edit.click();
  checkClear(editName);
  assert(!editName.hasAttribute('aria-describedby'), 'Reopening edit retained an error association.');
  enter('#edit-name', 'Corrected form regression');
  find('#edit-form').requestSubmit();
  await tick();
  assert(!find('#edit-dialog').open, 'Valid edit did not close the dialog.');
  results.push('PASS edit: reopening resets errors and valid edits still save');

  const copy = [...document.querySelectorAll('button')].find((control) => control.textContent.trim() === 'Copy to chat');
  copy.click();
  await tick();
  const errorToast = [...document.querySelectorAll('nx-toast')].find((item) => item.variant === 'error');
  await errorToast?.updateComplete;
  assert(errorToast?.shadowRoot.querySelector('[role="alert"]')?.textContent.trim(), 'Missing shared error notification.');
  assert(document.querySelectorAll('nx-toast').length >= 2, 'Notifications did not stack.');
  results.push('PASS notifications: errors are alerts and stack with success messages');

  let update = find('.note-form textarea');
  assert(update, 'Created task has no update field.');
  update.focus();
  const submitTop = find('.note-form button[type="submit"]').getBoundingClientRect().top;
  update = enter('.note-form textarea', '@');
  await tick();
  assert(document.querySelectorAll('.mention-option').length === 3, 'Bare @ must show all demo users and groups.');
  assert(update.getAttribute('aria-expanded') === 'true', 'Mention picker has no expanded state.');
  const popup = find('.mention-options');
  assert(popup.matches(':popover-open'), 'Mention results are not in a floating popover.');
  assert(Math.abs(find('.note-form button[type="submit"]').getBoundingClientRect().top - submitTop) < 1, 'Mention results moved the form.');
  const popupBox = popup.getBoundingClientRect();
  assert(popupBox.left >= 0 && popupBox.right <= window.innerWidth, 'Mention popup exceeds the viewport.');
  assert(popupBox.top >= 0 && popupBox.bottom <= window.innerHeight, 'Mention popup exceeds the viewport vertically.');
  enter('.note-form textarea', '@jAm');
  await tick();
  assert(document.querySelectorAll('.mention-option').length === 1, 'Mention name filtering failed.');
  update.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert(update.value === '@Jamie Rivera ', 'Keyboard selection did not insert the user mention.');
  assert(find('.mention-recipients').textContent.includes('Jamie Rivera'), 'Selected recipient is not shown.');
  enter('.note-form textarea', `${update.value}@Mark`);
  await tick();
  find('.mention-option').click();
  assert(update.value === '@Jamie Rivera @Marketing ', 'Mouse selection did not insert the group mention.');
  assert(find('.mention-recipients').textContent.includes('all accessible group members'), 'Group notification scope is missing.');
  results.push('PASS mentions: @ lists all users/groups, filters names, and supports keyboard and mouse selection');

  find('#tab-projects').click();
  find('#tab-tasks').click();
  const row = [...document.querySelectorAll('.item-row')].find((item) => item.textContent.includes('Corrected form regression'));
  row.click();
  update = find('.note-form textarea');
  assert(update.value === '@Jamie Rivera @Marketing ', 'Mention draft did not survive switching tabs.');
  assert(find('.mention-recipients').textContent.includes('Jamie Rivera'), 'Draft lost its selected recipients.');
  update.focus();
  enter('.note-form textarea', '@Jamie Rivera @Marketing @');
  await tick();
  update.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert(update.getAttribute('aria-expanded') === 'false', 'Escape did not close the mention picker.');
  enter('.note-form textarea', 'Please review');
  assert(!find('.mention-recipients').textContent, 'Deleted mentions still have recipients.');
  enter('.note-form textarea', '@Mark');
  await tick();
  find('.mention-option').click();
  enter('.note-form textarea', `${update.value}please review`);
  find('.note-form').requestSubmit();
  await tick();
  assert([...document.querySelectorAll('.note-text')].some((entry) => entry.textContent === '@Marketing please review'), 'Mention update did not post.');
  assert(find('.note-form textarea').value === '', 'Successful update did not clear the draft.');
  results.push('PASS mentions: drafts survive tab changes, Escape closes results, deletion removes recipients, and posting clears the draft');
  update = find('.note-form textarea');
  update.focus();
  enter('.note-form textarea', 'Line one\nLine two\nLine three\nLine four\nLine five\n@');
  await tick();
  update.scrollTop = update.scrollHeight - update.clientHeight;
  update.dispatchEvent(new Event('scroll'));
  assert(find('.mention-options').matches(':popover-open'), 'Mention popup did not follow the scrolled caret.');
  const scrolledPopup = find('.mention-options').getBoundingClientRect();
  assert(scrolledPopup.top >= 0 && scrolledPopup.bottom <= window.innerHeight, 'Scrolled mention popup exceeds the viewport.');
  enter('.note-form textarea', '');
  results.push('PASS mentions: multiline textarea scrolling keeps the popup at the visible caret');
  return results;
}
