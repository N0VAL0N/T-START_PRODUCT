// ===== Дружеский вызов: серверный лидерборд =====
// Участники — зарегистрированные пользователи, которых текущий пользователь
// добавил по логину. Доходность считается по их виртуальным портфелям и живым
// котировкам T-Invest. Реальный брокерский счёт сюда не попадает.
import { query, ensureSchema } from './db.mjs';
import { apiError } from './errors.mjs';
import { normalizeEconomy, roundMoney } from './state.mjs';

export const MAX_TOURNAMENT_FRIENDS = 20;
// Поиск пользователей не должен отдавать весь список бесконечно: сейчас людей
// мало, но лимит нужен, чтобы ручка оставалась предсказуемой.
export const MAX_TOURNAMENT_SEARCH_RESULTS = 50;
// Как и /api/quotes: не больше 24 уникальных тикеров на один лидерборд,
// иначе Vercel-функция может не уложиться в лимит времени.
export const MAX_TOURNAMENT_TICKERS = 24;

/** Нормализует поисковый запрос: trim + ограничение длины логина. */
export function normalizeUserQuery(value) {
  return String(value || '').trim().slice(0, 40);
}

/** Приводит friendInvites к уникальному списку логинов (регистр сохраняем). */
export function normalizeFriendNames(list) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    const raw = typeof item === 'string' ? item : item?.name;
    const name = String(raw || '').trim().slice(0, 40);
    const key = name.toLowerCase();
    if (name.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= MAX_TOURNAMENT_FRIENDS) break;
  }
  return out;
}

/**
 * Стоимость и дневная доходность портфеля.
 * Дубли тикеров агрегируются, вес — себестоимость позиции (price × qty).
 * Если по бумаге нет котировки/change, она не участвует в доходности, но
 * остаётся в количестве позиций.
 */
export function stockSnapshot(stocks, quotes = {}) {
  const rows = new Map();
  for (const s of Array.isArray(stocks) ? stocks : []) {
    const ticker = String(s?.ticker || '').toUpperCase();
    if (!/^[A-Z]{1,10}$/.test(ticker)) continue;
    const qty = Math.max(1, Math.floor(Number(s?.qty) || 1));
    const price = Math.max(0, Number(s?.price) || 0);
    const cur = rows.get(ticker) || { ticker, qty: 0, invested: 0 };
    cur.qty += qty;
    cur.invested += price * qty;
    rows.set(ticker, cur);
  }

  let value = 0;
  let weighted = 0;
  let weight = 0;
  let positions = 0;
  for (const row of rows.values()) {
    positions += 1;
    const q = quotes[row.ticker] || {};
    const avg = row.qty > 0 ? row.invested / row.qty : 0;
    const current = Number(q.priceExact ?? q.price ?? avg) || 0;
    value += current * row.qty;
    const change = Number(q.change);
    if (Number.isFinite(change) && row.invested > 0) {
      weighted += change * row.invested;
      weight += row.invested;
    }
  }

  return {
    returnPct: weight > 0 ? Number((weighted / weight).toFixed(2)) : 0,
    portfolioValue: roundMoney(value),
    positions,
  };
}

/** Сортирует участников по дневной доходности; место 1 — лучший результат. */
export function buildLeaderboard({ me, members = [], quotes = {} }) {
  const rows = [
    { username: me.username, isYou: true, ...stockSnapshot(me.stocks, quotes) },
    ...members.map((m) => ({
      username: m.username,
      isYou: false,
      ...stockSnapshot(m.stocks, quotes),
    })),
  ];
  rows.sort((a, b) => (b.returnPct - a.returnPct) || a.username.localeCompare(b.username, 'ru'));
  return rows.map((row, index) => ({ ...row, place: index + 1 }));
}

/**
 * @param {{ accountsEnabled: boolean, getCurrentUser: (req: any) => Promise<any>, invest: any }} deps
 */
