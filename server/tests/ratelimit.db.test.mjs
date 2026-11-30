// ===== Денежный rate-limit в Postgres =====
// Окно должно быть общим для инстансов и не сбрасываться cold start'ом.
// По умолчанию пропускается; запуск: RUN_DB_TESTS=1 npm test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../config.mjs';
import { initDb, closeDb } from '../db.mjs';
import { createDbLimiter } from '../ratelimit.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const cfg = createConfig(root);
const enabled = process.env.RUN_DB_TESTS === '1' && !!cfg.DATABASE_URL;

test('rate-limit в БД: окно общее, лишние попытки отклоняются, reset сбрасывает', { skip: !enabled }, async () => {
  initDb(cfg);
  const limiter = createDbLimiter({ windowMs: 60_000, max: 2 });
  const key = `test:${Date.now().toString(36)}`;
  try {
    const first = await limiter.hit(key);
    assert.equal(first.ok, true);
    assert.equal(first.remaining, 1);

    const second = await limiter.hit(key);
    assert.equal(second.ok, true);
    assert.equal(second.remaining, 0);

    const third = await limiter.hit(key);
    assert.equal(third.ok, false, 'третья попытка в окне отклоняется');
    assert.equal(third.remaining, 0);
    assert.ok(third.retryAfter >= 1, 'клиенту сообщается, когда повторить');

    const other = await limiter.hit(`${key}:other`);
    assert.equal(other.ok, true, 'другой ключ не расходует чужое окно');

    await limiter.reset(key);
    const afterReset = await limiter.hit(key);
    assert.equal(afterReset.ok, true, 'reset открывает окно заново');
    await limiter.reset(`${key}:other`);
  } finally {
    await closeDb();
  }
});
