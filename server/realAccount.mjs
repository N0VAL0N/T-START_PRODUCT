// ===== Реальный счёт: отдельный контур только для чтения =====
// Не смешивается с игровой экономикой (user_state) и песочницей (SandboxService).
// Токен брокера живёт только в серверном ENV и никогда не уходит в браузер.
// Разрешены только read-only методы: заявки/пополнения здесь физически невозможны.
import { fromQ } from './utils.mjs';
import { apiError } from './errors.mjs';

const CONTRACT = 'tinkoff.public.invest.api.contract.v1';

// Белый список методов. Любой вызов вне списка — ошибка, даже если токен
// технически позволяет торговлю. Это второй барьер после read-only токена.
const READ_METHODS = new Set([
  'UsersService/GetAccounts',
  'OperationsService/GetPortfolio',
  'OperationsService/GetOperations',
  'InstrumentsService/GetInstrumentBy',
]);

const ACCOUNTS_TTL_MS = 5 * 60 * 1000;
const PORTFOLIO_TTL_MS = 30 * 1000;
const OPERATIONS_TTL_MS = 60 * 1000;
const INSTRUMENT_TTL_MS = 6 * 60 * 60 * 1000;
// Не держим ответ функции Vercel (10 с) из-за сотни карточек инструментов.
// Если брокер не успел — отдаём позиции без тикеров, кэш догреется позже.
const INSTRUMENT_BUDGET_MS = 3000;

/** Приводит ответ UsersService/GetAccounts к безопасному виду для клиента. */
export function normalizeAccounts(data) {
  return (data?.accounts || [])
    .filter((a) => a && a.id
      && a.status !== 'ACCOUNT_STATUS_CLOSED'
      && a.accessLevel !== 'ACCOUNT_ACCESS_LEVEL_NO_ACCESS')
    .map((a) => ({
      id: a.id,
      name: a.name || a.id,
      type: a.type || null,
      status: a.status || null,
      accessLevel: a.accessLevel || null,
      openedDate: a.openedDate || null,
      closedDate: a.closedDate || null,
    }));
}

/**
 * Портфель брокера → плоская модель для UI.
 * instruments: Map<instrumentUid|figi, { ticker, name, lot, instrumentType }>.
 */
export function normalizePortfolio(data, instruments = new Map()) {
  const positions = (data?.positions || []).map((p) => {
    if (!p) return null;
    // UID — основной ключ, FIGI — запасной: брокер может не знать один из них.
    const inst = (p.instrumentUid && instruments.get(p.instrumentUid))
      || (p.figi && instruments.get(p.figi))
      || null;
    const quantity = fromQ(p.quantity);
    const currentPrice = fromQ(p.currentPrice);
    const averagePrice = fromQ(p.averagePositionPrice);
    return {
      instrumentUid: p.instrumentUid || null,
      figi: p.figi || null,
      ticker: inst?.ticker || p.ticker || null,
      name: inst?.name || p.name || null,
      instrumentType: inst?.instrumentType || null,
      lot: Number(inst?.lot || 1),
      quantity,
      averagePrice,
      currentPrice,
      value: Number((quantity * currentPrice).toFixed(2)),
      currency: p.currentPrice?.currency || p.averagePositionPrice?.currency || 'rub',
    };
  }).filter(Boolean);
  // Нет поля cash — честный null (в UI «—»), а не выдуманный ноль.
  const hasCash = data?.totalAmountCurrencies != null;
  const cash = hasCash ? fromQ(data.totalAmountCurrencies) : null;
  // 0 и отрицательный итог — валидные значения (пустой счёт, маржинальная
  // позиция), поэтому проверяем наличие поля, а не «больше нуля».
  const hasBrokerTotal = data?.totalAmountPortfolio != null;
  const totalValue = hasBrokerTotal
    ? Number(fromQ(data.totalAmountPortfolio).toFixed(2))
    // Если итога нет, считаем сами: бумаги + свободные деньги.
    : Number((positions.reduce((sum, p) => sum + p.value, 0) + (cash || 0)).toFixed(2));
  const cashCurrency = data?.totalAmountCurrencies?.currency || null;
  const currency = data?.totalAmountPortfolio?.currency
    || cashCurrency
    || positions[0]?.currency
    || 'rub';
  return {
    totalValue,
    currency,
    cash,
    cashCurrency: cashCurrency || (hasCash ? currency : null),
    // Нет поля — null (UI «—»): 0% был бы выдуманной доходностью.
    expectedYield: data?.expectedYield != null ? fromQ(data.expectedYield) : null,
    positions,
  };
}

