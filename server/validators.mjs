export function sanitizeTicker(value) {
  const t = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z]{1,10}$/.test(t)) throw new Error('BAD_TICKER');
  return t;
}

/**
 * Тикер рыночного инструмента для графиков/котировок.
 * В отличие от торгового sanitizeTicker допускает ETF-тикеры с `@`
 * (например TGLD@) и длинные коды вроде RUB000UTSTOM.
 */
export function sanitizeInstrumentTicker(value) {
  const t = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9@._-]{1,32}$/.test(t)) throw new Error('BAD_TICKER');
  return t;
}

/** UID (UUID) или FIGI инструмента из реального портфеля. */
export function sanitizeInstrumentId(value) {
  const id = String(value ?? '').trim();
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new Error('BAD_INSTRUMENT_ID');
  return id;
}
export function sanitizeLots(value) {
  const n = Number(value ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 10000) throw new Error('BAD_LOTS');
  return n;
}
/**
 * Количество бумаг в штуках (игровая экономика считает штуками).
 * Верхняя граница совпадает с MAX_SHARES_PER_TRADE (server/state.mjs).
 */
export function sanitizeShares(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw new Error('BAD_QTY');
  return n;
}
export function sanitizeDirection(value) {
  const d = String(value ?? 'BUY').toUpperCase();
  if (d !== 'BUY' && d !== 'SELL') throw new Error('BAD_DIRECTION');
  return d;
}