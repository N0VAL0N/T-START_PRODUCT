// ===== Единый формат ошибок API =====
// Бизнес-код (error) + человекочитаемое сообщение (message) + HTTP-статус.
// Правило: наружу отдаём только известные коды; непредвиденные ошибки становятся
// 500 INTERNAL_ERROR без деталей (детали остаются в логе сервера), чтобы не
// сливать наружу тексты драйвера БД/апстрима.

const STATUS_BY_CODE = {
  // 400 — некорректный запрос
  BAD_REQUEST: 400,
  BAD_TICKER: 400,
  BAD_LOTS: 400,
  BAD_DIRECTION: 400,
  BAD_AMOUNT: 400,
  BAD_QTY: 400,
  BAD_SIDE: 400,
  BAD_MODE: 400,
  EMPTY_PATCH: 400,
  BAD_USERNAME: 400,
  BAD_PASSWORD: 400,
  BAD_CREDENTIALS: 400,
  TICKER_NOT_ALLOWED: 400,
  INSUFFICIENT_FUNDS: 400,
  NOT_ENOUGH_SHARES: 400,
  // 401/403 — доступ
  AUTH_REQUIRED: 401,
  UNAUTHORIZED: 401,
  INVALID_LOGIN: 401,
  NO_IDENTITY: 401,
  REAL_ACCOUNT_AUTH: 401,
  FORBIDDEN: 403,
  FORBIDDEN_FIELD: 403,
  EXAM_REQUIRED: 403,
  ACCOUNT_NOT_OWNED: 403,
  ORDER_NOT_OWNED: 403,
  REAL_ACCOUNT_NOT_ALLOWED: 403,
  REAL_ACCOUNT_READ_ONLY: 403,
  REAL_ACCOUNT_FORBIDDEN: 403,
  // 404/409 — сущности
  NOT_FOUND: 404,
  INSTRUMENT_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  REAL_ACCOUNT_NOT_FOUND: 404,
  USERNAME_TAKEN: 409,
  CLIENT_ORDER_CONFLICT: 409,
  TRADE_REPLAY_RACE: 409,
  NO_PRICE: 409,
  LOT_TOO_SMALL: 409,
  LOT_NOT_MULTIPLE: 409,
  PORTFOLIO_FULL: 409,
  QUEST_ALREADY_CLAIMED: 409,
  // 413/429 — защита
  PAYLOAD_TOO_LARGE: 413,
  DEPOSIT_LIMIT_EXCEEDED: 429,
  RATE_LIMITED: 429,
  REAL_ACCOUNT_RATE_LIMITED: 429,
  // 5xx — инфраструктура (эти коды можно показывать клиенту)
  UPSTREAM_ERROR: 502,
  REAL_ACCOUNT_UPSTREAM: 502,
  ACCOUNTS_DISABLED: 503,
  DB_UNAVAILABLE: 503,
  REAL_ACCOUNT_DISABLED: 503,
};

// 5xx-коды, которые безопасно показать клиенту (остальные → INTERNAL_ERROR).
const EXPOSED_SERVER_CODES = new Set([
  'UPSTREAM_ERROR',
  'REAL_ACCOUNT_UPSTREAM',
  'ACCOUNTS_DISABLED',
  'REAL_ACCOUNT_DISABLED',
  'DB_UNAVAILABLE',
]);

/**
 * Создать ошибку с бизнес-кодом и статусом.
 * @param {string} code машинный код (уйдёт в JSON как error)
 * @param {string} message текст для пользователя
 * @param {number|null} status HTTP-статус (по умолчанию — из таблицы)
 * @param {object} extra дополнительные поля: попадут в тело ответа (limit/used/...)
 */
export function apiError(code, message, status = null, extra = {}) {
  const err = new Error(message || code);
  err.code = code;
  err.status = Number(status) || STATUS_BY_CODE[code] || 400;
  Object.assign(err, extra);
  return err;
}

/** Приводит любую ошибку к { status, body } для HTTP-ответа. */
export function toHttpError(e, { isDev = false } = {}) {
  const code = e?.code || e?.message || 'INTERNAL_ERROR';
  const mapped = STATUS_BY_CODE[code];
  const status = mapped || (Number(e?.status) >= 400 ? Number(e.status) : 500);

  if (status >= 500 && !EXPOSED_SERVER_CODES.has(code)) {
    return {
      status,
      body: {
        error: 'INTERNAL_ERROR',
        message: isDev ? String(e?.message || '') : 'Внутренняя ошибка сервера.',
      },
    };
  }
  return { status, body: { error: code, message: e?.message || code, ...(e?.body || {}) } };
}

export { STATUS_BY_CODE };