/** Операции брокера → плоская модель. Сортируем от новых к старым. */
export function normalizeOperations(data, instruments = new Map()) {
  return (data?.operations || [])
    .map((o) => {
      if (!o) return null;
      const inst = (o.instrumentUid && instruments.get(o.instrumentUid))
        || (o.figi && instruments.get(o.figi))
        || null;
      return {
        id: o.id || null,
        type: o.operationType || null,
        state: o.state || null,
        date: o.date || null,
        ticker: inst?.ticker || null,
        name: inst?.name || null,
        instrumentUid: o.instrumentUid || null,
        figi: o.figi || null,
        quantity: Number(o.quantity || 0),
        // null (а не 0), если брокер не прислал сумму: UI покажет «—».
        price: o.price != null ? fromQ(o.price) : null,
        payment: o.payment != null ? fromQ(o.payment) : null,
        commission: o.commission != null ? fromQ(o.commission) : null,
        currency: o.payment?.currency || o.currency || 'rub',
        // В OperationsService/GetOperations текстовое описание лежит в type
        // (в cursor-версии — в description).
        description: o.description || o.type || null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
}

export function createRealAccount({ config, httpsJson }) {
  const baseUrl = String(config.MCP_URL || '').trim().replace(/\/+$/, '');
  const token = config.MCP_TOKEN ? String(config.MCP_TOKEN).trim() : null;
  const appName = config.MCP_APP_NAME || config.APP_NAME || 'T-Start';
  const fixedAccountId = config.MCP_ACCOUNT_ID ? String(config.MCP_ACCOUNT_ID).trim() : null;
  // Принимаем и boolean (тесты/код), и строки из ENV: 0/false/off/no.
  const readOnly = !(config.MCP_READ_ONLY === false
    || ['0', 'false', 'off', 'no'].includes(String(config.MCP_READ_ONLY ?? '').trim().toLowerCase()));
  // MCP_READ_ONLY=0 — аварийный выключатель: контур целиком выключен,
  // даже если URL и токен заданы.
  const enabled = Boolean(baseUrl && token && readOnly);
  const allowedUsers = String(config.MCP_ALLOWED_USERS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const cache = new Map();
  const instrumentsCache = new Map();
  // Одинаковые карточки из портфеля и операций запрашиваются параллельно —
  // дедуплицируем и сами запросы, а не только готовый кэш.
  const instrumentsPending = new Map();

  function cacheGet(key, ttlMs) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    return null;
  }

  function cacheSet(key, value) {
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  async function call(method, body = {}) {
    if (!enabled) {
      throw apiError(
        'REAL_ACCOUNT_DISABLED',
        'Реальный счёт не настроен: на сервере нет MCP_URL и/или MCP_TOKEN.',
        503,
      );
    }
    if (!READ_METHODS.has(method)) {
      throw apiError('REAL_ACCOUNT_READ_ONLY', 'Реальный счёт доступен только для чтения.', 403);
    }
    try {
      return await httpsJson(`${baseUrl}/${CONTRACT}.${method}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'x-app-name': appName,
          Accept: 'application/json',
        },
        body,
      });
    } catch (e) {
      const message = String(e?.message || '');
      // Наружу — только безопасный код. Текст апстрима может содержать детали.
      console.warn('[real] upstream error:', method, message.slice(0, 160));
      if (/^HTTP\s+401\b/.test(message)) {
        throw apiError('REAL_ACCOUNT_AUTH', 'Токен реального счёта отклонён брокером.', 401);
      }
      if (/^HTTP\s+403\b/.test(message)) {
        throw apiError('REAL_ACCOUNT_FORBIDDEN', 'У токена нет доступа к этому счёту.', 403);
      }
      if (/^HTTP\s+404\b/.test(message)) {
        throw apiError('REAL_ACCOUNT_NOT_FOUND', 'Счёт или инструмент не найден.', 404);
      }
      if (/^HTTP\s+429\b/.test(message)) {
        throw apiError('REAL_ACCOUNT_RATE_LIMITED', 'Брокер ограничил частоту запросов. Повтори через минуту.', 429);
      }
      throw apiError('REAL_ACCOUNT_UPSTREAM', 'Реальный счёт временно недоступен.', 502);
    }
  }

  async function getRawAccounts() {
    const cached = cacheGet('accounts', ACCOUNTS_TTL_MS);
    if (cached) return cached;
    const data = await call('UsersService/GetAccounts', {});
    return cacheSet('accounts', normalizeAccounts(data));
  }

  /**
   * Список счетов, которые разрешены в пилоте.
   * Если задан MCP_ACCOUNT_ID — только он; иначе все счета токена.
   */
  async function listAccounts() {
    const all = await getRawAccounts();
    if (!fixedAccountId) return all;
    return all.filter((a) => a.id === fixedAccountId);
  }

  async function assertAccountAllowed(accountId) {
    if (!accountId) throw apiError('BAD_REQUEST', 'Не передан accountId.', 400);
    const accounts = await listAccounts();
    const found = accounts.find((a) => a.id === accountId);
    if (!found) {
      throw apiError('REAL_ACCOUNT_NOT_ALLOWED', 'Этот счёт недоступен в пилоте.', 403);
    }
    return found;
  }

  async function fetchInstrument(instrumentId) {
    for (const idType of ['INSTRUMENT_ID_TYPE_UID', 'INSTRUMENT_ID_TYPE_FIGI']) {
      try {
        const data = await call('InstrumentsService/GetInstrumentBy', { idType, id: instrumentId });
        const i = data?.instrument;
        if (!i) continue;
        const value = {
          ticker: i.ticker || null,
          name: i.name || null,
          lot: Number(i.lot || 1),
          instrumentType: i.instrumentType || null,
          currency: i.currency || null,
        };
        const entry = { at: Date.now(), value };
        // Один и тот же инструмент может прийти по UID в портфеле и по FIGI
        // в операциях — кэшируем оба ключа из ответа, чтобы не ходить дважды.
        for (const key of [instrumentId, i.uid, i.figi]) {
          if (key) instrumentsCache.set(key, entry);
        }
        return value;
      } catch {
        // Для портфеля отсутствие карточки инструмента не должно ронять весь ответ.
        // Пробуем следующий тип идентификатора; если не вышло — вернём null.
      }
    }
    return null;
  }

  async function getInstrument(instrumentId) {
    if (!instrumentId) return null;
    const cached = instrumentsCache.get(instrumentId);
    if (cached && Date.now() - cached.at < INSTRUMENT_TTL_MS) return cached.value;

    const pending = instrumentsPending.get(instrumentId);
    if (pending) return pending;
    const request = fetchInstrument(instrumentId).finally(() => {
      instrumentsPending.delete(instrumentId);
    });
    instrumentsPending.set(instrumentId, request);
    return request;
  }

  /**
   * Загружает карточки инструментов по позициям/операциям.
   * Сначала пробуем UID; FIGI — только если UID не сработал, чтобы не тратить
   * лишние запросы к брокеру на каждом обновлении портфеля.
   */
  async function loadInstruments(items) {
    const pairs = [];
    const seen = new Set();
    for (const p of (items || []).slice(0, 60)) {
      const uid = p?.instrumentUid || null;
      const figi = p?.figi || null;
      const key = uid || figi;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      pairs.push([uid, figi]);
    }
    const map = new Map();
    const lookups = pairs.map(async ([uid, figi]) => {
      let inst = uid ? await getInstrument(uid) : null;
      if (!inst && figi) inst = await getInstrument(figi);
      if (!inst) return;
      if (uid) map.set(uid, inst);
      if (figi) map.set(figi, inst);
    });
    let timer;
    const budget = new Promise((resolve) => { timer = setTimeout(resolve, INSTRUMENT_BUDGET_MS); });
    try {
      await Promise.race([Promise.all(lookups).catch(() => {}), budget]);
    } finally {
      clearTimeout(timer);
    }
    return map;
  }

  async function getPortfolio(accountId) {
    await assertAccountAllowed(accountId);
    const cacheKey = `portfolio:${accountId}`;
    const cached = cacheGet(cacheKey, PORTFOLIO_TTL_MS);
    if (cached) return cached;

    // currency — enum PortfolioRequest.CurrencyRequest, в REST передаётся
    // именем значения (RUB), а не в нижнем регистре.
    const data = await call('OperationsService/GetPortfolio', { accountId, currency: 'RUB' });
    const instruments = await loadInstruments(data?.positions || []);
    const normalized = normalizePortfolio(data, instruments);
    return cacheSet(cacheKey, {
      accountId,
      asOf: new Date().toISOString(),
      source: 'tinvest',
      readOnly: true,
      ...normalized,
    });
  }

  async function getOperations(accountId, { from, to } = {}) {
    await assertAccountAllowed(accountId);
    const now = new Date();
    const defaultFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const fromDate = from ? new Date(from) : defaultFrom;
    const toDate = to ? new Date(to) : now;
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || fromDate >= toDate) {
      throw apiError('BAD_REQUEST', 'Некорректный период операций.', 400);
    }
    // Ограничиваем период: ответ брокера за годы может не влезть в лимиты
    // функции Vercel и в лимит тела ответа. UI просит 30 дней.
    if (toDate - fromDate > 366 * 24 * 60 * 60 * 1000) {
      throw apiError('BAD_REQUEST', 'Период операций не может быть больше года.', 400);
    }
    const fromIso = fromDate.toISOString();
    const toIso = toDate.toISOString();
    // UI не передаёт даты: тогда to = «сейчас» с точностью до миллисекунд, и
    // ключ кэша менялся бы на каждом запросе. Для такого режима кэшируем по
    // календарным датам (TTL всё равно 60 с), для явного периода — точно.
    const cacheFrom = from ? fromIso : fromIso.slice(0, 10);
    const cacheTo = to ? toIso : toIso.slice(0, 10);
    const cacheKey = `operations:${accountId}:${cacheFrom}:${cacheTo}`;
    const cached = cacheGet(cacheKey, OPERATIONS_TTL_MS);
    if (cached) return cached;

    const data = await call('OperationsService/GetOperations', {
      accountId,
      from: fromIso,
      to: toIso,
      state: 'OPERATION_STATE_EXECUTED',
    });
    // Сортируем до загрузки карточек: UI показывает последние 50, и именно
    // для них нужны тикеры, даже если брокер вернул операции по возрастанию.
    const rawOperations = [...(data?.operations || [])]
      .sort((a, b) => new Date(b?.date || 0) - new Date(a?.date || 0));
    const instruments = await loadInstruments(rawOperations);
    return cacheSet(cacheKey, {
      accountId,
      from: fromIso,
      to: toIso,
      source: 'tinvest',
      readOnly: true,
      operations: normalizeOperations({ ...data, operations: rawOperations }, instruments),
    });
  }

  function status() {
    return {
      enabled,
      readOnly,
      transport: 'tinvest-rest',
      configuredAccount: Boolean(fixedAccountId),
      allowedUsers: allowedUsers.length,
    };
  }

  /** Пилот можно ограничить списком логинов: MCP_ALLOWED_USERS=alice,bob. */
  function isUserAllowed(user) {
    if (!allowedUsers.length) return true;
    const name = String(user?.username || '').toLowerCase();
    return allowedUsers.includes(name);
  }

  return {
    enabled,
    readOnly,
    status,
    isUserAllowed,
    listAccounts,
    getPortfolio,
    getOperations,
  };
}
