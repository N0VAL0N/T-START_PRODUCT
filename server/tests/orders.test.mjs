// ===== Тесты серверных заявок (штуки → лоты) =====
// Игровая экономика считает бумаги штуками, брокер — лотами. Пересчёт обязан
// происходить на сервере: для GAZP (lot = 10) покупка 2 шт. не должна превращаться
// в 20 бумаг у брокера. Сеть и БД не нужны — investCall/котировки подменяются.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrders, sharesToLots } from '../orders.mjs';
import { createMemoryOrderStore } from '../orderStore.mjs';

/** Стенд заявок: лот 10, цена 250.6 ₽ за штуку. */
function makeOrders({ store = createMemoryOrderStore() } = {}) {
  const calls = [];
  const orders = createOrders({
    investCall: async (method, payload) => {
      calls.push({ method, payload });
      return { orderId: 'broker-order-1' };
    },
    fromQ: () => 0,
    getQuote: async () => ({ priceExact: 250.6 }),
    resolveTradeableShare: async (ticker) => ({
      ticker: String(ticker).toUpperCase(),
      lot: 10,
      uid: 'uid-test',
    }),
    store,
  });
  return { orders, calls, store };
}

test('sharesToLots: остаток меньше лота отбрасывается', () => {
  assert.equal(sharesToLots(10, 10), 1);
  assert.equal(sharesToLots(19, 10), 1);
  assert.equal(sharesToLots(20, 10), 2);
  assert.equal(sharesToLots(25, 10), 2);
  assert.equal(sharesToLots(500, 1), 500);
});

test('sharesToLots: меньше лота → 0, битые входы → 0', () => {
  assert.equal(sharesToLots(9, 10), 0);
  assert.equal(sharesToLots(0, 10), 0);
  assert.equal(sharesToLots(-5, 10), 0);
  assert.equal(sharesToLots(Number.NaN, 10), 0);
  assert.equal(sharesToLots('abc', 10), 0);
});

test('sharesToLots: некорректный lot трактуется как 1', () => {
  assert.equal(sharesToLots(7, 0), 7);
  assert.equal(sharesToLots(7, null), 7);
  assert.equal(sharesToLots(7, 'abc'), 7);
});

test('заявка по штукам пересчитывается в лоты на сервере', async () => {
  const { orders } = makeOrders();
  const order = await orders.prepareOrder({ ticker: 'gazp', shares: 20, direction: 'BUY', ownerKey: 'u:1' });

  assert.equal(order.ticker, 'GAZP');
  assert.equal(order.lot, 10);
  assert.equal(order.lots, 2);
  assert.equal(order.quantity, 20);
  assert.equal(order.price, 250.6);
  assert.equal(order.estCost, 5012);
  assert.equal(order.status, 'PENDING_CONFIRM');
  assert.equal(order.ownerKey, 'u:1');
  assert.match(order.id, /^PO-[A-Z0-9]{10}$/);
  assert.match(order.brokerRequestId, /^[0-9a-f-]{36}$/);
});

test('некратное лоту количество отклоняется до создания заявки', async () => {
  const { orders, calls } = makeOrders();
  await assert.rejects(
    () => orders.prepareOrder({ ticker: 'GAZP', shares: 12, direction: 'BUY', ownerKey: 'u:1' }),
    (e) => e.code === 'LOT_NOT_MULTIPLE' && e.status === 409 && e.body?.lot === 10 && e.body?.nearestLots === 1,
  );
  assert.equal(calls.length, 0);
  assert.equal((await orders.list('u:1')).pending.length, 0);
});

test('меньше одного лота → LOT_TOO_SMALL, брокерская ручка не вызывается', async () => {
  const { orders, calls } = makeOrders();
  await assert.rejects(
    () => orders.prepareOrder({ ticker: 'GAZP', shares: 9, direction: 'BUY', ownerKey: 'u:1' }),
    (e) => e.code === 'LOT_TOO_SMALL' && e.status === 409 && e.body?.lot === 10 && e.body?.qty === 9,
  );
  assert.equal(calls.length, 0);
  assert.equal((await orders.list('u:1')).pending.length, 0);
});

test('лоты без штук работают как раньше: quantity = lot × lots', async () => {
  const { orders } = makeOrders();
  const order = await orders.prepareOrder({ ticker: 'GAZP', lots: 2, direction: 'SELL', ownerKey: 'u:1' });
  assert.equal(order.lots, 2);
  assert.equal(order.quantity, 20);
  assert.equal(order.direction, 'SELL');
});

test('confirmOrder отправляет брокеру лоты и ключ идемпотентности', async () => {
  const { orders, calls } = makeOrders();
  const order = await orders.prepareOrder({ ticker: 'GAZP', shares: 20, direction: 'BUY', ownerKey: 'u:1' });
  assert.equal(order.quantity, 20);
  assert.equal(order.lots, 2);

  const result = await orders.confirmOrder('acc-1', order.id, 'u:1');
  assert.equal(result.executed, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'SandboxService/PostSandboxOrder');
  assert.equal(calls[0].payload.accountId, 'acc-1');
  assert.equal(calls[0].payload.quantity, '2', 'в API уходит число лотов, не штук');
  assert.equal(calls[0].payload.orderId, order.brokerRequestId, 'ключ идемпотентности стабилен');
  assert.equal(calls[0].payload.direction, 'ORDER_DIRECTION_BUY');
  assert.equal((await orders.list('u:1')).pending.length, 0);
});

