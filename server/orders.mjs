import { apiError } from './errors.mjs';

// Заявки живут в памяти процесса (MVP). Важное: у каждой заявки есть владелец
// (ownerKey — тот же ключ, что и у счёта песочницы). Без этого любой клиент мог
// подтвердить/отменить чужую заявку, зная её id.
export function createOrders({ investCall, fromQ, getQuote, resolveTradeableShare }) {
  const pendingOrders = new Map();
  const queuedOrders = new Map();
  let orderSeq = 1;
  const nextOrderId = () => `PO-${String(orderSeq++).padStart(4, '0')}`;

  function assertOwner(order, ownerKey) {
    if (!order) throw apiError('ORDER_NOT_FOUND', 'Заявка не найдена или уже исполнена.');
    if (order.ownerKey && ownerKey && order.ownerKey !== ownerKey) {
      throw apiError('ORDER_NOT_OWNED', 'Это заявка другого пользователя.');
    }
  }

  async function prepareOrder({ ticker, lots = 1, direction = 'BUY', ownerKey = null }) {
    const share = await resolveTradeableShare(ticker);
    const quote = await getQuote(share.ticker);
    const price = quote?.priceExact;
    if (price == null) throw apiError('NO_PRICE', `По ${share.ticker} сейчас нет цены.`);
    const quantity = share.lot * Number(lots || 1);
    const id = nextOrderId();
    const order = {
      id, status: 'PENDING_CONFIRM', accountId: null, ownerKey,
      ticker: share.ticker, instrumentId: share.uid || share.figi,
      lot: share.lot, lots: Number(lots || 1), quantity, direction, price,
      estCost: Math.round(price * quantity), createdAt: Date.now(),
    };
    pendingOrders.set(id, order);
    return order;
  }

  async function executeSandboxOrder(accountId, order) {
    try {
      const resp = await investCall('SandboxService/PostSandboxOrder', {
        accountId, instrumentId: order.instrumentId, quantity: String(order.quantity),
        direction: order.direction === 'SELL' ? 'ORDER_DIRECTION_SELL' : 'ORDER_DIRECTION_BUY',
        orderType: 'ORDER_TYPE_MARKET',
      });
      return { executed: true, tradeAvailable: true, order: { ...order, status: 'EXECUTED', accountId, orderId: resp?.orderId || null } };
    } catch (e) {
      return { executed: false, tradeAvailable: false, reason: e.message, order: { ...order, status: 'FAILED_TEMP', accountId } };
    }
  }

  async function confirmOrder(accountId, orderId, ownerKey = null) {
    const order = pendingOrders.get(orderId);
    assertOwner(order, ownerKey);
    pendingOrders.delete(orderId);
    const result = await executeSandboxOrder(accountId, order);
    if (result.executed) return result;
    return { executed: false, tradeAvailable: false, reason: result.reason, order: { ...order, status: 'COULD_QUEUE', accountId } };
  }

  function queueOrder(order, ownerKey = null) {
    if (!order?.id) throw apiError('ORDER_NOT_FOUND', 'Нечего ставить в очередь.');
    const q = { ...order, ownerKey: order.ownerKey || ownerKey, status: 'QUEUED', queuedAt: Date.now() };
    pendingOrders.delete(q.id);
    queuedOrders.set(q.id, q);
    return q;
  }

  /** Поставить в очередь уже существующую серверную заявку (с проверкой владельца). */
  function queueFromPending(orderId, ownerKey = null) {
    const order = pendingOrders.get(orderId);
    assertOwner(order, ownerKey);
    return queueOrder(order, ownerKey);
  }

  function cancelOrder(orderId, ownerKey = null) {
    const order = pendingOrders.get(orderId) || queuedOrders.get(orderId);
    assertOwner(order, ownerKey);
    pendingOrders.delete(orderId);
    queuedOrders.delete(orderId);
    return { ok: true };
  }

  function list(ownerKey) {
    const own = (m) => [...m.values()]
      .filter((o) => !o.ownerKey || !ownerKey || o.ownerKey === ownerKey)
      .map(({ ownerKey: _owner, ...rest }) => rest);
    return { pending: own(pendingOrders), queued: own(queuedOrders) };
  }

  async function retryQueued(ownerKey = null) {
    const results = [];
    for (const [id, order] of [...queuedOrders.entries()]) {
      if (order.ownerKey && ownerKey && order.ownerKey !== ownerKey) continue;
      const res = await executeSandboxOrder(order.accountId, order);
      if (res.executed) { queuedOrders.delete(id); results.push({ id, executed: true }); }
      else { results.push({ id, executed: false }); }
    }
    return results;
  }

  return { prepareOrder, confirmOrder, queueOrder, queueFromPending, cancelOrder, retryQueued, list, pendingOrders, queuedOrders };
}
