// src/api/invest/candles.js

// Диапазон и интервал под каждый таймфрейм.
// Раньше «день» = 24 часа часовых свечей, а график склеивал их в одну дату —
// на экране оставалось 1–2 свечи. Теперь на каждый таймфрейм 30–120 точек.
const RANGES = {
  day: { days: 7, interval: 'CANDLE_INTERVAL_HOUR' },     // ~5 торговых дней по часам
  week: { days: 45, interval: 'CANDLE_INTERVAL_DAY' },    // ~30 дневных свечей
  month: { days: 120, interval: 'CANDLE_INTERVAL_DAY' },  // ~85 дневных свечей
  year: { days: 730, interval: 'CANDLE_INTERVAL_WEEK' },  // ~100 недельных свечей
};

/**
 * Получить свечи для графика.
 * @param {string} ticker - Тикер (SBER)
 * @param {string} timeframe - 'day' | 'week' | 'month' | 'year'
 * @returns {Promise<{ candles: Array, interval: string }>}
 */
export async function fetchCandles(ticker, timeframe = 'month') {
  const range = RANGES[timeframe] || RANGES.month;
  const now = new Date();
  const from = new Date(now.getTime() - range.days * 24 * 60 * 60 * 1000);

  const params = new URLSearchParams({
    ticker: String(ticker || '').toUpperCase(),
    from: from.toISOString(),
    to: now.toISOString(),
    interval: range.interval,
  });

  const res = await fetch(`/api/invest/candles?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to fetch candles');
  const data = await res.json();
  const candles = Array.isArray(data.candles) ? data.candles : [];
  return { candles, interval: range.interval };
}