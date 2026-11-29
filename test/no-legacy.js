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
// LEGACY(step 2): `npm run test:no-legacy` runs the tests on a copy of the repository without
// its `legacy/` folders, as retirement step 2 leaves it (Helix 6 compatibility rule L7). With
// `--step=1` (`npm run test:no-legacy-step1`) it deletes only the files marked `LEGACY(step 1)`
// in them, as step 1 leaves it: the Helix 6 code and its migration check must not need the
// legacy backend. If a test fails here, Helix 6 code uses legacy code. The copy is a
// `.no-legacy-*` folder of the repository, deleted after the run. Retirement step 2 deletes this
// script — see compatibility-and-retirement.md
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEGACY_ROOTS = ['tools/apps', 'test'];
const stepOne = process.argv.includes('--step=1');

// The tracked and new (not ignored) files of the working tree.
function repositoryFiles() {
  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root });
  return [...new Set(output.toString().split('\0').filter(Boolean))]
    .filter((file) => existsSync(join(root, file)));
}

function legacyFolders(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const path = join(folder, entry.name);
      return entry.name === 'legacy' ? [path] : legacyFolders(path);
    });
}

// The `.js` files of a legacy folder whose header (after the license) says `LEGACY(step 1)`.
const stepOneFiles = (folder) => readdirSync(folder, { withFileTypes: true, recursive: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
  .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
  .filter((path) => readFileSync(path, 'utf8').split('\n', 20)
    .some((line) => line.includes('LEGACY(step 1)')));

const copy = mkdtempSync(join(root, '.no-legacy-'));
let status = 1;
try {
  repositoryFiles().forEach((file) => cpSync(join(root, file), join(copy, file)));
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'dir');
  const folders = LEGACY_ROOTS.flatMap((folder) => legacyFolders(join(copy, folder)));
  const removed = stepOne ? folders.flatMap(stepOneFiles) : folders;
  removed.forEach((path) => rmSync(path, { recursive: true }));
  const names = removed.map((path) => `  ${path.slice(copy.length + 1)}\n`).join('');
  const what = stepOne ? 'legacy step 1 file(s)' : 'legacy folder(s)';
  process.stdout.write(`Removed ${removed.length} ${what}:\n${names}`);
  ({ status } = spawnSync(process.execPath, ['--test', 'test/**/*.test.js'], { cwd: copy, stdio: 'inherit' }));
} finally {
  rmSync(copy, { recursive: true, force: true });
}
process.exit(status ?? 1);
