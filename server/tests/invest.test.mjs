// ===== Тесты рыночного клиента T-Invest без сети =====
// Проверяем три вещи, которые ломали карточки:
// 1) по умолчанию рыночные данные идут в песочницу;
// 2) в реальном режиме (`source: 'real'`) — в MARKET_URL;
// 3) ETF резолвится через InstrumentsService/Etfs, а не только ShareBy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvest } from '../invest.mjs';

const CONTRACT = 'tinkoff.public.invest.api.contract.v1';

const BASE_CONFIG = {
  SANDBOX_URL: 'https://sandbox.test/rest',
  SANDBOX_TOKEN: 'sandbox-token',
  MARKET_URL: 'https://market.test/rest',
  MARKET_TOKEN: 'market-token',
  MARKET_SOURCE: 'real',
  APP_NAME: 'T-Start',
  MARKET_APP_NAME: 'T-Start',
  CONTRACT,
  SANDBOX_OPEN_GRANT_RUB: 0,
  ENV: {},
};

function makeInvest(config = BASE_CONFIG) {
  const calls = [];
  const httpsJson = async (url, { method, headers, body }) => {
    calls.push({ url, method, headers, body });
    if (url.endsWith('InstrumentsService/Shares')) {
      return {
        instruments: [{
          ticker: 'SBER', name: 'Сбербанк', uid: 'uid-sber', figi: 'figi-sber',
          lot: 10, classCode: 'TQBR', apiTradeAvailableFlag: true,
        }],
      };
    }
    if (url.endsWith('InstrumentsService/Etfs')) {
      return {
        instruments: [{
          ticker: 'TCNY', name: 'Т-Капитал', uid: 'uid-tcny', figi: 'figi-tcny',
          lot: 1, classCode: 'TQBR',
        }],
      };
    }
    if (url.endsWith('MarketDataService/GetLastPrices')) {
      return { lastPrices: [{ price: { units: '13', nano: 110000000 } }] };
    }
    if (url.endsWith('MarketDataService/GetCandles')) {
      return {
        candles: [{
          time: '2026-12-03T00:00:00Z',
          open: { units: '13', nano: 0 },
          high: { units: '14', nano: 0 },
          low: { units: '12', nano: 0 },
          close: { units: '13', nano: 110000000 },
        }],
      };
    }
    if (url.endsWith('SandboxService/OpenSandboxAccount')) {
      return { accountId: 'sandbox-account' };
    }
    throw new Error(`HTTP 404: unexpected ${url}`);
  };
  return { invest: createInvest({ httpsJson, config }), calls };
}

test('по умолчанию свечи ETF идут в песочницу', async () => {
  const { invest, calls } = makeInvest();
  const from = new Date('2026-11-01T00:00:00Z');
  const to = new Date('2026-12-01T00:00:00Z');
  const candles = await invest.getCandles('TCNY', from, to, 'CANDLE_INTERVAL_DAY');

  assert.equal(candles.length, 1);
  assert.equal(candles[0].close, 13.11);
  const request = calls.find((c) => c.url.endsWith('MarketDataService/GetCandles'));
  assert.ok(request, 'GetCandles не вызван');
  assert.match(request.url, /^https:\/\/sandbox\.test\/rest\//);
  assert.equal(request.headers.Authorization, 'Bearer sandbox-token');
  assert.equal(request.body.instrumentId, 'uid-tcny');
});

test('в реальном режиме свечи ETF идут в боевой MARKET_URL', async () => {
  const { invest, calls } = makeInvest();
  const from = new Date('2026-11-01T00:00:00Z');
  const to = new Date('2026-12-01T00:00:00Z');
  const candles = await invest.getCandles(
    'TCNY', from, to, 'CANDLE_INTERVAL_DAY', null, { source: 'real' },
  );

  assert.equal(candles.length, 1);
  const request = calls.find((c) => c.url.endsWith('MarketDataService/GetCandles'));
  assert.match(request.url, /^https:\/\/market\.test\/rest\//);
  assert.equal(request.headers.Authorization, 'Bearer market-token');
  assert.equal(request.body.instrumentId, 'uid-tcny');
});

test('instrumentId из реальной позиции избавляет от поиска по тикеру', async () => {
  const { invest, calls } = makeInvest();
  const candles = await invest.getCandles(
    null,
    new Date('2026-11-01T00:00:00Z'),
    new Date('2026-12-01T00:00:00Z'),
    'CANDLE_INTERVAL_DAY',
    'de82be66-3b9b-4612-9572-61e3c6039013',
    { source: 'real' },
  );
  assert.equal(candles.length, 1);
  assert.equal(calls.some((c) => c.url.includes('InstrumentsService/')), false);
  assert.equal(calls[0].body.instrumentId, 'de82be66-3b9b-4612-9572-61e3c6039013');
  assert.match(calls[0].url, /^https:\/\/market\.test\/rest\//);
});

test('котировка ETF в песочнице помечает источник sandbox', async () => {
  const { invest } = makeInvest();
  const quote = await invest.getQuote('TCNY');
  assert.equal(quote.ticker, 'TCNY');
  assert.equal(quote.priceExact, 13.11);
  assert.equal(quote.instrumentType, 'etf');
  assert.equal(quote.marketSource, 'sandbox');
});

test('котировка ETF в реальном режиме идёт в MARKET_URL и помечает real', async () => {
  const { invest, calls } = makeInvest();
  const quote = await invest.getQuote('TCNY', { source: 'real' });
  assert.equal(quote.marketSource, 'real');
  assert.match(calls[0].url, /^https:\/\/market\.test\/rest\//);
  assert.equal(calls[0].headers.Authorization, 'Bearer market-token');
});

test('без реального токена source=real честно откатывается в песочницу', async () => {
  const { invest, calls } = makeInvest({
    ...BASE_CONFIG,
    MARKET_URL: BASE_CONFIG.SANDBOX_URL,
    MARKET_TOKEN: BASE_CONFIG.SANDBOX_TOKEN,
    MARKET_SOURCE: 'sandbox',
  });
  const quote = await invest.getQuote('TCNY', { source: 'real' });
  assert.equal(quote.marketSource, 'sandbox');
  assert.match(calls[0].url, /^https:\/\/sandbox\.test\/rest\//);
});

test('SandboxService по-прежнему ходит только в песочницу', async () => {
  const { invest, calls } = makeInvest();
  const result = await invest.openSandbox('u:1', null, { allowFixed: false });
  assert.equal(result, 'sandbox-account');
  assert.match(calls[0].url, /^https:\/\/sandbox\.test\/rest\//);
  assert.equal(calls[0].headers.Authorization, 'Bearer sandbox-token');
});

test('ETF не проходит как торгуемая акция', async () => {
  const { invest } = makeInvest();
  await assert.rejects(() => invest.resolveTradeableShare('TCNY'), /TICKER_NOT_ALLOWED/);
  const sber = await invest.resolveTradeableShare('SBER');
  assert.equal(sber.ticker, 'SBER');
});
