// src/api/invest/candles.js

// Каждый таймфрейм — свой диапазон И свой интервал. Раньше «день» и «неделя»
// фактически показывали один и тот же длинный дневной график, поэтому кнопки
// выглядели неработающими.
export const CANDLE_RANGES = Object.freeze({
  day: { days: 1, interval: 'CANDLE_INTERVAL_HOUR', label: '1 день', hint: 'часовые свечи' },
  week: { days: 7, interval: 'CANDLE_INTERVAL_HOUR', label: 'Неделя', hint: 'часовые свечи' },
  month: { days: 30, interval: 'CANDLE_INTERVAL_DAY', label: 'Месяц', hint: 'дневные свечи' },
  year: { days: 365, interval: 'CANDLE_INTERVAL_WEEK', label: 'Год', hint: 'недельные свечи' },
});

/** Чистый расчёт запроса — его проверяют тесты без сети. */
export function candleRequest(timeframe = 'month', now = new Date()) {
  const key = CANDLE_RANGES[timeframe] ? timeframe : 'month';
  const range = CANDLE_RANGES[key];
  const to = new Date(now);
  const from = new Date(to.getTime() - range.days * 24 * 60 * 60 * 1000);
  return {
    timeframe: key,
    from: from.toISOString(),
    to: to.toISOString(),
    interval: range.interval,
    label: range.label,
    hint: range.hint,
  };
}

/**
 * Получить свечи для графика.
 * @param {string} ticker - Тикер (SBER, TCNY, TGLD@)
 * @param {string} timeframe - 'day' | 'week' | 'month' | 'year'
 * @param {string} [instrumentId] - UID/FIGI из реального портфеля: для ETF надёжнее тикера
 * @param {'sandbox'|'real'} [market] - режим счёта: песочница или боевой рынок
 * @returns {Promise<{ candles: Array, interval: string, timeframe: string, source?: string }>}
 */
export async function fetchCandles(ticker, timeframe = 'month', instrumentId = '', market = 'sandbox') {
  const request = candleRequest(timeframe);
  const params = new URLSearchParams({
    ticker: String(ticker || '').toUpperCase(),
    from: request.from,
    to: request.to,
    interval: request.interval,
    market: market === 'real' ? 'real' : 'sandbox',
  });
  if (instrumentId) params.set('instrumentId', String(instrumentId));

  const res = await fetch(`/api/invest/candles?${params.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Failed to fetch candles');
  const data = await res.json();
  const candles = Array.isArray(data.candles) ? data.candles : [];
  return {
    candles,
    interval: request.interval,
    timeframe: request.timeframe,
    label: request.label,
    hint: request.hint,
    source: data.source || null,
  };
}
