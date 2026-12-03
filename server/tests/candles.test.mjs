import test from 'node:test';
import assert from 'node:assert/strict';
import { CANDLE_RANGES, candleRequest, fetchCandles } from '../../src/api/invest/candles.js';

test('таймфреймы используют разные интервалы и диапазоны', () => {
  assert.equal(CANDLE_RANGES.day.interval, 'CANDLE_INTERVAL_HOUR');
  assert.equal(CANDLE_RANGES.week.interval, 'CANDLE_INTERVAL_HOUR');
  assert.equal(CANDLE_RANGES.month.interval, 'CANDLE_INTERVAL_DAY');
  assert.equal(CANDLE_RANGES.year.interval, 'CANDLE_INTERVAL_WEEK');

  const now = new Date('2026-11-30T12:00:00Z');
  const day = candleRequest('day', now);
  const week = candleRequest('week', now);
  const month = candleRequest('month', now);
  const year = candleRequest('year', now);

  assert.equal(day.from, '2026-11-29T12:00:00.000Z');
  assert.equal(week.from, '2026-11-23T12:00:00.000Z');
  assert.equal(month.from, '2026-10-31T12:00:00.000Z');
  assert.equal(year.from, '2025-11-30T12:00:00.000Z');
  assert.equal(new Set([day.interval, week.interval, month.interval, year.interval]).size, 3);
  assert.notEqual(day.from, month.from);
});

test('неизвестный таймфрейм откатывается к месяцу', () => {
  const req = candleRequest('decade', new Date('2026-11-30T12:00:00Z'));
  assert.equal(req.timeframe, 'month');
  assert.equal(req.interval, 'CANDLE_INTERVAL_DAY');
});

test('fetchCandles передаёт UID реальной позиции на сервер', async () => {
  const originalFetch = globalThis.fetch;
  let requested = '';
  globalThis.fetch = async (url) => {
    requested = String(url);
    return {
      ok: true,
      json: async () => ({ candles: [], source: 'real' }),
    };
  };
  try {
    const res = await fetchCandles('TGLD@', 'month', 'de82be66-3b9b-4612-9572-61e3c6039013', 'real');
    const url = new URL(requested, 'http://localhost');
    assert.equal(url.searchParams.get('ticker'), 'TGLD@');
    assert.equal(url.searchParams.get('instrumentId'), 'de82be66-3b9b-4612-9572-61e3c6039013');
    assert.equal(url.searchParams.get('interval'), 'CANDLE_INTERVAL_DAY');
    assert.equal(url.searchParams.get('market'), 'real');
    assert.equal(res.source, 'real');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
