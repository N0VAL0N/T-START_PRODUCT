import { randomUUID } from 'node:crypto';
import { apiError } from './errors.mjs';
import { createMemoryOrderStore } from './orderStore.mjs';

/**
 * Сколько целых лотов покрывает количество штук.
 * Брокер принимает только кратные лоту заявки: 12 шт. при lot = 10 → 1 лот (10 шт.).
 * 0 — штук меньше одного лота: такую заявку отправлять нельзя.
 * Чистая функция без сети/БД — поэтому её удобно проверять юнит-тестами.
 */
export function sharesToLots(shares, lot) {
  const s = Math.floor(Number(shares));
  const l = Math.max(1, Math.floor(Number(lot) || 1));
  if (!Number.isFinite(s) || s < 1) return 0;
  return Math.floor(s / l);
}

// Заявки живут в хранилище (store): память без БД или таблица orders в Postgres.
// Важное: у каждой заявки есть владелец (ownerKey — тот же ключ, что и у счёта
// песочницы). Без этого любой клиент мог подтвердить/отменить чужую заявку, зная id.
export function createOrders({ investCall, fromQ, getQuote, resolveTradeableShare, store = createMemoryOrderStore() }) {
  // Случайный id вместо счётчика процесса: после рестарта счётчик начинался бы
  // заново и мог выдать id уже существующей заявки.
  const nextOrderId = () => `PO-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;

  function assertOwner(order, ownerKey) {
    if (!order) throw apiError('ORDER_NOT_FOUND', 'Заявка не найдена или уже исполнена.');
    // Если у заявки есть владелец, анонимный клиент (ownerKey = null) тоже не должен
    // её подтверждать: иначе знание id обходило бы проверку.
    if (order.ownerKey && order.ownerKey !== ownerKey) {
      throw apiError('ORDER_NOT_OWNED', 'Это заявка другого пользователя.');
    }
  }

  function publicOrder(order) {
    if (!order) return order;
    const { ownerKey: _owner, ...rest } = order;
    return rest;
  }

  /**
   * Подготовить заявку. Количество можно передать в лотах (`lots`) или в штуках
   * (`shares`) — второе приходит из игровой экономики, где всё считается штуками.
   * Пересчёт штук в лоты делаем на сервере: `lot` берётся из справочника MOEX,
   * клиентскому значению доверять нельзя (иначе брокеру уйдёт в lot раз больше бумаг).
   */
  async function prepareOrder({ ticker, lots = 1, shares = null, direction = 'BUY', ownerKey = null }) {
    const share = await resolveTradeableShare(ticker);
    const quote = await getQuote(share.ticker);
    const price = quote?.priceExact;
    if (price == null) throw apiError('NO_PRICE', `По ${share.ticker} сейчас нет цены.`);
    const lot = Math.max(1, Math.floor(Number(share.lot) || 1));
    const sharesRequested = shares != null ? Math.floor(Number(shares)) : null;
    const lotsRequested = shares != null
      ? sharesToLots(shares, lot)
      : Math.max(1, Math.floor(Number(lots) || 1));
    if (lotsRequested < 1) {
      throw apiError('LOT_TOO_SMALL', `Минимальный лот по ${share.ticker} — ${lot} шт.`, 409, {
        body: { lot, qty: shares },
      });
    }
    // Раньше 25 шт. при лоте 10 молча превращались в 20 шт. у брокера, а игра
    // списывала 25. Теперь остаток лота — явная ошибка ДО любой сделки.
    if (sharesRequested != null && sharesRequested !== lot * lotsRequested) {
      throw apiError('LOT_NOT_MULTIPLE', `По ${share.ticker} можно торговать кратно ${lot} шт.`, 409, {
        body: { lot, qty: shares, nearestLots: lotsRequested },
      });
    }
    const quantity = lot * lotsRequested;
    const id = nextOrderId();
    const order = {
      id, status: 'PENDING_CONFIRM', accountId: null, ownerKey,
      ticker: share.ticker, instrumentId: share.uid || share.figi,
      lot, lots: lotsRequested, quantity, direction, price,
      // order_id у T-Invest — ключ идемпотентности. Один и тот же ключ при
      // повторе после таймаута не должен создать вторую рыночную заявку.
      brokerRequestId: randomUUID(),
      estCost: Math.round(price * quantity), createdAt: Date.now(),
    };
    await store.save(order);
    return order;
  }

  // T-Invest вернул 4xx — заявка точно не принята. Сетевой таймаут/5xx —
  // исход неизвестен: брокер мог исполнить заявку, не успев отдать ответ.
  function isDefiniteBrokerRejection(error) {
    const m = /^HTTP\s+(\d{3})\b/.exec(String(error?.message || ''));
    if (!m) return false;
    const status = Number(m[1]);
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
  }

  // Чистое исполнение у брокера: статус заявки меняет только confirmOrder/retryQueued,
  // чтобы после падения сети в БД остался понятный статус, а не «полу-исполнено».
  // quantity у SandboxService/PostSandboxOrder — ЛОТЫ, не штуки.
  async function executeSandboxOrder(accountId, order) {
    try {
      const resp = await investCall('SandboxService/PostSandboxOrder', {
        accountId,
        instrumentId: order.instrumentId,
        quantity: String(order.lots),
        orderId: order.brokerRequestId,
        direction: order.direction === 'SELL' ? 'ORDER_DIRECTION_SELL' : 'ORDER_DIRECTION_BUY',
        orderType: 'ORDER_TYPE_MARKET',
      });
      return { executed: true, tradeAvailable: true, brokerOrderId: resp?.orderId || null };
    } catch (e) {
      const definite = isDefiniteBrokerRejection(e);
      return {
        executed: false,
        tradeAvailable: false,
        definite,
        reason: e.message,
      };
    }
  }

  // Старые заявки в БД могли быть созданы до появления brokerRequestId.
  // Перед отправкой выдаём ключ один раз и сохраняем его в строке, чтобы
  // повтор после таймаута использовал тот же orderId.
  async function ensureBrokerRequestId(order) {
    if (order.brokerRequestId) return order;
    const brokerRequestId = randomUUID();
    const saved = await store.update(order.id, { brokerRequestId });
    return { ...order, ...saved, brokerRequestId };
  }

  async function confirmOrder(accountId, orderId, ownerKey = null) {
    const order = await store.get(orderId);
    assertOwner(order, ownerKey);
    if (order.status !== 'PENDING_CONFIRM') {
      throw apiError('ORDER_NOT_FOUND', 'Заявка не найдена или уже исполнена.');
    }

    // Атомарный захват: между чтением и отправкой брокеру другой инстанс мог
    // подтвердить ту же заявку. claim переводит только PENDING_CONFIRM → EXECUTING.
    const claimed = await store.claim(orderId, 'PENDING_CONFIRM', {
      status: 'EXECUTING', accountId, executingAt: Date.now(),
    });
    if (!claimed) throw apiError('ORDER_NOT_FOUND', 'Заявка уже исполняется или исполнена.');

    const result = await executeSandboxOrder(accountId, await ensureBrokerRequestId(claimed));
    if (result.executed) {
      const saved = await store.update(orderId, {
        status: 'EXECUTED', accountId, brokerOrderId: result.brokerOrderId,
      });
      return { executed: true, tradeAvailable: true, order: publicOrder(saved) };
    }

    // Неизвестный исход (таймаут/сеть/5xx) нельзя считать отказом: заявка могла
    // исполниться. Оставляем её в QUEUED; повтор отправит ТОТ ЖЕ orderId
    // (ключ идемпотентности), поэтому второй рыночной заявки не возникнет.
    const nextStatus = result.definite ? 'FAILED_TEMP' : 'QUEUED';
    const saved = await store.update(orderId, {
      status: nextStatus,
      accountId,
      ...(nextStatus === 'QUEUED' ? { queuedAt: Date.now() } : {}),
    });
    return {
      executed: false,
      tradeAvailable: false,
      reason: result.reason,
      outcomeUnknown: !result.definite,
      order: publicOrder(saved),
    };
  }

  async function queueOrder(order, ownerKey = null) {
    if (!order?.id) throw apiError('ORDER_NOT_FOUND', 'Нечего ставить в очередь.');
    // В очередь можно поставить только заявку, которую создал сервер. Раньше
    // объект из тела запроса принимался на веру — так можно было подделать тикер/лоты.
    const existing = await store.get(order.id);
    if (!existing) throw apiError('ORDER_NOT_FOUND', 'Заявка не найдена.');
    assertOwner(existing, ownerKey);
    if (!['PENDING_CONFIRM', 'FAILED_TEMP', 'COULD_QUEUE', 'QUEUED'].includes(existing.status)) {
      throw apiError('ORDER_NOT_FOUND', 'Заявка уже исполнена или отменена.');
    }
    if (existing.status === 'QUEUED') return publicOrder(existing);

    // claim, а не update: если параллельно пришло подтверждение, статус уже
    // сменился и заявку нельзя «вернуть» в очередь поверх EXECUTING.
    const q = await store.claim(order.id, existing.status, {
      status: 'QUEUED',
      ownerKey: existing.ownerKey || ownerKey || null,
      accountId: existing.accountId || order.accountId || null,
      queuedAt: Date.now(),
    });
    if (!q) throw apiError('ORDER_NOT_FOUND', 'Статус заявки уже изменился.');
    return publicOrder(q);
  }

  /** Поставить в очередь уже существующую серверную заявку (с проверкой владельца). */
  async function queueFromPending(orderId, ownerKey = null) {
    const order = await store.get(orderId);
    assertOwner(order, ownerKey);
    if (order.status !== 'PENDING_CONFIRM') {
      throw apiError('ORDER_NOT_FOUND', 'Заявка не найдена или уже исполнена.');
    }
    return queueOrder(order, ownerKey);
  }

  async function cancelOrder(orderId, ownerKey = null) {
    const order = await store.get(orderId);
    assertOwner(order, ownerKey);
    if (!['PENDING_CONFIRM', 'QUEUED'].includes(order.status)) {
      throw apiError('ORDER_NOT_FOUND', 'Заявка не найдена или уже исполнена.');
    }
    // Отмена тоже атомарная: не перезаписываем EXECUTED, если брокер уже ответил.
    const canceled = await store.claim(orderId, order.status, { status: 'CANCELLED' });
    if (!canceled) throw apiError('ORDER_NOT_FOUND', 'Статус заявки уже изменился.');
    return { ok: true };
  }

  async function list(ownerKey) {
    const active = await store.list(ownerKey);
    return {
      pending: active.pending.map(publicOrder),
      queued: active.queued.map(publicOrder),
    };
  }

  // После рестарта/на другом инстансе очередь читается из store (в проде — из БД),
  // а не из памяти процесса. Захват QUEUED → EXECUTING не даёт исполнить дважды.
  // Зависшие EXECUTING старше 2 минут тоже подбираем: повтор идёт с тем же orderId.
  async function retryQueued(ownerKey = null, { staleMs = 120_000 } = {}) {
    const results = [];
    const queued = typeof store.listRecoverable === 'function'
      ? await store.listRecoverable(ownerKey, staleMs)
      : (await store.list(ownerKey)).queued;
    for (const order of queued) {
      if (!order.accountId) {
        results.push({ id: order.id, executed: false, reason: 'NO_ACCOUNT' });
        continue;
      }
      const claimed = await store.claim(order.id, order.status, {
        status: 'EXECUTING', accountId: order.accountId, executingAt: Date.now(),
      });
      if (!claimed) continue; // другой инстанс уже забрал заявку
      const res = await executeSandboxOrder(order.accountId, await ensureBrokerRequestId(claimed));
      if (res.executed) {
        await store.update(order.id, {
          status: 'EXECUTED', accountId: order.accountId, brokerOrderId: res.brokerOrderId,
        });
        results.push({ id: order.id, executed: true });
      } else if (res.definite) {
        // Брокер явно отказал (4xx): повторять бессмысленно, иначе очередь
        // вечно крутит одну и ту же отклонённую заявку.
        await store.update(order.id, {
          status: 'FAILED_TEMP', accountId: order.accountId,
        });
        results.push({ id: order.id, executed: false, definite: true, reason: res.reason });
      } else {
        // Неизвестный исход (таймаут/сеть/5xx): следующий retry отправит тот же orderId.
        await store.update(order.id, {
          status: 'QUEUED', accountId: order.accountId, queuedAt: Date.now(),
        });
        results.push({ id: order.id, executed: false, definite: false, reason: res.reason });
      }
    }
    return results;
  }

  return { prepareOrder, confirmOrder, queueOrder, queueFromPending, cancelOrder, retryQueued, list, store };
}