export function createTournament({ accountsEnabled, getCurrentUser, invest }) {
  async function requireUser(req) {
    if (!accountsEnabled) {
      throw apiError('ACCOUNTS_DISABLED', 'Аккаунты на сервере выключены.', 503);
    }
    const user = await getCurrentUser(req);
    if (!user?.id) throw apiError('AUTH_REQUIRED', 'Войди в профиль, чтобы участвовать в турнире.', 401);
    return user;
  }

  async function readState(userId) {
    const res = await query('SELECT data FROM user_state WHERE user_id = $1', [userId]);
    return normalizeEconomy(res.rows[0]?.data || {});
  }

  async function writeFriends(userId, names) {
    const list = names.map((name) => ({ name }));
    await query(
      `INSERT INTO user_state (user_id, data, updated_at)
       VALUES ($1, jsonb_build_object('friendInvites', $2::jsonb), now())
       ON CONFLICT (user_id)
       DO UPDATE SET data = user_state.data || jsonb_build_object('friendInvites', $2::jsonb),
                     updated_at = now()`,
      [userId, JSON.stringify(list)],
    );
  }

  async function loadQuotes(stocksList) {
    if (!invest?.getQuote) return {};
    const tickers = [...new Set(
      stocksList
        .flatMap((stocks) => (Array.isArray(stocks) ? stocks : []))
        .map((s) => String(s?.ticker || '').toUpperCase())
        .filter(Boolean),
    )].slice(0, MAX_TOURNAMENT_TICKERS);

    const quotes = {};
    // По 6 штук, как в рынке: не держим ответ Vercel на сотне запросов.
    for (let i = 0; i < tickers.length; i += 6) {
      const chunk = tickers.slice(i, i + 6);
      await Promise.all(chunk.map(async (ticker) => {
        try {
          quotes[ticker] = await invest.getQuote(ticker);
        } catch {
          quotes[ticker] = { ticker, price: null, priceExact: null, change: null };
        }
      }));
    }
    return quotes;
  }

  async function leaderboard(req) {
    const user = await requireUser(req);
    await ensureSchema();
    const me = await readState(user.id);
    const names = normalizeFriendNames(me.friendInvites);

    let users = [];
    if (names.length) {
      const res = await query(
        `SELECT id, username FROM users
          WHERE lower(username) = ANY($1::text[]) AND id <> $2::uuid
          ORDER BY lower(username)`,
        [names.map((n) => n.toLowerCase()), user.id],
      );
      users = res.rows;
    }

    let states = new Map();
    if (users.length) {
      const res = await query(
        'SELECT user_id, data FROM user_state WHERE user_id = ANY($1::uuid[])',
        [users.map((u) => u.id)],
      );
      states = new Map(res.rows.map((row) => [row.user_id, normalizeEconomy(row.data || {})]));
    }

    const members = users.map((u) => ({
      username: u.username,
      stocks: states.get(u.id)?.portfolioStocks || [],
    }));
    const quotes = await loadQuotes([me.portfolioStocks, ...members.map((m) => m.stocks)]);

    return {
      status: 200,
      body: {
        source: 'server',
        updatedAt: new Date().toISOString(),
        friends: members.map((m) => m.username),
        leaderboard: buildLeaderboard({
          me: { username: user.username, stocks: me.portfolioStocks },
          members,
          quotes,
        }),
      },
    };
  }

  async function listUsers(req, rawQuery) {
    const user = await requireUser(req);
    await ensureSchema();
    const q = normalizeUserQuery(rawQuery);
    const me = await readState(user.id);
    const friendNames = new Set(
      normalizeFriendNames(me.friendInvites).map((name) => name.toLowerCase()),
    );

    // position(...) вместо LIKE: логин может содержать % или _, и они не должны
    // превращаться в wildcard. Сейчас отдаём всех (q = ''), позже достаточно
    // передать поисковый запрос — API уже готов к фильтрации.
    const res = await query(
      `SELECT username, COUNT(*) OVER()::int AS total
         FROM users
        WHERE id <> $1::uuid
          AND ($2 = '' OR position(lower($2) in lower(username)) > 0)
        ORDER BY lower(username)
        LIMIT $3`,
      [user.id, q, MAX_TOURNAMENT_SEARCH_RESULTS],
    );

    return {
      status: 200,
      body: {
        source: 'server',
        query: q,
        total: Number(res.rows[0]?.total || 0),
        users: res.rows.map((row) => ({
          username: row.username,
          isFriend: friendNames.has(String(row.username).toLowerCase()),
        })),
      },
    };
  }

  async function addFriend(req, rawUsername) {
    const user = await requireUser(req);
    const username = String(rawUsername || '').trim().slice(0, 40);
    if (username.length < 2) throw apiError('BAD_FRIEND', 'Введите логин друга.', 400);
    if (username.toLowerCase() === String(user.username || '').toLowerCase()) {
      throw apiError('BAD_FRIEND', 'Нельзя добавить себя.', 400);
    }

    await ensureSchema();
    const target = await query(
      'SELECT username FROM users WHERE lower(username) = lower($1)',
      [username],
    );
    if (!target.rows.length) {
      throw apiError('USER_NOT_FOUND', 'Пользователь с таким логином не найден.', 404);
    }

    const me = await readState(user.id);
    const names = normalizeFriendNames(me.friendInvites);
    if (!names.some((n) => n.toLowerCase() === target.rows[0].username.toLowerCase())) {
      names.push(target.rows[0].username);
      await writeFriends(user.id, names.slice(0, MAX_TOURNAMENT_FRIENDS));
    }
    return leaderboard(req);
  }

  async function removeFriend(req, rawUsername) {
    const user = await requireUser(req);
    const username = String(rawUsername || '').trim().slice(0, 40).toLowerCase();
    if (!username) throw apiError('BAD_FRIEND', 'Не передан логин друга.', 400);
    await ensureSchema();
    const me = await readState(user.id);
    const names = normalizeFriendNames(me.friendInvites)
      .filter((n) => n.toLowerCase() !== username);
    await writeFriends(user.id, names);
    return leaderboard(req);
  }

  return { leaderboard, listUsers, addFriend, removeFriend };
}
