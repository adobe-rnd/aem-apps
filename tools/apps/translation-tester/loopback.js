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
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
const PERMISSIONS = ['loopback-network', 'local-network-access'];
const DEFAULT_PORTS = ['8787', '7431'];

export function isLoopbackUrl(url) {
  try {
    return LOOPBACK.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function loopbackState(permissions) {
  if (typeof permissions?.query !== 'function') return Promise.resolve('unknown');
  return PERMISSIONS.reduce(
    (prev, name) => prev.then((found) => found ?? permissions.query({ name })
      .then(({ state }) => state, () => null)),
    Promise.resolve(null),
  ).then((state) => state ?? 'unknown');
}

const effectivePort = (url) => {
  const { port, protocol } = new URL(url);
  return port || (protocol === 'https:' ? '443' : '80');
};

export function chromeOverrideCommand(urls = []) {
  const ports = [...new Set([
    ...urls.filter(isLoopbackUrl).map(effectivePort),
    ...DEFAULT_PORTS,
  ])];
  const overrides = ports.flatMap((p) => [`127.0.0.1:${p}=public`, `[::1]:${p}=public`]).join(',');
  return `open -na "Google Chrome" --args --user-data-dir=/tmp/chrome-lna '--ip-address-space-overrides=${overrides}'`;
}

export async function checkLoopback({ url, permissions }) {
  if (!isLoopbackUrl(url)) return null;
  const state = await loopbackState(permissions);
  if (state !== 'denied') return null;
  return {
    error: {
      code: 'loopback-blocked',
      message: `Chrome blocks this page from calling ${new URL(url).host}: the da.live app frame is not allowed to reach the loopback address space. Start Chrome with: ${chromeOverrideCommand([url])}`,
    },
  };
}
