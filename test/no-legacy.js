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
// `npm run test:no-legacy`: runs the tests on a copy of the repository without its `legacy/`
// folders, as retirement step 1 and 2 leave it (Helix 6 compatibility rule L7). If a test
// fails here, Helix 6 code uses legacy code.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEGACY_ROOTS = ['tools/apps', 'test'];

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

const copy = mkdtempSync(join(tmpdir(), 'aem-apps-no-legacy-'));
let status = 1;
try {
  repositoryFiles().forEach((file) => cpSync(join(root, file), join(copy, file)));
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'dir');
  const removed = LEGACY_ROOTS.flatMap((folder) => legacyFolders(join(copy, folder)));
  removed.forEach((folder) => rmSync(folder, { recursive: true }));
  const names = removed.map((folder) => `  ${folder.slice(copy.length + 1)}\n`).join('');
  process.stdout.write(`Removed ${removed.length} legacy folder(s):\n${names}`);
  ({ status } = spawnSync(process.execPath, ['--test', 'test/**/*.test.js'], { cwd: copy, stdio: 'inherit' }));
} finally {
  rmSync(copy, { recursive: true, force: true });
}
process.exit(status ?? 1);
