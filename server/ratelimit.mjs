// ===== Rate-limit =====
// Два режима:
//  - память процесса (логин/регистрация, ИИ-чат, локальная разработка);
//  - Postgres для денежных ручек: окно общее для всех инстансов, поэтому
//    /api/trade, /api/deposit, /api/invest/payin и /api/invest/order нельзя
//    обойти, переключаясь между cold start'ами Vercel.
//
// Ключ денежных ручек общий (`money:<владелец>`), а не «trade:IP / deposit:IP»:
// иначе лимит обходился бы другим эндпоинтом.

import { ensureSchema, query } from './db.mjs';

/**
 * @param {{ windowMs: number, max: number }} opts окно и число запросов в нём
 */
export function createLimiter({ windowMs, max }) {
  const hits = new Map();
  let lastPrune = Date.now();

  function prune(now) {
    if (now - lastPrune < windowMs) return;
    lastPrune = now;
    for (const [key, rec] of hits) {
      if (rec.resetAt <= now) hits.delete(key);
    }
  }

  return {
    /**
     * Учесть попытку.
     * @returns {{ ok: boolean, remaining: number, retryAfter: number }}
     */
    hit(key) {
      const now = Date.now();
      prune(now);
      const k = String(key ?? 'unknown');
      const rec = hits.get(k);
      if (!rec || rec.resetAt <= now) {
        hits.set(k, { count: 1, resetAt: now + windowMs });
        return { ok: true, remaining: Math.max(0, max - 1), retryAfter: 0 };
      }
      rec.count += 1;
      if (rec.count > max) {
        return { ok: false, remaining: 0, retryAfter: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)) };
      }
      return { ok: true, remaining: Math.max(0, max - rec.count), retryAfter: 0 };
    },
    /** Сбросить счётчик (например, после успешного входа). */
    reset(key) {
      hits.delete(String(key ?? 'unknown'));
    },
    /** Текущее число отслеживаемых ключей (для диагностики). */
    size() {
      return hits.size;
    },
  };
}

/**
 * Лимитер окна в Postgres. При недоступности БД:
 *  - failClosed=true (деньги) — отказываем, чтобы лимит не распадался по инстансам;
 *  - иначе — откат на память (для некритичных ручек).
 * @param {{ windowMs: number, max: number, failClosed?: boolean }} opts
 */
export function createDbLimiter({ windowMs, max, failClosed = false }) {
  const memory = createLimiter({ windowMs, max });

  async function dbHit(key) {
    const ready = await ensureSchema();
    if (!ready) throw new Error('DB_UNAVAILABLE');
    const { rows } = await query(
      `INSERT INTO rate_limits (key, window_start, count)
       VALUES ($1, now(), 1)
       ON CONFLICT (key) DO UPDATE SET
         window_start = CASE
           WHEN rate_limits.window_start <= now() - ($2::int * interval '1 millisecond')
           THEN now() ELSE rate_limits.window_start END,
         count = CASE
           WHEN rate_limits.window_start <= now() - ($2::int * interval '1 millisecond')
           THEN 1 ELSE rate_limits.count + 1 END,
         updated_at = now()
       RETURNING window_start, count`,
      [String(key ?? 'unknown'), windowMs],
    );
    const rec = rows[0];
    const count = Number(rec.count);
    const resetAt = new Date(rec.window_start).getTime() + windowMs;
    if (count > max) {
      return {
        ok: false,
        remaining: 0,
        retryAfter: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
      };
    }
    return { ok: true, remaining: Math.max(0, max - count), retryAfter: 0 };
  }

  return {
    async hit(key) {
      try {
        return await dbHit(key);
      } catch {
        if (failClosed) {
          return { ok: false, remaining: 0, retryAfter: 60, unavailable: true };
        }
        return memory.hit(key);
      }
    },
    async reset(key) {
      memory.reset(key);
      try {
        const ready = await ensureSchema();
        if (ready) await query('DELETE FROM rate_limits WHERE key = $1', [String(key ?? 'unknown')]);
      } catch { /* память уже сброшена */ }
    },
    size() {
      return memory.size();
    },
  };
}

/** IP клиента с учётом прокси (Vercel и другие прокси ставят x-forwarded-for). */
export function clientIp(req) {
  // x-real-ip выставляет доверенный прокси. Если его нет — берём ПОСЛЕДНИЙ
  // элемент X-Forwarded-For (его добавил ближайший прокси), а не первый:
  // первый клиент может подделать сам, начиная цепочку с произвольного IP.
  const real = req?.headers?.['x-real-ip'];
  if (real) return String(Array.isArray(real) ? real[0] : real).trim() || 'unknown';
  const fwd = req?.headers?.['x-forwarded-for'];
  const chain = String(Array.isArray(fwd) ? fwd.join(',') : (fwd || '')).split(',').map((s) => s.trim()).filter(Boolean);
  const raw = chain[chain.length - 1] || req?.socket?.remoteAddress || 'unknown';
  return String(raw).trim() || 'unknown';
}
