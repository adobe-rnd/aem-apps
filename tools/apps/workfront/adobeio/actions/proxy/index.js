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
/* eslint-env node */
/* global globalThis */
/* eslint-disable no-underscore-dangle -- I/O Runtime passes the raw request as __ow_* params. */
const ALLOWED_METHODS = 'GET, POST, PUT, OPTIONS';
const ALLOWED_HEADERS = 'Authorization, Content-Type, X-Workfront-Origin';
const API_PATH = /^\/attask\/api\/v\d+\.\d+\//;
// raw-http passes form bodies as plain strings and JSON bodies base64-encoded.
const FORM_BODY = /^application\/x-www-form-urlencoded\s*(;|$)/i;
const JSON_BODY = /^application\/json\s*(;|$)/i;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': ALLOWED_METHODS,
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
    'Access-Control-Max-Age': '86400',
  };
}

function reject(statusCode, message) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() },
    body: JSON.stringify({ error: { message } }),
  };
}

function decodeBody(body, contentType = '') {
  if (FORM_BODY.test(contentType)) return body;
  if (JSON_BODY.test(contentType)) return Buffer.from(body, 'base64');
  return null;
}

async function main(params) {
  const headers = params.__ow_headers || {};
  const method = (params.__ow_method || 'get').toUpperCase();
  if (method === 'OPTIONS') return { statusCode: 204, headers: corsHeaders() };
  if (!['GET', 'POST', 'PUT'].includes(method)) return reject(405, 'Method not allowed.');

  let upstreamUrl;
  try {
    const target = new URL(headers['x-workfront-origin']);
    if (target.protocol !== 'https:' || !target.hostname.endsWith('.workfront.com')
      || target.username || target.password || target.port
      || target.pathname !== '/' || target.search || target.hash) {
      return reject(400, 'A valid HTTPS Workfront origin is required.');
    }
    upstreamUrl = new URL(target.origin);
  } catch {
    return reject(400, 'A valid HTTPS Workfront origin is required.');
  }
  // Setting pathname keeps the tenant host and resolves "..", so the final path is checked.
  upstreamUrl.pathname = params.__ow_path || '/';
  if (!API_PATH.test(upstreamUrl.pathname)) return reject(404, 'Not found.');
  if (params.__ow_query) upstreamUrl.search = params.__ow_query;

  if (!/^Bearer \S+$/.test(headers.authorization || '')) {
    return reject(401, 'A bearer token is required.');
  }
  const forwarded = { authorization: headers.authorization };
  if (headers['content-type']) forwarded['content-type'] = headers['content-type'];
  if (headers.accept) forwarded.accept = headers.accept;

  let body;
  if (method !== 'GET' && params.__ow_body) {
    body = decodeBody(params.__ow_body, headers['content-type']);
    if (body === null) return reject(415, 'Only form or JSON request bodies are supported.');
  }

  let upstream;
  try {
    upstream = await globalThis.fetch(upstreamUrl, {
      method,
      headers: forwarded,
      body,
      redirect: 'manual',
    });
  } catch {
    return reject(502, 'Workfront could not be reached.');
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    return reject(502, 'Workfront returned an unexpected redirect.');
  }

  return {
    statusCode: upstream.status,
    headers: {
      ...corsHeaders(),
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
      'Cache-Control': 'no-store',
    },
    body: await upstream.text(),
  };
}

module.exports = { main };
