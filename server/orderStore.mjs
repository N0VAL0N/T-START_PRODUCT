// ===== Хранилище брокерских заявок =====
// Одна и та же логика работает в двух режимах:
//  - память (локальная разработка, тесты) — заявки теряются при рестарте;
//  - Postgres (прод/Vercel) — заявки переживают cold start и видны новому инстансу.
//
// orders.mjs не знает, где лежат данные: он получает store с async-методами.
// Это позволяет тестировать «рестарт» (два createOrders на одном store) и
// подменять хранилище без сети.

import { query, ensureSchema } from './db.mjs';

const ACTIVE_STATUSES = ['PENDING_CONFIRM', 'QUEUED'];

function toOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    accountId: row.account_id,
    ownerKey: row.user_key,
    ticker: row.ticker,
    instrumentId: row.instrument_id,
    lot: row.lot == null ? null : Number(row.lot),
    lots: row.lots == null ? null : Number(row.lots),
    quantity: row.quantity == null ? null : Number(row.quantity),
    direction: row.direction,
    price: row.price == null ? null : Number(row.price),
    estCost: row.est_cost == null ? null : Number(row.est_cost),
    createdAt: row.created_at ? new Date(row.created_at).getTime() : null,
    queuedAt: row.queued_at ? new Date(row.queued_at).getTime() : null,
    brokerOrderId: row.broker_order_id || null,
    brokerRequestId: row.broker_request_id || null,
    executingAt: row.executing_at ? new Date(row.executing_at).getTime() : null,
  };
}

// Разрешённые к обновлению поля: имена колонок берутся только отсюда,
// поэтому динамический UPDATE не может стать SQL-инъекцией.
const COLUMNS = {
  status: 'status',
  accountId: 'account_id',
  ownerKey: 'user_key',
  brokerOrderId: 'broker_order_id',
  brokerRequestId: 'broker_request_id',
  queuedAt: 'queued_at',
  executingAt: 'executing_at',
};

function buildSet(patch, firstParam = 1) {
  const sets = [];
  const values = [];
  let i = firstParam;
  for (const [key, column] of Object.entries(COLUMNS)) {
    if (patch[key] === undefined) continue;
    sets.push(`${column} = $${i++}`);
    values.push((key === 'queuedAt' || key === 'executingAt') ? new Date(patch[key]) : patch[key]);
  }
  return { sets, values };
}

export function createMemoryOrderStore() {
  const rows = new Map();

  return {
    async save(order) {
      rows.set(order.id, { ...order, updatedAt: Date.now() });
      return { ...order };
    },
    async get(id) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    async update(id, patch) {
      const row = rows.get(id);
      if (!row) return null;
      const next = { ...row, ...patch, updatedAt: Date.now() };
      rows.set(id, next);
      return { ...next };
    },
    async claim(id, fromStatus, patch) {
      const row = rows.get(id);
      if (!row || row.status !== fromStatus) return null;
      const next = { ...row, ...patch, updatedAt: Date.now() };
      rows.set(id, next);
      return { ...next };
    },
    async remove(id) {
      rows.delete(id);
    },
    async list(ownerKey = null) {
      const active = [...rows.values()]
        .filter((o) => ACTIVE_STATUSES.includes(o.status))
        .filter((o) => !ownerKey || o.ownerKey === ownerKey)
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        .map((o) => ({ ...o }));
      return {
        pending: active.filter((o) => o.status === 'PENDING_CONFIRM'),
        queued: active.filter((o) => o.status === 'QUEUED'),
      };
    },
    // QUEUED + зависшие EXECUTING: при повторе уходит тот же brokerRequestId.
    async listRecoverable(ownerKey = null, staleMs = 120_000) {
      const cut = Date.now() - staleMs;
      return [...rows.values()]
        .filter((o) => !ownerKey || o.ownerKey === ownerKey)
        .filter((o) => o.status === 'QUEUED' || (o.status === 'EXECUTING' && (o.updatedAt || 0) <= cut))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        .map((o) => ({ ...o }));
    },
  };
}

export function createDbOrderStore() {
  const ready = async () => {
    const ok = await ensureSchema();
    if (!ok) throw new Error('DB_UNAVAILABLE');
  };

  return {
    async save(order) {
      await ready();
      const { rows } = await query(
        `INSERT INTO orders
           (id, user_key, ticker, instrument_id, lot, lots, quantity, direction,
            price, est_cost, status, account_id, broker_order_id, broker_request_id,
            created_at, queued_at, executing_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         RETURNING *`,
        [
          order.id,
          order.ownerKey || null,
          order.ticker,
          order.instrumentId || null,
          order.lot,
          order.lots,
          order.quantity,
          order.direction,
          order.price,
          order.estCost,
          order.status,
          order.accountId || null,
          order.brokerOrderId || null,
          order.brokerRequestId || null,
          new Date(order.createdAt || Date.now()),
          order.queuedAt ? new Date(order.queuedAt) : null,
          order.executingAt ? new Date(order.executingAt) : null,
        ],
      );
      return toOrder(rows[0]);
    },

    async get(id) {
      await ready();
      const { rows } = await query('SELECT * FROM orders WHERE id = $1', [id]);
      return toOrder(rows[0]);
    },

    async update(id, patch) {
      await ready();
      const { sets, values } = buildSet(patch, 1);
      sets.push('updated_at = now()');
      values.push(id);
      const { rows } = await query(
        `UPDATE orders SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
        values,
      );
      return toOrder(rows[0]);
    },

    // Атомарный захват: только один инстанс переведёт PENDING_CONFIRM/QUEUED
    // в EXECUTING и отправит заявку брокеру. Второй получит null.
    async claim(id, fromStatus, patch) {
      await ready();
      const { sets, values } = buildSet(patch, 1);
      sets.push('updated_at = now()');
      values.push(id, fromStatus);
      const { rows } = await query(
        `UPDATE orders SET ${sets.join(', ')}
          WHERE id = $${values.length - 1} AND status = $${values.length}
          RETURNING *`,
        values,
      );
      return toOrder(rows[0]);
    },

    async remove(id) {
      await ready();
      await query('DELETE FROM orders WHERE id = $1', [id]);
    },

    async list(ownerKey = null) {
      await ready();
      const { rows } = await query(
        `SELECT * FROM orders
          WHERE status = ANY($1::text[])
            AND ($2::text IS NULL OR user_key = $2)
          ORDER BY created_at ASC`,
        [ACTIVE_STATUSES, ownerKey],
      );
      const active = rows.map(toOrder);
      return {
        pending: active.filter((o) => o.status === 'PENDING_CONFIRM'),
        queued: active.filter((o) => o.status === 'QUEUED'),
      };
    },

    // QUEUED + зависшие EXECUTING: повтор с тем же broker_request_id безопасен
    // даже если прошлый ответ брокера потерялся.
    async listRecoverable(ownerKey = null, staleMs = 120_000) {
      await ready();
      const { rows } = await query(
        `SELECT * FROM orders
          WHERE (status = 'QUEUED'
                 OR (status = 'EXECUTING' AND updated_at <= now() - ($2::int * interval '1 millisecond')))
            AND ($1::text IS NULL OR user_key = $1)
          ORDER BY created_at ASC`,
        [ownerKey, staleMs],
      );
      return rows.map(toOrder);
    },
  };
}
