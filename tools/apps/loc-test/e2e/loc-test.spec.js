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
import { test as base, expect, chromium } from '@playwright/test';

const profile = process.env.LOC_TEST_PROFILE;
const ref = process.env.LOC_TEST_REF || 'loc-test-app';
const appUrl = process.env.LOC_TEST_URL
  || `https://da.live/app/adobe-rnd/aem-apps/tools/apps/loc-test/loc-test?ref=${ref}`;
const settings = {
  org: process.env.LOC_TEST_ORG,
  site: process.env.LOC_TEST_SITE,
  gateway: process.env.LOC_TEST_GATEWAY,
  connector: process.env.LOC_TEST_CONNECTOR || 'sample',
  options: process.env.LOC_TEST_OPTIONS || '{"project":"demo"}',
  credentials: process.env.LOC_TEST_CREDENTIALS || '[{"field":"apiKey","value":"fake-api-key"}]',
};
const missing = ['LOC_TEST_PROFILE', 'LOC_TEST_ORG', 'LOC_TEST_SITE', 'LOC_TEST_GATEWAY']
  .filter((name) => !process.env[name]);

const test = base.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext(profile, { headless: false });
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => {
    await use(context.pages()[0] ?? await context.newPage());
  },
});

test.skip(missing.length > 0, `Set ${missing.join(', ')}. The profile must be a persistent, signed-in browser profile directory.`);

async function appFrame(page) {
  await expect.poll(
    () => page.frames().some((frame) => frame.url().includes('/tools/apps/loc-test/')),
    { timeout: 90000, message: 'The loc-test app did not load. Sign in to da.live in this profile first.' },
  ).toBe(true);
  const frame = page.frames().find((entry) => entry.url().includes('/tools/apps/loc-test/'));
  await frame.getByTestId('settings').waitFor({ timeout: 60000 });
  return frame;
}

async function runStep(frame, id, { allowUnavailable = false } = {}) {
  await frame.getByTestId(`run-${id}`).click();
  const result = frame.getByTestId(`result-${id}`);
  await expect(frame.getByTestId(`run-${id}`)).toHaveText('Run', { timeout: 240000 });
  await expect(result).toBeVisible();
  const unavailable = await frame.getByTestId(`unavailable-${id}`).count();
  if (allowUnavailable && unavailable) return { unavailable: true, text: await result.innerText() };
  await expect(frame.getByTestId(`error-${id}`)).toHaveCount(0);
  await expect(frame.getByTestId(`ok-${id}`)).toHaveText(/^ok( \(|$)/);
  return { unavailable: false, text: await result.innerText() };
}

test.describe('loc-test app', () => {
  test('runs steps a to h and cleans up', async ({ page }) => {
    await page.goto(appUrl);
    const frame = await appFrame(page);
    await Promise.all(Object.entries({ ...settings, devBase: `${settings.gateway}/dev/connectors` })
      .map(([key, value]) => frame.getByTestId(`setting-${key}`).fill(value)));

    let failure = null;
    let setupOk = false;
    try {
      await runStep(frame, 'a');
      setupOk = true;
      await runStep(frame, 'b');
      await runStep(frame, 'c');
      await runStep(frame, 'd');
      const planned = await runStep(frame, 'e', { allowUnavailable: true });
      if (!planned.unavailable) {
        await runStep(frame, 'f', { allowUnavailable: true });
        await runStep(frame, 'g', { allowUnavailable: true });
      } else {
        test.info().annotations.push({ type: 'note', description: 'Core plan/execute/jobs not implemented; steps f and g skipped.' });
      }
    } catch (error) {
      failure = error;
    }
    let cleanupFailure = null;
    try {
      const cleaned = await runStep(frame, 'h');
      if (setupOk) expect(cleaned.text).toContain('loc-test-marker.json');
    } catch (error) {
      cleanupFailure = error;
    }
    if (failure) throw failure;
    if (cleanupFailure) throw cleanupFailure;
  });
});
