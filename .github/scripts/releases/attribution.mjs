/*
Copyright 2026 Adobe Systems Incorporated

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/
import { execFileSync } from 'node:child_process';
import { analyzeCommits as analyze } from '@semantic-release/commit-analyzer';
import { generateNotes as notes } from '@semantic-release/release-notes-generator';
import { classify } from './targets.mjs';

const conventional = { preset: 'conventionalcommits' };
const skipRelease = /\[skip\s+release]|\[release\s+skip]/i;

export function commitPaths(cwd, hash) {
  const parents = execFileSync('git', ['show', '-s', '--format=%P', hash], { cwd, encoding: 'utf8' }).trim().split(' ').filter(Boolean);
  const revisions = parents.length > 1 ? [parents[0], hash] : [hash];
  const output = execFileSync('git', [
    'diff-tree', '--root', '-r', '--no-commit-id', '--no-renames', '--name-only', '-z', ...revisions,
  ], { cwd, encoding: 'utf8' });
  return [...new Set(output.split('\0').filter(Boolean))];
}

export function createAttributionPlugin(target) {
  const cache = new Map();
  function relevant(context) {
    return context.commits.map((commit) => {
      if (!cache.has(commit.hash)) cache.set(commit.hash, commitPaths(context.cwd, commit.hash));
      return { commit, ...classify(target, cache.get(commit.hash)) };
    }).filter(({ owned, dependency }) => owned || dependency);
  }
  return {
    async analyzeCommits(config, context) {
      if (!context.lastRelease.version) return 'patch';
      const range = `${context.lastRelease.gitHead}..HEAD`;
      const output = execFileSync('git', ['log', '-z', '--format=%H%x00%B', range], {
        cwd: context.cwd, encoding: 'utf8',
      });
      const fields = output.split('\0');
      const skipped = [];
      for (let i = 0; i + 1 < fields.length; i += 2) {
        if (skipRelease.test(fields[i + 1])) skipped.push({ hash: fields[i], message: fields[i + 1] });
      }
      const sharedSkipped = relevant({ ...context, commits: skipped }).filter(({ dependency }) => dependency);
      const entries = [...relevant(context), ...sharedSkipped];
      const commits = entries.map(({ commit }) => commit);
      const type = await analyze(conventional, { ...context, commits });
      return type || (entries.some(({ dependency }) => dependency) ? 'patch' : null);
    },
    async generateNotes(config, context) {
      if (!context.lastRelease.version) {
        return `Initial 1.0.0 baseline for ${target.id}. This release represents the source snapshot at this tag, not previous deployment history.`;
      }
      const entries = relevant(context).filter(({ commit, dependency }) => (
        dependency || !skipRelease.test(commit.message)
      ));
      const generated = await notes(conventional, { ...context, commits: entries.map(({ commit }) => commit) });
      const dependencies = entries.filter(({ dependency }) => dependency);
      if (!dependencies.length) return generated;
      const list = dependencies.map(({ commit }) => (
        `- ${commit.message.split('\n')[0]} (${commit.hash.slice(0, 7)})`
      )).join('\n');
      return `${generated}\n\n### Shared runtime changes\n\n${list}\n`;
    },
  };
}
