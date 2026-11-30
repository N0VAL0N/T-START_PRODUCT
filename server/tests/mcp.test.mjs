import test from 'node:test';
import assert from 'node:assert/strict';
import { createMcpAccess } from '../mcp.mjs';

function makeMcp(overrides = {}) {
  const config = {
    JWT_SECRET: 'test-secret',
    MCP_ACCESS_CODE: 'correct-code',
    MCP_URL: null,
    MCP_COOKIE_SECURE: false,
    ...overrides,
  };
  return createMcpAccess({
    config,
    getCurrentUser: async () => ({ id: 'user-1', username: 'tester' }),
  });
}

const reqWith = (cookie = '') => ({ headers: { cookie } });

test('MCP: неверный код отклоняется, верный выдаёт httpOnly-сессию', async () => {
  const mcp = makeMcp();
  const bad = await mcp.unlock(reqWith(), 'wrong');
  assert.equal(bad.status, 403);
  assert.equal(bad.body.error, 'INVALID_MCP_CODE');

  const ok = await mcp.unlock(reqWith(), 'correct-code');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.match(ok.cookie, /tstart_mcp=/);
  assert.match(ok.cookie, /HttpOnly/);
  assert.match(ok.cookie, /Path=\/api\/mcp/);
});

test('MCP: authorize принимает только выданную cookie', async () => {
  const mcp = makeMcp();
  assert.equal((await mcp.authorize(reqWith())).code, 'MCP_ACCESS_REQUIRED');

  const ok = await mcp.unlock(reqWith(), 'correct-code');
  const cookie = ok.cookie.split(';')[0];
  const auth = await mcp.authorize(reqWith(cookie));
  assert.equal(auth.ok, true);
  assert.equal(auth.user.id, 'user-1');
});

test('MCP: без серверного кода доступ выключен fail-closed', async () => {
  const mcp = makeMcp({ MCP_ACCESS_CODE: null });
  assert.equal(mcp.enabled, false);
  const res = await mcp.unlock(reqWith(), 'correct-code');
  assert.equal(res.status, 503);
  assert.equal(res.body.error, 'MCP_DISABLED');
});
