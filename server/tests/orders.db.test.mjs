// ===== Брокерские заявки в Postgres =====
// Проверяет то, что не видно юнит-тестам с памятью: prepareOrder реально пишет
// строку, новый инстанс читает её из БД, а confirm атомарно захватывает заявку.
// По умолчанию пропускается; запуск: RUN_DB_TESTS=1 npm test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../config.mjs';
import { initDb, closeDb } from '../db.mjs';
import { createDbOrderStore } from '../orderStore.mjs';
import { createOrders } from '../orders.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const cfg = createConfig(root);
const enabled = process.env.RUN_DB_TESTS === '1' && !!cfg.DATABASE_URL;

test('БД заявок: prepareOrder виден новому инстансу, confirm не исполняет дважды', { skip: !enabled }, async () => {
  initDb(cfg);
  const store = createDbOrderStore();
  const calls = [];
  const deps = {
    investCall: async (method, payload) => {
      calls.push({ method, payload });
      return { orderId: 'broker-order-db' };
    },
    fromQ: () => 0,
    getQuote: async () => ({ priceExact: 250.6 }),
    resolveTradeableShare: async (ticker) => ({
      ticker: String(ticker).toUpperCase(),
      lot: 10,
      uid: 'uid-db-test',
    }),
  };
  const ownerKey = `u:db-test-${Date.now().toString(36)}`;
  let orderId = null;

  try {
    const first = createOrders({ ...deps, store });
    const order = await first.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey });
    orderId = order.id;

    // Новый инстанс модуля не имеет памяти первого — заявку должен найти в БД.
    const second = createOrders({ ...deps, store });
    const before = await second.list(ownerKey);
    assert.deepEqual(before.pending.map((o) => o.id), [order.id]);
    assert.equal('ownerKey' in before.pending[0], false);

    const confirmed = await second.confirmOrder('acc-db-test', order.id, ownerKey);
    assert.equal(confirmed.executed, true);
    assert.equal(calls.length, 1, 'брокеру ушла ровно одна заявка');

    // Повторное подтверждение уже исполненной заявки не должно дёргать брокера.
    await assert.rejects(
      () => second.confirmOrder('acc-db-test', order.id, ownerKey),
      (e) => e.code === 'ORDER_NOT_FOUND',
    );
    assert.equal(calls.length, 1);

    const after = await second.list(ownerKey);
    assert.equal(after.pending.length, 0, 'исполненная заявка уходит из очереди');
  } finally {
    if (orderId) await store.remove(orderId);
    await closeDb();
  }
});
