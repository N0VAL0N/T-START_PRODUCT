import test from 'node:test';
import assert from 'node:assert/strict';
import { fallbackMarketStatus, deriveScheduleStatus } from '../market.mjs';

// 30 ноября 2026 — понедельник. Время ниже — UTC, МСК = UTC+3.
test('fallback: будний день 10:00–18:50 МСК — открыто', () => {
  const status = fallbackMarketStatus(new Date('2026-11-30T07:00:00Z'));
  assert.equal(status.open, true);
  assert.equal(status.reason, 'session');
});

test('fallback: до открытия и после закрытия — закрыто с nextOpen', () => {
  const before = fallbackMarketStatus(new Date('2026-11-30T06:00:00Z')); // 09:00 МСК
  assert.equal(before.open, false);
  assert.equal(before.reason, 'before_open');
  assert.ok(before.nextOpen);

  const after = fallbackMarketStatus(new Date('2026-11-30T16:00:00Z')); // 19:00 МСК
  assert.equal(after.open, false);
  assert.equal(after.reason, 'after_close');
  assert.ok(after.nextOpen);
});

test('fallback: выходной — закрыто и следующее открытие в понедельник', () => {
  const status = fallbackMarketStatus(new Date('2026-11-28T10:00:00Z')); // суббота
  assert.equal(status.open, false);
  assert.equal(status.reason, 'weekend');
  assert.match(status.nextOpen, /^2026-11-30T07:00:00/);
});

test('deriveScheduleStatus: использует расписание T-Invest и помечает источник', () => {
  const schedule = {
    exchanges: [{
      exchange: 'MOEX',
      days: [
        { date: '2026-11-30T00:00:00Z', isTradingDay: true, startTime: '2026-11-30T07:00:00Z', endTime: '2026-11-30T15:50:00Z' },
        { date: '2026-12-01T00:00:00Z', isTradingDay: true, startTime: '2026-12-01T07:00:00Z', endTime: '2026-12-01T15:50:00Z' },
      ],
    }],
  };
  const open = deriveScheduleStatus(schedule, new Date('2026-11-30T10:00:00Z'));
  assert.equal(open.open, true);
  assert.equal(open.source, 'tinvest');
  assert.equal(open.sessionEnd, '2026-11-30T15:50:00.000Z');

  const closed = deriveScheduleStatus(schedule, new Date('2026-11-30T16:30:00Z'));
  assert.equal(closed.open, false);
  assert.equal(closed.nextOpen, '2026-12-01T07:00:00.000Z');
});
