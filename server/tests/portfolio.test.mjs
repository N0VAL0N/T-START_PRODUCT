// ===== Тесты клиентской агрегации портфеля =====
// Dashboard/Portfolio/AssetDetail считают количество только через эти функции,
// поэтому проверяем их отдельно и сверяем с серверным holdingQty (защита от расхождений).
import test from 'node:test';
import assert from 'node:assert/strict';
import { holdingQty, aggregateHoldings, portfolioInvested } from '../../src/utils/portfolio.js';
import { holdingQty as serverHoldingQty } from '../state.mjs';

test('holdingQty: суммирует qty, старые записи считает за одну штуку', () => {
  const stocks = [
    { ticker: 'GAZP', qty: 2 },
    { ticker: 'gazp', qty: 3 },
    { ticker: 'GAZP' },
    { ticker: 'SBER', qty: 1 },
  ];
  assert.equal(holdingQty(stocks, 'GAZP'), 6);
  assert.equal(holdingQty(stocks, 'sber'), 1);
  assert.equal(holdingQty(stocks, 'LKOH'), 0);
  assert.equal(holdingQty(undefined, 'GAZP'), 0);
});

test('holdingQty: кривые qty (0, отрицательные, строки) не ломают счёт', () => {
  const stocks = [{ ticker: 'GAZP', qty: 0 }, { ticker: 'GAZP', qty: -2 }, { ticker: 'GAZP', qty: '4' }];
  assert.equal(holdingQty(stocks, 'GAZP'), 6); // 0/минус → 1 шт (legacy), строка '4' → 4
});

test('aggregateHoldings: сливает дубли и считает средневзвешенную цену', () => {
  const holdings = aggregateHoldings([
    { ticker: 'gazp', name: 'Газпром', price: 100, qty: 2 },
    { ticker: 'GAZP', price: 200, qty: 1 },
    { ticker: 'SBER', name: 'Сбербанк', price: 250, qty: 4 },
  ]);
  assert.equal(holdings.length, 2);
  const gazp = holdings.find((h) => h.ticker === 'GAZP');
  assert.equal(gazp.qty, 3);
  assert.equal(gazp.invested, 400);
  assert.equal(gazp.avgPrice, 133.33);       // 400 / 3 с копейками
  assert.equal(gazp.name, 'Газпром');
  assert.equal(holdings.find((h) => h.ticker === 'SBER').invested, 1000);
});

test('aggregateHoldings: пустой вход и строки без тикера', () => {
  assert.deepEqual(aggregateHoldings([]), []);
  assert.deepEqual(aggregateHoldings(null), []);
  assert.deepEqual(aggregateHoldings([{ ticker: '' }, null, { price: 10 }]), []);
});

test('portfolioInvested: себестоимость всех позиций', () => {
  assert.equal(portfolioInvested([{ ticker: 'GAZP', price: 100, qty: 2 }, { ticker: 'SBER', price: 50 }]), 250);
  assert.equal(portfolioInvested([]), 0);
});

test('клиент и сервер считают количество одинаково', () => {
  const fixtures = [
    [],
    [{ ticker: 'GAZP', price: 100 }],
    [{ ticker: 'GAZP', price: 100, qty: 7 }],
    [{ ticker: 'GAZP', qty: 2 }, { ticker: 'gazp', qty: 5 }, { ticker: 'SBER' }],
  ];
  for (const stocks of fixtures) {
    for (const ticker of ['GAZP', 'SBER', 'LKOH']) {
      assert.equal(holdingQty(stocks, ticker), serverHoldingQty(stocks, ticker), `${ticker} в ${JSON.stringify(stocks)}`);
    }
  }
});
