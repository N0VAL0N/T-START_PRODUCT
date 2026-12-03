import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMarketAccess } from '../config.mjs';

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
