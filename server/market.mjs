// ===== Статус торговой сессии MOEX =====
// Основной источник — InstrumentsService/GetTradingSchedules из T-Invest.
// Если брокерский API недоступен, честно отдаём ориентировочный статус по
// будням и основной сессии MOEX. Праздники в fallback не учитываются, поэтому
// UI обязан показывать source='fallback' как «ориентировочно».

const MSK_OFFSET_HOURS = 3;
const SESSION_START_MIN = 10 * 60;      // 10:00 МСК
const SESSION_END_MIN = 18 * 60 + 50;   // 18:50 МСК

function partMap(date) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Moscow',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  });
  const out = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return out;
}

/** Московские компоненты времени и номер дня недели (0 — воскресенье). */
export function moscowParts(date = new Date()) {
  const p = partMap(date);
  const year = Number(p.year);
  const month = Number(p.month);
  const day = Number(p.day);
  return {
    year, month, day,
    hour: Number(p.hour),
    minute: Number(p.minute),
    second: Number(p.second),
    minutes: Number(p.hour) * 60 + Number(p.minute),
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    dateKey: `${p.year}-${p.month}-${p.day}`,
  };
}

/** Московское локальное время → UTC Date. */
export function moscowDate(year, month, day, hour = 0, minute = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour - MSK_OFFSET_HOURS, minute, 0, 0));
}

function dateKeyOf(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return moscowParts(d).dateKey;
}

function nextWeekdaySession(nowParts) {
  for (let add = 1; add <= 8; add += 1) {
    const d = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + add));
    const weekday = d.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    return moscowDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 10, 0);
  }
  return null;
}

function baseStatus(now, patch) {
  return {
    open: false,
    status: 'closed',
    reason: 'unknown',
    label: 'Биржа закрыта',
    detail: 'Торговая сессия MOEX',
    sessionStart: null,
    sessionEnd: null,
    nextOpen: null,
    checkedAt: now.toISOString(),
    source: 'fallback',
    ...patch,
  };
}

/** Ориентировочный статус: будни, 10:00–18:50 МСК, без праздников. */
export function fallbackMarketStatus(now = new Date()) {
  const p = moscowParts(now);
  if (p.weekday === 0 || p.weekday === 6) {
    return baseStatus(now, {
      reason: 'weekend',
      label: 'Биржа закрыта — выходной',
      detail: 'MOEX: выходной. Котировки последние, сделки в песочнице тестовые.',
      nextOpen: nextWeekdaySession(p)?.toISOString() || null,
    });
  }
  if (p.minutes < SESSION_START_MIN) {
    return baseStatus(now, {
      reason: 'before_open',
      label: 'Биржа ещё не открылась',
      detail: 'MOEX: основная сессия 10:00–18:50 МСК.',
      nextOpen: moscowDate(p.year, p.month, p.day, 10, 0).toISOString(),
    });
  }
  if (p.minutes >= SESSION_END_MIN) {
    return baseStatus(now, {
      reason: 'after_close',
      label: 'Биржа закрыта',
      detail: 'MOEX: основная сессия завершена. Котировки последние, сделки в песочнице тестовые.',
      nextOpen: nextWeekdaySession(p)?.toISOString() || null,
    });
  }
  const sessionStart = moscowDate(p.year, p.month, p.day, 10, 0);
  const sessionEnd = moscowDate(p.year, p.month, p.day, 18, 50);
  return baseStatus(now, {
    open: true,
    status: 'open',
    reason: 'session',
    label: 'Биржа открыта',
    detail: 'MOEX: основная сессия 10:00–18:50 МСК.',
    sessionStart: sessionStart.toISOString(),
    sessionEnd: sessionEnd.toISOString(),
    nextOpen: null,
  });
}

function scheduleDay(day) {
  const key = dateKeyOf(day?.date);
  if (!key) return null;
  const start = day?.startTime ? new Date(day.startTime) : null;
  const end = day?.endTime ? new Date(day.endTime) : null;
  return {
    key,
    isTradingDay: day?.isTradingDay === true
      && Number.isFinite(start?.getTime())
      && Number.isFinite(end?.getTime()),
    start: Number.isFinite(start?.getTime()) ? start : null,
    end: Number.isFinite(end?.getTime()) ? end : null,
  };
}

function nextScheduledOpen(days, now) {
  for (const day of days) {
    if (day.isTradingDay && day.start && day.start > now) return day.start;
  }
  return null;
}

/** Статус из ответа GetTradingSchedules. Если данных нет — null. */
export function deriveScheduleStatus(schedule, now = new Date()) {
  const exchanges = Array.isArray(schedule?.exchanges) ? schedule.exchanges : [];
  const exchange = exchanges.find((e) => String(e?.exchange || '').toUpperCase() === 'MOEX') || exchanges[0];
  const rawDays = Array.isArray(exchange?.days) ? exchange.days : [];
  const p = moscowParts(now);
  const days = rawDays
    .map((d) => scheduleDay(d))
    .filter(Boolean)
    .sort((a, b) => a.key.localeCompare(b.key));
  if (!days.length) return null;

  const today = days.find((d) => d.key === p.dateKey);
  if (today?.isTradingDay) {
    if (now < today.start) {
      return baseStatus(now, {
        reason: 'before_open',
        label: 'Биржа ещё не открылась',
        detail: 'MOEX: до начала основной сессии.',
        nextOpen: today.start.toISOString(),
        source: 'tinvest',
      });
    }
    if (now >= today.end) {
      return baseStatus(now, {
        reason: 'after_close',
        label: 'Биржа закрыта',
        detail: 'MOEX: основная сессия завершена. Котировки последние, сделки в песочнице тестовые.',
        nextOpen: nextScheduledOpen(days, now)?.toISOString() || null,
        source: 'tinvest',
      });
    }
    return baseStatus(now, {
      open: true,
      status: 'open',
      reason: 'session',
      label: 'Биржа открыта',
      detail: 'MOEX: идёт основная торговая сессия.',
      sessionStart: today.start.toISOString(),
      sessionEnd: today.end.toISOString(),
      nextOpen: null,
      source: 'tinvest',
    });
  }

  return baseStatus(now, {
    reason: today ? 'day_off' : 'no_schedule',
    label: 'Биржа закрыта',
    detail: 'MOEX: сегодня торгов нет. Котировки последние, сделки в песочнице тестовые.',
    nextOpen: nextScheduledOpen(days, now)?.toISOString() || null,
    source: 'tinvest',
  });
}

export const MOEX_SESSION = { startMin: SESSION_START_MIN, endMin: SESSION_END_MIN };
