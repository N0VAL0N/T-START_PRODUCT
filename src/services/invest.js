// Клиент T-Invest. Все вызовы идут через наш бэкенд (/api/invest/*, /api/quotes,
// /api/shares), который держит токены и решает CORS/TLS. Фронт токенов НЕ видит.
// Режим выбирается параметром market: песочница по умолчанию, real — боевой контур.
// isInvestConfigured() на фронте всегда true — реальная конфигурация проверяется на бэке
// (health: /api/health). Если бэк не запущен — вызов бросит ошибку, UI это обработает.

const API = '/api';

// Оптимистично считаем настроенным; health-проверка уточнит на бэке.
export const isInvestConfigured = () => true;

async function call(path, body = {}) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    // Сессия живёт в httpOnly-cookie: без credentials сервер не узнает владельца счёта.
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Текст и код ошибки — с сервера: UI показывает человеческое сообщение
    // (например, LOT_TOO_SMALL), а код нужен для точечной обработки.
    const err = new Error(data?.message || data?.error || `INVEST_ERROR_${res.status}`);
    err.code = data?.error || 'INVEST_ERROR';
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Открыть счёт песочницы + пополнить (на бэке). Возвращает accountId. */
export async function openSandboxAccount() {
  const data = await call('/invest/open');
  if (!data?.accountId) throw new Error('SANDBOX_ACCOUNT_NOT_CREATED');
  return data.accountId;
}

/**
 * Подтвердить уже подготовленную сервером заявку по её id.
 * Не создаёт новую строку orders и не отправляет второй рыночный ордер.
 */
export async function confirmPreparedOrder(accountId, orderId) {
  return call('/invest/confirm', { accountId, orderId });
}

/** Поставить подготовленную заявку в очередь (без автоматического воркера). */
export async function queuePreparedOrder(orderId) {
  return call('/invest/queue', { orderId });
}

/** Отменить подготовленную/поставленную в очередь заявку. */
export async function cancelPreparedOrder(orderId) {
  return call('/invest/cancel', { orderId });
}

/**
 * Подготовить заявку без исполнения (PENDING_CONFIRM).
 * qty — штуки; сервер проверит кратность лоту до любой сделки.
 */
export async function prepareBrokerOrder(accountId, { ticker, qty, direction = 'BUY' }) {
  return call('/invest/order', { accountId, ticker, qty, direction, confirm: false });
}

/**
 * Сделка по тикеру.
 * confirm=false → заявка только готовится (сохраняется на бэке как PENDING_CONFIRM).
 * confirm=true  → немедленная попытка исполнения (если не вышло — заявка QUEUED).
 * qty — количество в ШТУКАХ (как в игровой экономике). Сервер сам делит его на лот
 * бумаги: для lot = 10 две штуки — это меньше лота, брокерская заявка не создаётся.
 */
export async function tradeByTicker(accountId, { ticker, lots = 1, qty = null, direction = 'BUY', confirm = true }) {
  return call('/invest/order', {
    accountId, ticker, lots, direction, confirm,
    ...(qty != null ? { qty } : {}),
  });
}

/**
 * Котировки с бэкенда (/api/quotes). Цены/риск — из T-Invest API.
 * `market` выбирает контур: песочница (по умолчанию) или боевой рынок.
 * Возвращает массив: [{ ticker, name, price, priceExact, change, lot, riskLevel, volatility, maxDrawdown, riskNote }]
 * Если по тикеру нет данных — поля null (без выдуманных значений).
 * Если tickers не переданы — бэкенд отдаёт список акций выбранного контура (без моков).
 */
export async function fetchQuotes(tickers, market = 'sandbox') {
  const params = new URLSearchParams({ market: market === 'real' ? 'real' : 'sandbox' });
  if (Array.isArray(tickers) && tickers.length) params.set('tickers', tickers.join(','));
  const res = await fetch(`${API}/quotes?${params.toString()}`);
  if (!res.ok) throw new Error(`QUOTES_ERROR_${res.status}`);
  const data = await res.json();
  return data.quotes || [];
}

/**
 * Оценка риска отдельно от цены. Каталог сначала показывает цены, затем
 * догружает риск (90 дней свечей на тикер) с длинным кэшем на сервере.
 */
export async function fetchRisk(tickers, market = 'sandbox') {
  const list = Array.isArray(tickers) ? tickers.filter(Boolean) : [];
  if (!list.length) return [];
  const params = new URLSearchParams({
    tickers: list.join(','),
    market: market === 'real' ? 'real' : 'sandbox',
  });
  const res = await fetch(`${API}/risk?${params.toString()}`);
  if (!res.ok) throw new Error(`RISK_ERROR_${res.status}`);
  const data = await res.json();
  return data.risks || [];
}

/**
 * Справочник всех торгуемых акций (/api/shares) — без цен.
 * `market` выбирает контур: песочница (по умолчанию) или боевой рынок.
 * Возвращает [{ ticker, name, lot, classCode }].
 */
export async function fetchShares(market = 'sandbox') {
  const params = new URLSearchParams({ market: market === 'real' ? 'real' : 'sandbox' });
  const res = await fetch(`${API}/shares?${params.toString()}`);
  if (!res.ok) throw new Error(`SHARES_ERROR_${res.status}`);
  const data = await res.json();
  return data.shares || [];
}

/**
 * Статус дневного лимита пополнений (виртуальные рубли песочницы).
 * Возвращает { limit, used, remaining }.
 */
export async function fetchDepositLimit(userId) {
  const res = await fetch(`${API}/deposit/limit?userId=${encodeURIComponent(userId || 'anon')}`, { credentials: 'include' });
  if (!res.ok) throw new Error(`DEPOSIT_LIMIT_ERROR_${res.status}`);
  return res.json();
}

/**
 * Заявка на пополнение с серверной проверкой дневного лимита.
 * Возвращает { ok, amount, limit, used, remaining }.
 * При превышении лимита бросает Error с полем .code = 'DEPOSIT_LIMIT_EXCEEDED'
 * и .status = { limit, used, remaining }.
 */
export async function requestDeposit(userId, amount, reason = null) {
  const res = await fetch(`${API}/deposit`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, amount, reason }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `DEPOSIT_ERROR_${res.status}`);
    err.code = data?.error || 'DEPOSIT_ERROR';
    err.status = { limit: data?.limit, used: data?.used, remaining: data?.remaining };
    throw err;
  }
  return data;
}
