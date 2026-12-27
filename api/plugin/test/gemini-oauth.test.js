import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlugin } from '../server.js';

test('Muse registers alongside Gemini and ChatGPT without disrupting existing grants', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'opengym-gemini-'));
  const origin = 'https://gym.test';
  const prefix = '/api/plugin';
  const resource = origin + prefix + '/mcp';
  const user = { id: 'fixture', name: 'Fixture', sv: 0 };
  const session = { cookie: 'fixture=valid' };
  const verifier = 'a'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const chatgpt = {
    client_id: 'https://chatgpt.com/oauth/client.json',
    redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
  };
  const geminiRedirects = ['', '-sandbox', '-test'].flatMap(environment =>
    ['r', 'a'].map(path => `https://oauth-redirect${environment}.googleusercontent.com/${path}/custom-mcp-fixture`));
  let server;
  async function stop() {
    if (!server?.listening) return;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  async function start() {
    server = createServer(createPlugin({
      dataDir, origin, userById: id => id === user.id ? user : null,
      readSession: req => req.headers.cookie === session.cookie ? user : null,
      read: () => ({}), auditSink: () => {},
    }).app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  }
  const req = (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { redirect: 'manual', ...options });
  const post = (path, data, headers = {}) => req(prefix + path, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(data),
  });
  const register = redirect_uris => req(prefix + '/oauth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris, token_endpoint_auth_method: 'client_secret_post' }),
  });
  const credentials = ({ client_id, client_secret }) => client_secret ? { client_id, client_secret } : { client_id };
  const authorize = (client, { scope = 'plan:read', ...extra } = {}) => req(prefix + '/oauth/authorize?' + new URLSearchParams({
    client_id: client.client_id, redirect_uri: client.redirect_uris[0], response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', scope, state: 'fixture-state', ...extra,
  }));
  async function connect(client, host, resourceParam) {
    const start = await authorize(client, resourceParam);
    assert.equal(start.status, 302);
    const consent = new URL(start.headers.get('location'), origin);
    assert.equal(consent.pathname, prefix + '/consent');
    const page = await (await req(consent.pathname + consent.search, { headers: session })).text();
    assert.ok(page.includes(`授权 ${host} 连接 openGym`));
    const decision = await post('/consent', {
      request: consent.searchParams.get('request'), nonce: page.match(/name="nonce" value="([^"]+)/)[1], decision: 'allow',
    }, { ...session, origin });
    assert.equal(decision.status, 303);
    const receipt = await (await req(decision.headers.get('location'), { headers: session })).text();
    const callback = new URL(receipt.match(/id="return-to-[a-z]+" href="([^"]+)/)[1].replaceAll('&amp;', '&'));
    assert.equal(callback.origin + callback.pathname, client.redirect_uris[0]);
    assert.equal(callback.searchParams.get('iss'), origin);
    assert.equal(callback.searchParams.get('state'), 'fixture-state');
    const exchange = { ...credentials(client), grant_type: 'authorization_code', code: callback.searchParams.get('code'),
      code_verifier: verifier, redirect_uri: client.redirect_uris[0], ...resourceParam };
    if (host === 'Muse') {
      assert.equal((await post('/oauth/token', { ...exchange, code_verifier: 'b'.repeat(43) })).status, 400);
      assert.equal((await post('/oauth/token', { ...exchange, redirect_uri: chatgpt.redirect_uris[0] })).status, 400);
    }
    const issued = await post('/oauth/token', exchange);
    assert.equal(issued.status, 200);
    return issued.json();
  }
  async function assertProfile(token) {
    const result = await req(prefix + '/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_profile', arguments: {} } }),
    });
    assert.equal(result.status, 200);
    assert.equal(JSON.parse((await result.json()).result.content[0].text).id, user.id);
  }

  await start();
  const old = await connect(chatgpt, 'ChatGPT', { resource });
  await stop();
  await start();
  const deniedRegistration = await register([geminiRedirects[0], chatgpt.redirect_uris[0]]);
  assert.equal(deniedRegistration.status, 400);
  const lookalike = geminiRedirects[0].replace('googleusercontent.com', 'googleusercontent.com.example');
  assert.equal((await register([lookalike])).status, 400);
  const registration = await register(geminiRedirects);
  assert.equal(registration.status, 201);
  const gemini = await registration.json();
  assert.equal(gemini.client_secret_expires_at, 0, 'Dynamic OAuth clients must receive non-expiring secrets');
  assert.equal((await authorize(gemini, { redirect_uri: geminiRedirects[0] + '-unregistered' })).status, 400);
  const invalidTarget = await authorize(gemini, { resource: origin + '/other' });
  const error = new URL(invalidTarget.headers.get('location'));
  assert.equal(error.searchParams.get('error'), 'invalid_target');
  assert.equal(error.searchParams.get('iss'), origin);
  const newer = await connect(gemini, 'Gemini', {});
  await assertProfile(newer.access_token);
  await assertProfile(old.access_token);
  const crossClient = await post('/oauth/token', { ...credentials(gemini), grant_type: 'refresh_token', refresh_token: old.refresh_token });
  assert.equal(crossClient.status, 400);
  const callback = 'https://agent.meta.ai/api/hatch/oauth/callback';
  for (const redirects of [
    [callback.replace('meta.ai', 'meta.ai.example')],
    [callback.replace('agent.', 'other.agent.')],
    [callback.replace('https:', 'http:')],
    [callback.replace('agent.', 'user@agent.')],
    [callback.replace('ai/', 'ai:443/')],
    [callback.replace('hatch', 'other/../hatch')],
    [callback + '/'], [callback + '?x=1'], [callback + '#fragment'], [callback + '?'], [callback + '#'],
    [callback, geminiRedirects[0]], [chatgpt.redirect_uris[0], callback], [callback, callback],
  ]) {
    assert.equal((await register(redirects)).status, 400, redirects.join(', '));
  }
  const registered = await register([callback]);
  assert.equal(registered.status, 201);
  const muse = await registered.json();
  assert.equal((await authorize(muse, { resource, redirect_uri: callback + '/' })).status, 400);
  const reads = 'plan:read training:read body:read nutrition:read health:read';
  const tokens = await connect(muse, 'Muse', { resource, scope: reads });
  assert.equal(tokens.scope, reads);
  const refresh = { ...credentials(muse), grant_type: 'refresh_token', refresh_token: tokens.refresh_token, resource };
  assert.equal((await post('/oauth/token', { ...refresh, scope: 'plan:write' })).status, 400);
  const renewed = await post('/oauth/token', refresh);
  assert.equal(renewed.status, 200);
  assert.equal((await renewed.json()).scope, reads);
  const full = reads + ' plan:write training:write body:write nutrition:write';
  const writable = await connect(muse, 'Muse', { resource, scope: full });
  assert.equal(writable.scope, full);
  const rotated = await post('/oauth/token', { ...refresh, refresh_token: writable.refresh_token });
  assert.equal(rotated.status, 200);
  assert.equal((await rotated.json()).scope, full);
  const chatgptRefresh = { ...credentials(chatgpt), grant_type: 'refresh_token', refresh_token: old.refresh_token };
  assert.equal((await post('/oauth/token', chatgptRefresh)).status, 400);
  const refreshed = await post('/oauth/token', { ...chatgptRefresh, resource });
  assert.equal(refreshed.status, 200);
  const chatgptAccess = (await refreshed.json()).access_token;
  const geminiRefresh = await post('/oauth/token', { ...credentials(gemini), grant_type: 'refresh_token', refresh_token: newer.refresh_token });
  assert.equal(geminiRefresh.status, 200);
  const geminiTokens = await geminiRefresh.json();
  await assertProfile(geminiTokens.access_token);
  const connections = await (await req(prefix + '/connections', { headers: session })).text();
  assert.match(connections, /<strong>ChatGPT<\/strong>/);
  assert.match(connections, /<strong>Muse<\/strong>/);
  assert.match(connections, /<strong>Gemini<\/strong>/);
  assert.equal((await post('/oauth/revoke', { ...credentials(gemini), token: newer.access_token })).status, 200);
  assert.equal((await post('/oauth/token', { ...credentials(gemini), grant_type: 'refresh_token', refresh_token: geminiTokens.refresh_token })).status, 400);
  await assertProfile(chatgptAccess);
});

test('OAuth register/authorize endpoints share a stricter per-IP rate limit and 413 does not reset sockets', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'opengym-oauth-limit-'));
  const origin = 'https://gym.test';
  const prefix = '/api/plugin';
  const server = createServer(createPlugin({
    dataDir,
    origin,
    oauthLimit: 3,
    requestLimit: 100,
    userById: () => null,
    readSession: () => null,
    read: () => ({}),
    auditSink: () => {},
  }).app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const register = () => fetch(base + prefix + '/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: ['https://oauth-redirect.googleusercontent.com/r/custom-mcp-rate'],
      token_endpoint_auth_method: 'client_secret_post',
    }),
  });
  for (let i = 0; i < 3; i++) assert.equal((await register()).status, 201);
  assert.equal((await register()).status, 429);
  const authLimited = await fetch(base + prefix + '/oauth/authorize?client_id=missing', { redirect: 'manual' });
  assert.equal(authLimited.status, 429, 'authorize shares the same per-IP OAuth rate limit');

  const oversized = await fetch(base + prefix + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad: 'x'.repeat(400 * 1024) } }),
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).error, 'request_too_large');
});
