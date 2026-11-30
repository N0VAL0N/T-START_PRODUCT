// Клиент песочницы T-Invest. Все вызовы идут через наш бэкенд (/api/invest/*),
// который держит токен и решает CORS/TLS. Фронт токенов НЕ видит.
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
 * Реальные котировки с бэкенда (/api/quotes). Цены/риск — из T-Invest API.
 * Возвращает массив: [{ ticker, name, price, priceExact, change, lot, riskLevel, volatility, maxDrawdown, riskNote }]
 * Если по тикеру нет данных — поля null (без выдуманных значений).
 * Если tickers не переданы — бэкенд отдаёт реальный список акций песочницы (без моков).
 */
export async function fetchQuotes(tickers) {
  const qs = Array.isArray(tickers) && tickers.length
    ? `?tickers=${encodeURIComponent(tickers.join(','))}`
    : '';
  const res = await fetch(`${API}/quotes${qs}`);
  if (!res.ok) throw new Error(`QUOTES_ERROR_${res.status}`);
  const data = await res.json();
  return data.quotes || [];
}

/**
 * Справочник всех торгуемых акций песочницы (/api/shares) — без цен.
 * Возвращает [{ ticker, name, lot, classCode }].
 */
export async function fetchShares() {
  const res = await fetch(`${API}/shares`);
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
