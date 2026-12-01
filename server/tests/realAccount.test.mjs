import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAccounts,
  normalizePortfolio,
  normalizeOperations,
  createRealAccount,
} from '../realAccount.mjs';
import { fromQ } from '../utils.mjs';

const BASE_CONFIG = {
  MCP_URL: 'https://example.test/rest/',
  MCP_TOKEN: 'secret-token',
  MCP_APP_NAME: 'T-Start',
  MCP_ACCOUNT_ID: 'acc-1',
  MCP_ALLOWED_USERS: 'alice, bob',
  MCP_READ_ONLY: true,
};

const ACCOUNT = {
  id: 'acc-1',
  name: 'Брокерский счёт',
  type: 'ACCOUNT_TYPE_TINKOFF',
  status: 'ACCOUNT_STATUS_OPEN',
  accessLevel: 'ACCOUNT_ACCESS_LEVEL_FULL_ACCESS',
  openedDate: '2024-01-01T00:00:00Z',
};

const PORTFOLIO = {
  accountId: 'acc-1',
  totalAmountPortfolio: { units: '1500', nano: 0, currency: 'rub' },
  totalAmountCurrencies: { units: '500', nano: 0, currency: 'rub' },
  expectedYield: { units: '12', nano: 340000000 },
  positions: [{
    instrumentUid: 'uid-1',
    figi: 'BBG004730N88',
    quantity: { units: '10', nano: 0 },
    currentPrice: { units: '150', nano: 0, currency: 'rub' },
    averagePositionPrice: { units: '140', nano: 0, currency: 'rub' },
  }],
};

const OPERATIONS = {
  operations: [{
    id: 'op-1',
    operationType: 'OPERATION_TYPE_BUY',
    state: 'OPERATION_STATE_EXECUTED',
    date: '2024-01-15T10:00:00Z',
    instrumentUid: 'uid-1',
    figi: 'BBG004730N88',
    quantity: '10',
    price: { units: '150', nano: 0, currency: 'rub' },
    payment: { units: '-1500', nano: 0, currency: 'rub' },
    commission: { units: '-1', nano: -500000000, currency: 'rub' },
    description: 'Покупка',
  }],
};

function makeFake() {
  const calls = [];
  const httpsJson = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('UsersService/GetAccounts')) return { accounts: [ACCOUNT] };
    if (url.endsWith('OperationsService/GetPortfolio')) return PORTFOLIO;
    if (url.endsWith('OperationsService/GetOperations')) return OPERATIONS;
    if (url.endsWith('InstrumentsService/GetInstrumentBy')) {
      return {
        instrument: {
          ticker: 'SBER',
          name: 'Сбербанк',
          lot: 10,
          instrumentType: 'share',
          currency: 'rub',
        },
      };
    }
    throw new Error(`unexpected url: ${url}`);
  };
  return { calls, httpsJson };
}

test('fromQ: отрицательный nano не теряет знак', () => {
  // Каноническая запись MoneyValue для -0.5: units = 0, nano = -500000000.
  assert.equal(fromQ({ units: '0', nano: -500000000 }), -0.5);
  // Некоторые сериализаторы кладут знак только в units.
  assert.equal(fromQ({ units: '-1', nano: 500000000 }), -0.5);
  assert.equal(fromQ({ units: '-1', nano: -500000000 }), -1.5);
  assert.equal(fromQ(null), 0);
});

