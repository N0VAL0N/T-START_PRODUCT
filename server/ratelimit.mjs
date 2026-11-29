// ===== Простой rate-limit в памяти процесса =====
// Зачем: логин/регистрация без ограничений → перебор паролей; /api/ai/chat без
// лимита → выжигание платного ключа ИИ и внешних квот.
//
// Ограничение: счётчики живут в памяти инстанса. На Vercel/Amvera при нескольких
// инстансах лимит «на инстанс» — для MVP это приемлемо (защита от простого
// перебора/флуда), при необходимости легко заменить на Redis.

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

/** IP клиента с учётом прокси (Vercel/Amvera ставят x-forwarded-for). */
export function clientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  const raw = (Array.isArray(fwd) ? fwd[0] : fwd) || req?.socket?.remoteAddress || 'unknown';
  return String(raw).split(',')[0].trim() || 'unknown';
}
