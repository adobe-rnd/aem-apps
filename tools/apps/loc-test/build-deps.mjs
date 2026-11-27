import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from 'node:process';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const daTools = resolve(env.DA_TOOLS || join(homedir(), 'dev/worktrees/da-tools-translation-core'));
const core = join(daTools, 'da-translation-core');
const out = join(repo, 'tools/deps/da-translation-core');
const run = (cmd, args, cwd, extraEnv = {}) => execFileSync(cmd, args, {
  cwd, stdio: 'inherit', env: { ...env, ...extraEnv },
});
const read = (...args) => execFileSync('git', args, { cwd: daTools }).toString().trim();

run('npm', ['run', 'build'], core);
mkdirSync(out, { recursive: true });
copyFileSync(join(core, 'dist/da-translation-core.js'), join(out, 'core.js'));

run(join(daTools, 'node_modules/.bin/esbuild'), [
  join(out, 'src/canonicalize.js'),
  '--bundle',
  '--format=esm',
  '--target=es2022',
  '--minify',
  `--outfile=${join(out, 'canonicalize.js')}`,
], repo, { NODE_PATH: join(daTools, 'node_modules') });

const status = read('status', '--porcelain', '--', 'da-translation-core', 'da-merge', 'da-parser');
writeFileSync(join(out, 'build.json'), `${JSON.stringify({
  repo: 'adobe/da-tools',
  sha: read('rev-parse', 'HEAD'),
  branch: read('branch', '--show-current'),
  dirty: status.length > 0,
}, null, 2)}\n`);