test('normalizeAccounts скрывает закрытые счета и оставляет id/name', () => {
  const list = normalizeAccounts({
    accounts: [
      ACCOUNT,
      { id: 'closed', name: 'Закрытый', status: 'ACCOUNT_STATUS_CLOSED' },
      { id: 'no-access', name: 'Без доступа', status: 'ACCOUNT_STATUS_OPEN', accessLevel: 'ACCOUNT_ACCESS_LEVEL_NO_ACCESS' },
      { name: 'Без id', status: 'ACCOUNT_STATUS_OPEN' },
    ],
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'acc-1');
  assert.equal(list[0].name, 'Брокерский счёт');
});

test('normalizePortfolio считает стоимость позиции и итог', () => {
  const p = normalizePortfolio(PORTFOLIO, new Map([
    ['uid-1', { ticker: 'SBER', name: 'Сбербанк', lot: 10 }],
  ]));
  assert.equal(p.positions[0].ticker, 'SBER');
  assert.equal(p.positions[0].quantity, 10);
  assert.equal(p.positions[0].value, 1500);
  assert.equal(p.totalValue, 1500);
  assert.equal(p.currency, 'rub');
  assert.equal(p.cash, 500);
  assert.equal(p.cashCurrency, 'rub');
  assert.equal(p.expectedYield, 12.34);
});

test('normalizePortfolio считает итог сам, если брокер не прислал totalAmountPortfolio', () => {
  const p = normalizePortfolio({
    positions: [{
      figi: 'BBG1',
      quantity: { units: '2', nano: 0 },
      currentPrice: { units: '10', nano: 0 },
    }],
  });
  assert.equal(p.totalValue, 20);
  assert.equal(p.cash, null);
  assert.equal(p.expectedYield, null);

  // Нулевой и отрицательный итог брокера — это тоже данные, а не повод
  // подменять их суммой позиций.
  const zero = normalizePortfolio({
    totalAmountPortfolio: { units: '0', nano: 0 },
    positions: [{ quantity: { units: '1', nano: 0 }, currentPrice: { units: '10', nano: 0 } }],
  });
  assert.equal(zero.totalValue, 0);
  const negative = normalizePortfolio({
    totalAmountPortfolio: { units: '-100', nano: 0 },
  });
  assert.equal(negative.totalValue, -100);

  // Без итога брокера свободные деньги тоже входят в стоимость портфеля.
  const withCash = normalizePortfolio({
    totalAmountCurrencies: { units: '5', nano: 0 },
    positions: [{ quantity: { units: '1', nano: 0 }, currentPrice: { units: '10', nano: 0 } }],
  });
  assert.equal(withCash.totalValue, 15);
  assert.equal(withCash.cash, 5);
});

test('normalizeOperations сортирует от новых к старым и разворачивает MoneyValue', () => {
  const ops = normalizeOperations({
    operations: [
      OPERATIONS.operations[0],
      {
        ...OPERATIONS.operations[0],
        id: 'op-2',
        date: '2024-02-01T10:00:00Z',
        description: undefined,
        type: 'Покупка',
        currency: 'usd',
        payment: { units: '-10', nano: 0 },
      },
    ],
  }, new Map([['uid-1', { ticker: 'SBER', name: 'Сбербанк' }]]));
  assert.equal(ops.length, 2);
  assert.equal(ops[0].id, 'op-2');
  assert.equal(ops[0].description, 'Покупка');
  assert.equal(ops[0].currency, 'usd');
  assert.equal(ops[1].payment, -1500);
  assert.equal(ops[1].commission, -1.5);
  assert.equal(ops[1].ticker, 'SBER');

  // Отсутствующая сумма — null, а не 0: UI покажет «—».
  const missing = normalizeOperations({ operations: [{ id: 'x', operationType: 'OPERATION_TYPE_INPUT' }] });
  assert.equal(missing[0].payment, null);
  assert.equal(missing[0].commission, null);
});

test('createRealAccount: без URL/токена контур выключен и не ходит в сеть', async () => {
  let called = false;
  const real = createRealAccount({
    config: { ...BASE_CONFIG, MCP_URL: null, MCP_TOKEN: null },
    httpsJson: async () => { called = true; return {}; },
  });
  assert.equal(real.status().enabled, false);
  await assert.rejects(
    () => real.listAccounts(),
    (e) => e.code === 'REAL_ACCOUNT_DISABLED',
  );
  assert.equal(called, false);
});

test('createRealAccount: MCP_READ_ONLY=0 — аварийный выключатель', () => {
  for (const value of [false, '0', 'false', 'off', 'no']) {
    const real = createRealAccount({
      config: { ...BASE_CONFIG, MCP_READ_ONLY: value },
      httpsJson: async () => ({}),
    });
    assert.equal(real.status().enabled, false, `выключатель не сработал: ${value}`);
  }
});

test('createRealAccount: токен уходит в Bearer, app-name — в x-app-name', async () => {
  const { calls, httpsJson } = makeFake();
  const real = createRealAccount({ config: BASE_CONFIG, httpsJson });
  const accounts = await real.listAccounts();
  assert.equal(accounts.length, 1);
  assert.equal(calls[0].url, 'https://example.test/rest/tinkoff.public.invest.api.contract.v1.UsersService/GetAccounts');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer secret-token');
  assert.equal(calls[0].opts.headers['x-app-name'], 'T-Start');
});

test('createRealAccount: портфель и операции только по разрешённому счёту', async () => {
  const { calls, httpsJson } = makeFake();
  const real = createRealAccount({ config: BASE_CONFIG, httpsJson });

  const p = await real.getPortfolio('acc-1');
  assert.equal(p.accountId, 'acc-1');
  assert.equal(p.readOnly, true);
  assert.equal(p.source, 'tinvest');
  assert.equal(p.positions[0].ticker, 'SBER');
  // Enum в REST — именем значения; lowercase брокер не примет.
  const portfolioCall = calls.find((c) => c.url.endsWith('OperationsService/GetPortfolio'));
  assert.equal(portfolioCall.opts.body.currency, 'RUB');

  const ops = await real.getOperations('acc-1', {
    from: '2024-01-01T00:00:00Z',
    to: '2024-02-01T00:00:00Z',
  });
  assert.equal(ops.operations.length, 1);
  assert.equal(ops.operations[0].ticker, 'SBER');
  assert.equal(ops.operations[0].payment, -1500);
});

test('createRealAccount: если UID не найден, карточка берётся по FIGI', async () => {
  const requests = [];
  const httpsJson = async (url, opts) => {
    if (url.endsWith('UsersService/GetAccounts')) return { accounts: [ACCOUNT] };
    if (url.endsWith('OperationsService/GetPortfolio')) {
      return {
        positions: [{
          instrumentUid: 'uid-missing',
          figi: 'BBG-FALLBACK',
          quantity: { units: '1', nano: 0 },
          currentPrice: { units: '10', nano: 0 },
        }],
      };
    }
    if (url.endsWith('InstrumentsService/GetInstrumentBy')) {
      requests.push(opts.body);
      if (opts.body.idType === 'INSTRUMENT_ID_TYPE_UID' || opts.body.id !== 'BBG-FALLBACK') {
        throw new Error('HTTP 404: not found');
      }
      return { instrument: { ticker: 'GAZP', name: 'Газпром', lot: 10 } };
    }
    throw new Error(`unexpected url: ${url}`);
  };
  const real = createRealAccount({ config: BASE_CONFIG, httpsJson });
  const p = await real.getPortfolio('acc-1');
  assert.equal(p.positions[0].ticker, 'GAZP');
  assert.ok(requests.some((r) => r.idType === 'INSTRUMENT_ID_TYPE_FIGI' && r.id === 'BBG-FALLBACK'));
});

test('createRealAccount: чужой accountId отклоняется даже при валидном токене', async () => {
  const { httpsJson } = makeFake();
  const real = createRealAccount({ config: BASE_CONFIG, httpsJson });
  await assert.rejects(
    () => real.getPortfolio('acc-2'),
    (e) => e.code === 'REAL_ACCOUNT_NOT_ALLOWED' && e.status === 403,
  );
});

test('createRealAccount: период операций больше года отклоняется до запроса', async () => {
  const { calls, httpsJson } = makeFake();
  const real = createRealAccount({ config: BASE_CONFIG, httpsJson });
  await assert.rejects(
    () => real.getOperations('acc-1', {
      from: '2010-01-01T00:00:00Z',
      to: '2024-01-01T00:00:00Z',
    }),
    (e) => e.code === 'BAD_REQUEST' && e.status === 400,
  );
  assert.ok(calls.every((c) => !c.url.endsWith('OperationsService/GetOperations')));
});

test('createRealAccount: 429 от брокера — отдельный безопасный код', async () => {
  const httpsJson = async (url) => {
    if (url.endsWith('UsersService/GetAccounts')) return { accounts: [ACCOUNT] };
    if (url.endsWith('OperationsService/GetPortfolio')) throw new Error('HTTP 429: too many requests');
    throw new Error(`unexpected url: ${url}`);
  };
  const real = createRealAccount({ config: BASE_CONFIG, httpsJson });
  await assert.rejects(
    () => real.getPortfolio('acc-1'),
    (e) => e.code === 'REAL_ACCOUNT_RATE_LIMITED' && e.status === 429,
  );
});

test('createRealAccount: allowlist логинов нечувствителен к регистру', () => {
  const { httpsJson } = makeFake();
  const real = createRealAccount({ config: BASE_CONFIG, httpsJson });
  assert.equal(real.isUserAllowed({ username: 'Alice' }), true);
  assert.equal(real.isUserAllowed({ username: 'bob' }), true);
  assert.equal(real.isUserAllowed({ username: 'eve' }), false);
  assert.equal(real.isUserAllowed(null), false);
});
