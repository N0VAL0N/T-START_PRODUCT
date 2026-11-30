// ===== Москва: граница суток =====
import test from 'node:test';
import assert from 'node:assert/strict';
import { moscowDayKey as serverDay } from '../day.mjs';
import { moscowDayKey as clientDay } from '../../src/utils/day.js';

test('moscowDayKey: полночь МСК, а не UTC', () => {
  // 21:30 UTC = 00:30 следующего дня в Москве.
  assert.equal(serverDay(new Date('2026-11-30T21:30:00Z')), '2026-12-01');
  assert.equal(serverDay(new Date('2026-11-30T20:59:59Z')), '2026-11-30');
  assert.equal(clientDay(new Date('2026-11-30T21:30:00Z')), '2026-12-01');
  for (const iso of ['2026-01-01T00:00:00Z', '2026-06-15T12:00:00Z', '2026-12-31T23:59:00Z']) {
    assert.equal(serverDay(new Date(iso)), clientDay(new Date(iso)), iso);
  }
});
