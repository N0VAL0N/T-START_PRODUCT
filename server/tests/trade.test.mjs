// ===== Тесты математики сделок (applyTradeToState) =====
// Это ядро экономики: покупаем/продаём много раз, проверяем баланс, среднюю цену,
// investedTotal/realizedPnl и отказы. БД и сеть не нужны.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  START_BALANCE, MAX_HOLDING_ROWS, MAX_SHARES_PER_TRADE, applyTradeToState, holdingQty,
  sellExecutionPrice as serverSellPrice, SELL_SPREAD_RATE as SERVER_SPREAD_RATE,
} from '../state.mjs';
import {
  sellExecutionPrice as clientSellPrice, SELL_SPREAD_RATE as CLIENT_SPREAD_RATE,
} from '../../src/utils/trade.js';

const fresh = () => ({ balance: START_BALANCE });

const rows = (n) => Array.from({ length: n }, (_, i) => ({
  ticker: toTicker(i), name: `Бумага ${i}`, price: 100, qty: 1,
}));
function toTicker(i) {
  let n = i + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const codeOf = (fn) => {
  try { fn(); } catch (e) { return { code: e.code, status: e.status }; }
  return null;
};

test('покупка: списывает деньги, создаёт строку с человеческим именем', () => {
  const s = applyTradeToState(fresh(), { ticker: 'gazp', side: 'buy', qty: 2, price: 100.4, name: 'Газпром' });
  assert.equal(s.balance, 799.2);
  assert.deepEqual(s.portfolioStocks, [{ ticker: 'GAZP', name: 'Газпром', price: 100.4, qty: 2 }]);
  assert.equal(holdingQty(s.portfolioStocks, 'GAZP'), 2);
  assert.equal(s.portfolio, 200.8);
  assert.equal(s.investedTotal, 200.8);
  assert.equal(s.deals, 1);
});

test('докупка: остаётся одна строка, цена — средневзвешенная', () => {
  let s = applyTradeToState(fresh(), { ticker: 'GAZP', side: 'buy', qty: 2, price: 100, name: 'Газпром' });
  s = applyTradeToState(s, { ticker: 'GAZP', side: 'buy', qty: 1, price: 130, name: 'Газпром' });
  assert.equal(s.portfolioStocks.length, 1);
  assert.equal(s.portfolioStocks[0].qty, 3);
  assert.equal(s.portfolioStocks[0].price, 110);        // (100×2 + 130) / 3
  assert.equal(s.balance, START_BALANCE - 330);
  assert.equal(s.portfolio, 330);
  assert.equal(s.investedTotal, 330);
  assert.equal(s.deals, 2);
});

test('продажа: возвращает деньги, считает реализованный результат', () => {
  let s = applyTradeToState(fresh(), { ticker: 'GAZP', side: 'buy', qty: 3, price: 110, name: 'Газпром' });
  s = applyTradeToState(s, { ticker: 'GAZP', side: 'sell', qty: 1, price: 150 });
  assert.equal(s.balance, START_BALANCE - 330 + 150);
  assert.equal(s.realizedPnl, 40);                       // 150 − 110
  assert.equal(s.investedTotal, 220);                    // 330 − 110
  assert.equal(s.portfolio, 220);
  assert.equal(s.portfolioStocks[0].qty, 2);
});

test('продажа последней штуки убирает строку из портфеля', () => {
  let s = applyTradeToState(fresh(), { ticker: 'SBER', side: 'buy', qty: 1, price: 300, name: 'Сбербанк' });
  s = applyTradeToState(s, { ticker: 'SBER', side: 'sell', qty: 1, price: 320 });
  assert.deepEqual(s.portfolioStocks, []);
  assert.equal(s.portfolio, 0);
  assert.equal(s.investedTotal, 0);
  assert.equal(s.realizedPnl, 20);
  assert.equal(s.balance, START_BALANCE + 20);
});

test('после полной продажи доходность остаётся ненулевой (считается от пополнений)', () => {
  // depositedTotal = стартовый капитал; купили на все, продали дороже и вышли в кэш.
  let s = applyTradeToState(
    { balance: START_BALANCE, depositedTotal: START_BALANCE },
    { ticker: 'GAZP', side: 'buy', qty: 10, price: 100, name: 'Газпром' },
  );
  s = applyTradeToState(s, { ticker: 'GAZP', side: 'sell', qty: 10, price: 120 });
  assert.equal(s.investedTotal, 0, 'себестоимость обнулилась');
  assert.equal(s.portfolio, 0);
  assert.equal(s.realizedPnl, 200, 'прибыль зафиксирована');
  assert.equal(s.depositedTotal, START_BALANCE, 'сделки не меняют сумму пополнений');
  assert.equal(s.profitability, 20, '200 ₽ прибыли к 1000 ₽ пополнений');
});


test('продажа старой строки без qty работает как продажа одной штуки', () => {
  const legacy = { balance: 700, portfolioStocks: [{ ticker: 'GAZP', price: 100, qty: undefined }], investedTotal: 300 };
  const s = applyTradeToState(legacy, { ticker: 'GAZP', side: 'sell', qty: 1, price: 120 });
  assert.deepEqual(s.portfolioStocks, []);
  assert.equal(s.balance, 820);
  assert.equal(s.realizedPnl, 20);
  assert.equal(s.investedTotal, 200);                    // 300 − 100, не 0
});


test('покупка без денег отклоняется с точной нехваткой', () => {
  assert.deepEqual(
    codeOf(() => applyTradeToState({ balance: 1000 }, { ticker: 'GAZP', side: 'buy', qty: 2, price: 600 })),
    { code: 'INSUFFICIENT_FUNDS', status: 400 },
  );
  let needed = 0;
  try {
    applyTradeToState({ balance: 1000 }, { ticker: 'GAZP', side: 'buy', qty: 2, price: 600 });
  } catch (e) { needed = e.body?.needed; }
  assert.equal(needed, 200);
});

test('продажа больше остатка (и продажа того, чего нет) отклоняется', () => {
  const withTwo = applyTradeToState(fresh(), { ticker: 'GAZP', side: 'buy', qty: 2, price: 100, name: 'Газпром' });
  assert.deepEqual(codeOf(() => applyTradeToState(withTwo, { ticker: 'GAZP', side: 'sell', qty: 99, price: 100 })),
    { code: 'NOT_ENOUGH_SHARES', status: 400 });
  assert.deepEqual(codeOf(() => applyTradeToState(withTwo, { ticker: 'SBER', side: 'sell', qty: 1, price: 100 })),
    { code: 'NOT_ENOUGH_SHARES', status: 400 });
});

test('валидация входа: тикер, количество, цена, сторона', () => {
  assert.equal(codeOf(() => applyTradeToState(fresh(), { ticker: '', side: 'buy', qty: 1, price: 100 })).code, 'BAD_TICKER');
  assert.equal(codeOf(() => applyTradeToState(fresh(), { ticker: 'GAZP1', side: 'buy', qty: 1, price: 100 })).code, 'BAD_TICKER');
  for (const qty of [0, -3, MAX_SHARES_PER_TRADE + 1, 'abc', null]) {
    assert.equal(codeOf(() => applyTradeToState(fresh(), { ticker: 'GAZP', side: 'buy', qty, price: 100 })).code, 'BAD_QTY');
  }
  for (const price of [0, -5, 'abc', null]) {
    assert.equal(codeOf(() => applyTradeToState(fresh(), { ticker: 'GAZP', side: 'buy', qty: 1, price })).code, 'NO_PRICE');
  }
  assert.equal(codeOf(() => applyTradeToState(fresh(), { ticker: 'GAZP', side: 'hold', qty: 1, price: 100 })).code, 'BAD_SIDE');
});

test('портфель не даёт превысить лимит строк (вместо тихой потери бумаги)', () => {
  const full = { balance: 1_000_000, portfolioStocks: rows(MAX_HOLDING_ROWS) };
  const err = codeOf(() => applyTradeToState(full, { ticker: 'ZZZZ', side: 'buy', qty: 1, price: 10 }));
  assert.deepEqual(err, { code: 'PORTFOLIO_FULL', status: 409 });
  // а докупка существующей бумаги при полном портфеле разрешена
  const same = applyTradeToState(full, { ticker: 'A', side: 'buy', qty: 1, price: 10, name: 'Бумага 0' });
  assert.equal(same.portfolioStocks.length, MAX_HOLDING_ROWS);
  assert.equal(holdingQty(same.portfolioStocks, 'A'), 2);
});

test('после покупки portfolio == investedTotal (доходность считается от себестоимости)', () => {
  const s = applyTradeToState(fresh(), { ticker: 'GAZP', side: 'buy', qty: 4, price: 90, name: 'Газпром' });
  assert.equal(s.portfolio, s.investedTotal);
  assert.equal(s.profitability, 0);
});

test('позиции разных бумаг не смешиваются', () => {
  let s = applyTradeToState(fresh(), { ticker: 'GAZP', side: 'buy', qty: 1, price: 100, name: 'Газпром' });
  s = applyTradeToState(s, { ticker: 'SBER', side: 'buy', qty: 2, price: 200, name: 'Сбербанк' });
  assert.equal(s.portfolioStocks.length, 2);
  assert.equal(s.portfolio, 500);
  s = applyTradeToState(s, { ticker: 'GAZP', side: 'sell', qty: 1, price: 110 });
  assert.equal(s.portfolioStocks.length, 1);
  assert.equal(s.portfolioStocks[0].ticker, 'SBER');
  assert.equal(s.portfolio, 400);
  assert.equal(s.investedTotal, 400);
  assert.equal(s.realizedPnl, 10);
});

test('цена продажи клиента совпадает с серверной на всём диапазоне', () => {
  assert.equal(CLIENT_SPREAD_RATE, SERVER_SPREAD_RATE, 'ставка расхода не должна расходиться');
  for (let p = 0; p <= 20000; p += 1) {
    assert.equal(clientSellPrice(p), serverSellPrice(p), `цена ${p} ₽`);
  }
  // Краевые случаи: мусор и очень маленькие цены не дают 0/NaN в сделке.
  for (const p of [null, undefined, 'abc', -10, 0]) {
    assert.equal(clientSellPrice(p), serverSellPrice(p));
    assert.equal(clientSellPrice(p), 0);
  }
  assert.equal(clientSellPrice(1), 1, 'цена не может стать нулевой');
});

test('пол цены продажи не создаёт деньги на бумагах дешевле рубля', () => {
  // 0,50 ₽: продажа не может начислить 1 ₽ за штуку.
  assert.ok(clientSellPrice(0.5) <= 0.5);
  assert.equal(clientSellPrice(0.5), serverSellPrice(0.5));
  // Меньше копейки после спреда — сделка невозможна, а не «1 ₽ из воздуха».
  assert.equal(clientSellPrice(0.001), 0);
  assert.equal(serverSellPrice(0.001), 0);
});