test('чужой ownerKey не может подтвердить заявку', async () => {
  const { orders, calls } = makeOrders();
  const order = await orders.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  await assert.rejects(
    () => orders.confirmOrder('acc-2', order.id, 'u:2'),
    (e) => e.code === 'ORDER_NOT_OWNED' && e.status === 403,
  );
  assert.equal(calls.length, 0);
  assert.equal((await orders.list('u:1')).pending.length, 1);
});

test('list фильтрует по владельцу и не отдаёт ownerKey', async () => {
  const { orders } = makeOrders();
  const mine = await orders.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  await orders.prepareOrder({ ticker: 'SBER', shares: 10, direction: 'BUY', ownerKey: 'u:2' });

  const list = await orders.list('u:1');
  assert.equal(list.pending.length, 1);
  assert.equal(list.pending[0].id, mine.id);
  assert.equal('ownerKey' in list.pending[0], false);
});

test('рестарт: новый инстанс видит PENDING_CONFIRM и QUEUED из хранилища', async () => {
  const store = createMemoryOrderStore();
  const first = makeOrders({ store });
  const pending = await first.orders.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  const queued = await first.orders.prepareOrder({ ticker: 'SBER', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  await first.orders.queueOrder(queued, 'u:1');

  // Новый createOrders — эмуляция cold start: памяти первого инстанса у него нет.
  const second = makeOrders({ store });
  const list = await second.orders.list('u:1');
  assert.deepEqual(list.pending.map((o) => o.id), [pending.id]);
  assert.deepEqual(list.queued.map((o) => o.id), [queued.id]);
});

test('неизвестный исход брокера не считается отказом: заявка остаётся QUEUED', async () => {
  const store = createMemoryOrderStore();
  const calls = [];
  const orders = createOrders({
    investCall: async (method, payload) => {
      calls.push({ method, payload });
      throw new Error('The operation was aborted due to timeout');
    },
    fromQ: () => 0,
    getQuote: async () => ({ priceExact: 250.6 }),
    resolveTradeableShare: async (ticker) => ({ ticker, lot: 10, uid: 'uid-test' }),
    store,
  });
  const order = await orders.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  const result = await orders.confirmOrder('acc-1', order.id, 'u:1');
  assert.equal(result.executed, false);
  assert.equal(result.outcomeUnknown, true);
  assert.equal(result.order.status, 'QUEUED');
  const recoverable = await store.listRecoverable('u:1', 0);
  assert.deepEqual(recoverable.map((o) => o.id), [order.id]);
});

test('retryQueued: новый инстанс исполняет QUEUED из общего хранилища', async () => {
  const store = createMemoryOrderStore();
  const first = makeOrders({ store });
  const queued = await first.orders.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  await first.orders.queueOrder({ ...queued, accountId: 'acc-1' }, 'u:1');
  await store.update(queued.id, { accountId: 'acc-1' });

  const second = makeOrders({ store });
  const results = await second.orders.retryQueued('u:1');
  assert.deepEqual(results, [{ id: queued.id, executed: true }]);
  assert.equal(second.calls.length, 1, 'заявка ушла брокеру ровно один раз');
  assert.equal((await second.orders.list('u:1')).queued.length, 0);
});

test('retryQueued: определённый 400 становится FAILED_TEMP и больше не подбирается', async () => {
  const store = createMemoryOrderStore();
  const orders = createOrders({
    investCall: async () => { throw new Error('HTTP 400: instrument not available'); },
    fromQ: () => 0,
    getQuote: async () => ({ priceExact: 250.6 }),
    resolveTradeableShare: async (ticker) => ({ ticker, lot: 10, uid: 'uid-test' }),
    store,
  });
  const order = await orders.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  await orders.queueOrder(order, 'u:1');
  await store.update(order.id, { accountId: 'acc-1' });

  const first = await orders.retryQueued('u:1');
  assert.equal(first[0].executed, false);
  assert.equal(first[0].definite, true);
  assert.equal((await store.get(order.id)).status, 'FAILED_TEMP');
  assert.equal((await store.listRecoverable('u:1', 0)).length, 0, 'отказ не возвращается в очередь');

  const second = await orders.retryQueued('u:1');
  assert.deepEqual(second, [], 'повторный вызов не трогает терминальный отказ');
});

test('зависший EXECUTING подбирается и повторяет ТОТ ЖЕ orderId', async () => {
  const store = createMemoryOrderStore();
  const calls = [];
  const orders = createOrders({
    investCall: async (method, payload) => {
      calls.push({ method, payload });
      return { orderId: 'broker-1' };
    },
    fromQ: () => 0,
    getQuote: async () => ({ priceExact: 250.6 }),
    resolveTradeableShare: async (ticker) => ({ ticker, lot: 10, uid: 'uid-test' }),
    store,
  });
  const order = await orders.prepareOrder({ ticker: 'GAZP', shares: 10, direction: 'BUY', ownerKey: 'u:1' });
  await store.update(order.id, { status: 'EXECUTING', accountId: 'acc-1' });
  // Искусственно «старим» захват, чтобы recovery увидел его сразу.
  await store.update(order.id, { executingAt: 0, updatedAt: 0 });

  const results = await orders.retryQueued('u:1', { staleMs: 0 });
  assert.deepEqual(results, [{ id: order.id, executed: true }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.quantity, '1');
  assert.equal(calls[0].payload.orderId, order.brokerRequestId);
});
