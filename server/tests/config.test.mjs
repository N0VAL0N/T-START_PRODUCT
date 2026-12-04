import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfig, resolveMarketAccess } from '../config.mjs';

test('реальный контур настраивается отдельно, песочница не подменяется', () => {
  const access = resolveMarketAccess({
    TINVEST_SANDBOX_URL: 'https://sandbox.test/rest',
    TINVEST_TOKEN: 'sandbox-token',
    MCP_URL: 'https://invest.test/rest',
    MCP_TOKEN: 'real-token',
  });
  assert.equal(access.SANDBOX_URL, 'https://sandbox.test/rest');
  assert.equal(access.SANDBOX_TOKEN, 'sandbox-token');
  assert.equal(access.MARKET_URL, 'https://invest.test/rest');
  assert.equal(access.MARKET_TOKEN, 'real-token');
  assert.equal(access.MARKET_SOURCE, 'real');
  // Старые потребители не должны внезапно получить реальный токен.
  assert.equal(access.INVEST_TOKEN, 'sandbox-token');
});

test('TINVEST_MARKET_* имеет приоритет над MCP', () => {
  const access = resolveMarketAccess({
    MCP_URL: 'https://invest.test/rest',
    MCP_TOKEN: 'real-token',
    TINVEST_MARKET_URL: 'https://market.test/rest',
    TINVEST_MARKET_TOKEN: 'market-token',
  });
  assert.equal(access.MARKET_URL, 'https://market.test/rest');
  assert.equal(access.MARKET_TOKEN, 'market-token');
  assert.equal(access.MARKET_SOURCE, 'custom');
});

test('без реального токена остаётся песочница (локальная разработка)', () => {
  const access = resolveMarketAccess({
    TINVEST_SANDBOX_URL: 'https://sandbox.test/rest',
    TINVEST_TOKEN: 'sandbox-token',
  });
  assert.equal(access.MARKET_URL, 'https://sandbox.test/rest');
  assert.equal(access.MARKET_TOKEN, 'sandbox-token');
  assert.equal(access.MARKET_SOURCE, 'sandbox');
});

test('PORT/TSTART_PORT читаются из .env, но переменная процесса имеет приоритет', () => {
  const dir = mkdtempSync(join(tmpdir(), 't-start-config-'));
  const savedPort = process.env.PORT;
  const savedTStartPort = process.env.TSTART_PORT;
  try {
    delete process.env.PORT;
    delete process.env.TSTART_PORT;

    writeFileSync(join(dir, '.env'), 'TSTART_PORT=8802\n', 'utf8');
    assert.equal(createConfig(dir).PORT, 8802, 'старое имя TSTART_PORT должно работать');

    writeFileSync(join(dir, '.env'), 'PORT=8802\nTSTART_PORT=8804\n', 'utf8');
    assert.equal(createConfig(dir).PORT, 8802, 'PORT приоритетнее TSTART_PORT');

    process.env.PORT = '8803';
    assert.equal(createConfig(dir).PORT, 8803, 'PaaS-переменная не должна перекрываться .env');
  } finally {
    if (savedPort === undefined) delete process.env.PORT;
    else process.env.PORT = savedPort;
    if (savedTStartPort === undefined) delete process.env.TSTART_PORT;
    else process.env.TSTART_PORT = savedTStartPort;
    rmSync(dir, { recursive: true, force: true });
  }
});
