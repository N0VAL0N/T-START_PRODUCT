// ===== Клиент аккаунтов =====
// Все запросы идут с cookies (credentials: 'include') — сессия в httpOnly-cookie,
// пароль/токен во фронте НЕ хранятся.

const API = '/api';

async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* пусто */ }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `AUTH_ERROR_${res.status}`);
    err.code = data?.error;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const register = (username, password) => call('/auth/register', { method: 'POST', body: { username, password } });
export const login = (username, password) => call('/auth/login', { method: 'POST', body: { username, password } });
export const logout = () => call('/auth/logout', { method: 'POST' });
export const getMe = () => call('/me');
export const putState = (patch) => call('/state', { method: 'PUT', body: patch });

// Экзамен проверяется на сервере: клиент присылает только индексы ответов.
export const submitExam = (answers) => call('/exam/submit', { method: 'POST', body: { answers } });

// История сделок текущего пользователя (пагинация по beforeId — id последней
// загруженной операции). Возвращает { trades, summary, nextCursor }.
export const getTrades = ({ limit = 30, beforeId = null } = {}) => {
  const params = new URLSearchParams({ limit: String(limit) });
  if (beforeId) params.set('beforeId', String(beforeId));
  return call(`/trades?${params.toString()}`);
};

// ---------- деньги: единственный способ изменить баланс ----------
// Цену и итоговую экономику считает сервер; клиент присылает только тикер/кол-во.
// clientOrderId — ключ идемпотентности: повтор с тем же ключом не исполнит сделку дважды.
export const trade = (ticker, qty, side, clientOrderId = null) => call('/trade', {
  method: 'POST',
  body: { ticker, qty, side, ...(clientOrderId ? { clientOrderId } : {}) },
});
export const buyShares = (ticker, qty = 1, clientOrderId = null) => trade(ticker, qty, 'buy', clientOrderId);
export const sellShares = (ticker, qty = 1, clientOrderId = null) => trade(ticker, qty, 'sell', clientOrderId);

// Пополнение (журнал в БД + дневной лимит на сервере) и статус лимита.
export const deposit = (amount) => call('/deposit', { method: 'POST', body: { amount } });
export const getDepositStatus = () => call('/deposit/limit');

// Смена режима счёта: sandbox (демо) или real (по ключу доступа из ENV).
export const requestAccountMode = (mode, key) => call('/account/mode', { method: 'POST', body: { mode, key } });
