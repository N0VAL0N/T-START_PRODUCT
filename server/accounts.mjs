// ===== Аккаунты: регистрация, вход, сессия, состояние, сделки, пополнения =====
// Только серверное состояние, физически защищённое БД. Клиент (IndexedDB) — кэш.
//
// Границы доверия (были главной дырой):
//   * клиент присылает только «прогресс» — главы, цель, настройки, аналитика;
//   * деньги, портфель и права на наряды считает сервер (state.mjs, /api/trade, /api/deposit);
//   * счёт песочницы принадлежит конкретному ключу пользователя (таблица sandbox_accounts).
import { randomUUID } from 'node:crypto';
import { query, ensureSchema, isDbAvailable, withTransaction } from './db.mjs';
import {
  hashPassword, verifyPassword, validateCredentials,
  signToken, verifyToken, getSessionToken,
} from './auth.mjs';
import { apiError, toHttpError } from './errors.mjs';
import { sanitizeTicker } from './validators.mjs';
import {
  START_BALANCE, MAX_SHARES_PER_TRADE, QUEST_REWARD,
  normalizeEconomy, pickEconomy, splitPatch, sanitizeClientPatch, applyTradeToState,
  sellExecutionPrice, roundMoney,
} from './state.mjs';
import { moscowDayKey } from './day.mjs';
import { scoreExam, STOCK_EXAM } from './exam.mjs';

// В dev отдаём клиенту текст ошибки, в проде — только машинный код (без утечек).
const IS_DEV = process.env.NODE_ENV !== 'production';

// 4xx от брокера (кроме таймаута/лимита) — определённый отказ. Сетевой сбой
// или 5xx означает «исход неизвестен»: деньги могли зачислиться.
function isDefiniteBrokerRejection(error) {
  const m = /^HTTP\s+(\d{3})\b/.exec(String(error?.message || ''));
  if (!m) return false;
  const status = Number(m[1]);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export function createAccounts({ config, invest = null, resolvePrice: priceFn = null }) {
  const secret = config.JWT_SECRET;
  const enabled = isDbAvailable() && !!secret;
  const depositLimit = Number(config.DEPOSIT_DAILY_LIMIT) || 5000;
  // Цена для сделок: только рыночный источник (invest.getQuote), никогда — тело запроса.
  const resolvePrice = typeof priceFn === 'function'
    ? priceFn
    : async (ticker) => {
      if (!invest) return 0;
      try {
        const q = await invest.getQuote(ticker);
        return roundMoney(Number(q?.priceExact ?? q?.price) || 0);
      } catch { return 0; }
    };
  // Человеческое имя бумаги для новой позиции портфеля (для UI). Цена берётся из resolvePrice.
  const resolveName = async (ticker) => {
    if (!invest) return ticker;
    try {
      const q = await invest.getQuote(ticker);
      const name = typeof q?.name === 'string' ? q.name.trim().slice(0, 80) : '';
      return name || ticker;
    } catch { return ticker; }
  };
  // Владельцы счетов песочницы в режиме без БД (локальная разработка): accountId → userKey.
  const sandboxOwners = new Map();

  function disabled() {
    return { status: 503, body: { error: 'ACCOUNTS_DISABLED', message: 'Аккаунты временно недоступны (нет БД/секрета на сервере).' } };
  }

  async function currentUser(req) {
    if (!enabled) return null;
    const token = getSessionToken(req);
    if (!token) return null;
    const payload = verifyToken(token, secret);
    if (!payload?.uid) return null;
    // token_version отзывает уже выданные cookie после выхода. Без этой проверки
    // скопированная cookie жила бы все 30 дней, даже после «Выйти».
    try {
      await ensureSchema();
      const res = await query('SELECT token_version FROM users WHERE id = $1', [payload.uid]);
      const row = res.rows[0];
      if (!row || Number(payload.ver) !== Number(row.token_version)) return null;
    } catch {
      return null;
    }
    return { id: payload.uid, username: payload.username };
  }

  // Ключ владельца для таблицы sandbox_accounts (совпадает с getUserKey в index.mjs).
  function userKeyOf(user) {
    return user?.id ? `u:${user.id}` : null;
  }

  async function register({ username, password }) {
    if (!enabled) return disabled();
    const v = validateCredentials(username, password);
    if (!v.ok) return { status: 400, body: { error: v.error, message: v.message } };
    await ensureSchema();

    const existing = await query('SELECT id FROM users WHERE lower(username) = lower($1)', [v.username]);
    if (existing.rows.length) return { status: 409, body: { error: 'USERNAME_TAKEN', message: 'Этот логин уже занят.' } };

    const id = randomUUID();
    const passHash = await hashPassword(password);
    try {
      await query('INSERT INTO users (id, username, pass_hash) VALUES ($1, $2, $3)', [id, v.username, passHash]);
    } catch (e) {
      // Гонка двух регистраций: UNIQUE (в т.ч. lower(username)) должен давать
      // понятный 409, а не 500 INTERNAL_ERROR.
      if (e?.code === '23505') {
        return { status: 409, body: { error: 'USERNAME_TAKEN', message: 'Этот логин уже занят.' } };
      }
      throw e;
    }
    // Сразу создаём «начинку», привязанную к пользователю (1:1 по user_id), чтобы
    // прогресс всегда было куда писать, а стартовый капитал был одинаковым у всех.
    // depositedTotal — база доходности: стартовый капитал считаем первым «пополнением»,
    // иначе у нового профиля без /api/deposit знаменатель был бы 0.
    await query(
      `INSERT INTO user_state (user_id, data) VALUES ($1, $2::jsonb) ON CONFLICT (user_id) DO NOTHING`,
      [id, JSON.stringify({ balance: START_BALANCE, depositedTotal: START_BALANCE })],
    );
    return { status: 200, body: { user: { id, username: v.username } }, setSession: { uid: id, username: v.username, ver: 0 } };
  }

  async function login({ username, password }) {
    if (!enabled) return disabled();
    const u = typeof username === 'string' ? username.trim() : '';
    if (!u || !password) return { status: 400, body: { error: 'BAD_CREDENTIALS', message: 'Введите логин и пароль.' } };
    await ensureSchema();

    const res = await query('SELECT id, username, pass_hash, token_version FROM users WHERE lower(username) = lower($1)', [u]);
    const row = res.rows[0];
    // verifyPassword асинхронный (scrypt в пуле потоков) — не блокируем event loop.
    const ok = row ? await verifyPassword(password, row.pass_hash) : false;
    if (!row || !ok) {
      return { status: 401, body: { error: 'INVALID_LOGIN', message: 'Неверный логин или пароль.' } };
    }
    return {
      status: 200,
      body: { user: { id: row.id, username: row.username } },
      setSession: { uid: row.id, username: row.username, ver: Number(row.token_version) || 0 },
    };
  }

  /** Выход: увеличиваем token_version, чтобы старые cookie перестали работать. */
  async function logout(req) {
    const user = await currentUser(req);
    if (!user) return { status: 200, body: { ok: true } };
    try {
      await query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [user.id]);
    } catch { /* cookie всё равно очистит вызывающий код */ }
    return { status: 200, body: { ok: true } };
  }


  async function getMe(req) {
    if (!enabled) return { ...disabled(), ok: false };
    const user = await currentUser(req);
    if (!user) return { status: 200, body: { user: null } };
    await ensureSchema();
    const res = await query('SELECT data, updated_at FROM user_state WHERE user_id = $1', [user.id]);
    // Отдаём нормализованную экономику (portfolio/qty/investedTotal всегда есть),
    // чтобы клиент не гадал, какие поля пришли, и не смешивал их с локальным кэшем.
    let state = normalizeEconomy(res.rows[0]?.data || { balance: START_BALANCE });
    let updatedAt = res.rows[0]?.updated_at || null;
    // Бэкфилл базы доходности по журналу пополнений: у профилей, созданных до
    // появления depositedTotal, счётчик восстанавливаем (стартовый капитал + deposits),
    // а не теряем. Уже начисленное значение не уменьшаем.
    const dep = await query(
      'SELECT COALESCE(SUM(amount), 0)::int AS total FROM deposits WHERE user_id = $1',
      [user.id],
    );
    const deposited = roundMoney(START_BALANCE + Number(dep.rows[0]?.total || 0));
    // Атомарный GREATEST: параллельное пополнение не может быть затёрто
    // меньшим значением, посчитанным на старом снимке.
    const upd = await query(
      `UPDATE user_state
          SET data = jsonb_set(
                data,
                '{depositedTotal}',
                to_jsonb(GREATEST(COALESCE((data->>'depositedTotal')::numeric, 0), $2::numeric))
              ),
              updated_at = now()
        WHERE user_id = $1
          AND COALESCE((data->>'depositedTotal')::numeric, 0) < $2::numeric
        RETURNING data, updated_at`,
      [user.id, deposited],
    );
    if (upd.rows[0]) {
      state = normalizeEconomy(upd.rows[0].data);
      updatedAt = upd.rows[0].updated_at;
    }
    return { status: 200, body: { user, state, updatedAt } };
  }

  async function loadState(userId) {
    const res = await query('SELECT data, updated_at FROM user_state WHERE user_id = $1', [userId]);
    const row = res.rows[0];
    return { data: row?.data || {}, updatedAt: row?.updated_at || null };
  }

  /** Запись состояния целиком. client — клиент транзакции (если нужно атомарно). */
  async function writeState(runner, userId, data) {
    const res = await runner.query(
      `INSERT INTO user_state (user_id, data, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
       RETURNING data, updated_at`,
      [userId, JSON.stringify(data)],
    );
    return { data: res.rows[0].data, updatedAt: res.rows[0].updated_at };
  }

  // Частичное обновление: клиент пишет только «прогресс».
  // Экономические поля (balance/portfolio/deals/unlockedOutfits/sandboxAccountId)
  // приходят от клиента → 403 FORBIDDEN_FIELD, а не «тихо игнорируем»:
  // молчаливый игнор маскирует взломанный клиент и мешает отладке.
  async function updateState(req, patch) {
    if (!enabled) return disabled();
    const user = await currentUser(req);
    if (!user) return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Требуется вход.' } };
    await ensureSchema();

    const { allowed, forbidden } = splitPatch(patch);
    if (forbidden.length) {
      return {
        status: 403,
        body: {
          error: 'FORBIDDEN_FIELD',
          message: `Эти поля считает сервер: ${forbidden.join(', ')}.`,
          fields: forbidden,
        },
      };
    }
    if (!Object.keys(allowed).length) {
      return { status: 400, body: { error: 'EMPTY_PATCH', message: 'Нет разрешённых полей.' } };
    }

    // merge JSONB на стороне БД (атомарно)
    const merged = await query(
      `INSERT INTO user_state (user_id, data, updated_at)
       VALUES ($1, $2::jsonb, now())
       ON CONFLICT (user_id)
       DO UPDATE SET data = user_state.data || EXCLUDED.data, updated_at = now()
       RETURNING data, updated_at`,
      [user.id, JSON.stringify(allowed)],
    );
    let data = merged.rows[0].data;

    // Наряды пересчитываем на сервере: активный костюм клиент выбирает сам,
    // но право его носить выдаёт только сервер.
    const state = normalizeEconomy(data);
    if (JSON.stringify(state.unlockedOutfits) !== JSON.stringify(data.unlockedOutfits || [])) {
      const upd = await query(
        `UPDATE user_state SET data = data || $2::jsonb WHERE user_id = $1 RETURNING data`,
        [user.id, JSON.stringify({ unlockedOutfits: state.unlockedOutfits })],
      );
      data = upd.rows[0].data;
    }
    // Клиент держит локальный кэш: отдаём нормализованный снимок серверной правды.
    return { status: 200, body: { state: normalizeEconomy(data), updatedAt: merged.rows[0].updated_at } };
  }

  // ---------- песочница: кто владеет счётом ----------
  /** Застолбить accountId за ключом пользователя. false — счёт уже чужой. */
  async function claimSandboxAccount(userKey, accountId) {
    if (!userKey || !accountId) return false;
    if (!enabled) {
      const owner = sandboxOwners.get(accountId);
      if (owner && owner !== userKey) return false;
      sandboxOwners.set(accountId, userKey);
      return true;
    }
    await ensureSchema();
    const ins = await query(
      `INSERT INTO sandbox_accounts (account_id, user_key) VALUES ($1, $2)
       ON CONFLICT (account_id) DO NOTHING RETURNING account_id`,
      [accountId, userKey],
    );
    if (ins.rows.length) return true;
    const own = await query('SELECT user_key FROM sandbox_accounts WHERE account_id = $1', [accountId]);
    return own.rows[0]?.user_key === userKey;
  }

  async function ownsSandboxAccount(userKey, accountId) {
    if (!userKey || !accountId) return false;
    if (!enabled) return sandboxOwners.get(accountId) === userKey;
    await ensureSchema();
    const res = await query('SELECT user_key FROM sandbox_accounts WHERE account_id = $1', [accountId]);
    return res.rows[0]?.user_key === userKey;
  }

  async function listOwnedAccounts(userKey) {
    if (!userKey) return [];
    if (!enabled) {
      return [...sandboxOwners.entries()].filter(([, k]) => k === userKey).map(([id]) => id);
    }
    await ensureSchema();
    const res = await query('SELECT account_id FROM sandbox_accounts WHERE user_key = $1 ORDER BY created_at', [userKey]);
    return res.rows.map((r) => r.account_id);
  }

  // Привязка счёта к профилю — только сервер (поле sandboxAccountId клиенту недоступно).
  async function bindSandboxAccount(req, accountId) {
    if (!enabled) return disabled();
    const user = await currentUser(req);
    if (!user) return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Требуется вход.' } };
    const id = typeof accountId === 'string' ? accountId.trim().slice(0, 64) : '';
    if (!id) return { status: 400, body: { error: 'BAD_REQUEST', message: 'Нет accountId.' } };
    if (!(await claimSandboxAccount(userKeyOf(user), id))) {
      return { status: 403, body: { error: 'ACCOUNT_NOT_OWNED', message: 'Этот счёт принадлежит другому пользователю.' } };
    }
    await ensureSchema();
    const res = await query(
      `INSERT INTO user_state (user_id, data, updated_at)
       VALUES ($1, jsonb_build_object('sandboxAccountId', $2::text), now())
       ON CONFLICT (user_id)
       DO UPDATE SET data = user_state.data || jsonb_build_object('sandboxAccountId', $2::text), updated_at = now()
       RETURNING data`,
      [user.id, id],
    );
    return { status: 200, body: { ok: true, accountId: id, state: normalizeEconomy(res.rows[0].data) } };
  }

  // ---------- сделки ----------
  // Экзамен — серверное условие торговли: клиентский флаг больше не принимается,
  // поэтому и /api/trade, и брокерские заявки проверяют одно поле в user_state.
  async function hasExamPassed(req) {
    if (!enabled) return true; // локальная разработка без БД
    const user = await currentUser(req);
    if (!user) return false;
    await ensureSchema();
    const res = await query('SELECT data FROM user_state WHERE user_id = $1', [user.id]);
    return res.rows[0]?.data?.examPassed === true;
  }

  // clientOrderId — ключ идемпотентности от клиента. Повтор с тем же ключом
  // возвращает уже исполненную сделку и НЕ меняет деньги второй раз
  // (двойной клик, ретрай после таймаута, повторная отправка формы).
  const sanitizeOrderId = (v) => {
    const s = typeof v === 'string' ? v.trim() : '';
    return /^[A-Za-z0-9_-]{8,64}$/.test(s) ? s : null;
  };

  async function applyTrade(req, { ticker, qty, side, clientOrderId }) {
    if (!enabled) return disabled();
    const user = await currentUser(req);
    if (!user) return { status: 401, body: { error: 'AUTH_REQUIRED', message: 'Войди в профиль, чтобы совершать сделки.' } };
    if (!(await hasExamPassed(req))) {
      return { status: 403, body: { error: 'EXAM_REQUIRED', message: 'Сначала сдай экзамен по акции в карточке бумаги.' } };
    }

    let t;
    try { t = sanitizeTicker(ticker); } catch { return { status: 400, body: { error: 'BAD_TICKER', message: 'Неизвестный тикер.' } }; }
    const q = Math.floor(Number(qty));
    if (!Number.isFinite(q) || q < 1 || q > MAX_SHARES_PER_TRADE) {
      return { status: 400, body: { error: 'BAD_QTY', message: `Количество — целое от 1 до ${MAX_SHARES_PER_TRADE} шт.` } };
    }
    const s = side === 'sell' ? 'sell' : side === 'buy' ? 'buy' : null;
    if (!s) return { status: 400, body: { error: 'BAD_SIDE', message: 'side: buy или sell.' } };
    const orderKey = sanitizeOrderId(clientOrderId);

    // Игровая экономика считает штуки, но брокер принимает только кратные лоту
    // количества. Иначе игра покупала 1 шт., а брокерская заявка молча
    // превращалась в 10 шт. (или не создавалась вовсе).
    let lot = 1;
    if (invest) {
      try {
        const share = await invest.resolveTradeableShare(t);
        lot = Math.max(1, Math.floor(Number(share?.lot) || 1));
      } catch { /* если справочник недоступен, цену ниже всё равно проверим */ }
    }
    if (lot > 1 && q % lot !== 0) {
      return {
        status: 409,
        body: {
          error: 'LOT_NOT_MULTIPLE',
          message: `По ${t} можно торговать кратно ${lot} шт.`,
          lot, qty: q, nearestLots: Math.floor(q / lot),
        },
      };
    }

    const marketPrice = roundMoney(Number(await resolvePrice(t)) || 0);
    if (marketPrice <= 0) {
      return { status: 409, body: { error: 'NO_PRICE', message: `Нет актуальной цены по ${t}. Попробуй позже.` } };
    }
    // Продажа исполняется по цене, в которую уже включены расходы (без отдельной
    // строки «комиссия» в ответе и в UI). Покупка — по рыночной цене.
    const price = s === 'sell' ? sellExecutionPrice(marketPrice) : marketPrice;
    if (price <= 0) {
      return { status: 409, body: { error: 'NO_PRICE', message: `Нет актуальной цены по ${t}. Попробуй позже.` } };
    }
    // Имя бумаги резолвим ДО транзакции: внутри неё нельзя ждать сеть, держа блокировку строки.
    const stockName = await resolveName(t);
    await ensureSchema();

    try {
      const out = await withTransaction(async (client) => {
        const cur = await client.query('SELECT data FROM user_state WHERE user_id = $1 FOR UPDATE', [user.id]);

        // Идемпотентность: ключ уже исполнялся → отдаём сохранённый результат.
        if (orderKey) {
          const prev = await client.query(
            'SELECT ticker, side, qty, price FROM trades WHERE user_id = $1 AND client_order_id = $2',
            [user.id, orderKey],
          );
          if (prev.rows.length) {
            const row = prev.rows[0];
            // Ключ идемпотентности действует только для того же тела сделки.
            // Иначе повтор с другим тикером/стороной возвращал бы чужой результат.
            if (row.ticker !== t || row.side !== s || Number(row.qty) !== q) {
              throw apiError('CLIENT_ORDER_CONFLICT', 'Этот clientOrderId уже использован для другой сделки.', 409);
            }
            return {
              replayed: true,
              state: normalizeEconomy(cur.rows[0]?.data || { balance: START_BALANCE }),
              trade: { ticker: row.ticker, side: row.side, qty: row.qty, price: row.price },
            };
          }
        }

        // Вся математика сделки — в чистой applyTradeToState (её покрывают тесты);
        // здесь только блокировка строки и запись результата.
        const next = applyTradeToState(cur.rows[0]?.data || { balance: START_BALANCE }, {
          ticker: t, side: s, qty: q, price, name: stockName,
        });
        await writeState(client, user.id, next);
        // Журнал: даже без ключа храним историю (NULL допускает множество строк).
        // ON CONFLICT закрывает гонку двух одинаковых запросов: второй не получает
        // 500, а уходит в ветку replay ниже.
        const ins = await client.query(
          `INSERT INTO trades (user_id, client_order_id, ticker, name, side, qty, price)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id, client_order_id) DO NOTHING
           RETURNING id`,
          [user.id, orderKey, t, stockName, s, q, price],
        );
        if (!ins.rows.length) throw apiError('TRADE_REPLAY_RACE', 'Сделка уже записана параллельным запросом.', 409);
        return { replayed: false, state: next, trade: { ticker: t, side: s, qty: q, price } };
      });

      const { trade: done, state } = out;
      return {
        status: 200,
        body: {
          ok: true,
          ticker: done.ticker, qty: done.qty, side: done.side, price: done.price,
          replayed: out.replayed, clientOrderId: orderKey,
          economy: pickEconomy(state), state,
        },
      };
    } catch (e) {
      // Гонка: первый запрос уже закоммитил сделку, второй получил конфликт.
      // Возвращаем сохранённый результат вместо 500.
      if (orderKey && (e?.code === 'TRADE_REPLAY_RACE' || e?.code === '23505')) {
        try {
          const [prev, cur] = await Promise.all([
            query('SELECT ticker, side, qty, price FROM trades WHERE user_id = $1 AND client_order_id = $2', [user.id, orderKey]),
            query('SELECT data FROM user_state WHERE user_id = $1', [user.id]),
          ]);
          const row = prev.rows[0];
          if (row) {
            // Гонка не должна выдавать чужое тело сделки за успех: сверяем
            // тикер, сторону и количество так же, как в спокойной ветке SELECT.
            if (row.ticker !== t || row.side !== s || Number(row.qty) !== q) {
              return {
                status: 409,
                body: {
                  error: 'CLIENT_ORDER_CONFLICT',
                  message: 'Этот clientOrderId уже использован для другой сделки.',
                  economy: null,
                },
              };
            }
            const state = normalizeEconomy(cur.rows[0]?.data || { balance: START_BALANCE });
            return {
              status: 200,
              body: {
                ok: true,
                ticker: row.ticker, qty: row.qty, side: row.side, price: row.price,
                replayed: true, clientOrderId: orderKey,
                economy: pickEconomy(state), state,
              },
            };
          }
        } catch { /* ниже вернём исходную ошибку */ }
      }
      const { status, body } = toHttpError(e, { isDev: IS_DEV });
      return { status, body: { ...body, economy: null } };
    }
  }

  // ---------- история сделок ----------
  // Отдаём только сделки текущего пользователя. Цена — исполнения (для продажи
  // уже с включёнными расходами), поэтому отдельного поля «комиссия» нет.
  async function listTrades(req, { limit = 30, beforeId = null } = {}) {
    if (!enabled) return disabled();
    const user = await currentUser(req);
    if (!user) return { status: 401, body: { error: 'AUTH_REQUIRED', message: 'Войди в профиль, чтобы увидеть историю.' } };
    await ensureSchema();

    const max = Math.min(100, Math.max(1, Math.floor(Number(limit) || 30)));
    const before = Number(beforeId);
    const cursor = Number.isFinite(before) && before > 0 ? String(Math.floor(before)) : null;

    const rows = await query(
      `SELECT id, ticker, COALESCE(NULLIF(name, ''), ticker) AS name, side, qty, price, created_at
         FROM trades
        WHERE user_id = $1
          AND ($2::bigint IS NULL OR id < $2::bigint)
        ORDER BY id DESC
        LIMIT $3`,
      [user.id, cursor, max],
    );

    const summaryRes = await query(
      `SELECT COUNT(*)::int AS count,
              COUNT(*) FILTER (WHERE side = 'buy')::int AS buys,
              COUNT(*) FILTER (WHERE side = 'sell')::int AS sells,
              COALESCE(SUM(price * qty), 0)::numeric AS turnover
         FROM trades
        WHERE user_id = $1`,
      [user.id],
    );
    const summaryRow = summaryRes.rows[0] || {};

    const trades = rows.rows.map((r) => ({
      id: String(r.id),
      ticker: r.ticker,
      name: r.name || r.ticker,
      side: r.side,
      qty: Number(r.qty) || 0,
      price: Number(r.price) || 0,
      total: roundMoney((Number(r.price) || 0) * (Number(r.qty) || 0)),
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));

    return {
      status: 200,
      body: {
        trades,
        summary: {
          count: Number(summaryRow.count) || 0,
          buys: Number(summaryRow.buys) || 0,
          sells: Number(summaryRow.sells) || 0,
          turnover: Number(summaryRow.turnover) || 0,
        },
        nextCursor: trades.length === max ? trades[trades.length - 1].id : null,
      },
    };
  }

  // ---------- пополнение (виртуальные рубли) ----------
  // Лимит считается по журналу в БД: рестарт процесса и второй инстанс
  // больше не «обнуляют» дневной лимит.
  async function depositStatus(req) {
    const empty = { limit: depositLimit, used: 0, remaining: depositLimit, byDb: false, questClaimed: false, questReward: QUEST_REWARD };
    if (!enabled) return { status: 200, body: empty };
    const user = await currentUser(req);
    if (!user) return { status: 200, body: empty };
    await ensureSchema();
    const today = moscowDayKey();
    const res = await query(
      `SELECT COALESCE(SUM(amount), 0)::int AS used FROM deposits WHERE user_id = $1 AND day = $2::date`,
      [user.id, today],
    );
    // Приветственный бонус за первый урок — одноразовый: отметка живёт в user_state (клиенту недоступна).
    const us = await query('SELECT data FROM user_state WHERE user_id = $1', [user.id]);
    const questClaimed = Boolean(us.rows[0]?.data?.questClaimed);
    const used = Number(res.rows[0]?.used || 0);
    return {
      status: 200,
      body: {
        limit: depositLimit, used, remaining: Math.max(0, depositLimit - used),
        byDb: true, questClaimed, questReward: QUEST_REWARD,
      },
    };
  }

  async function applyDeposit(req, { amount, reason }) {
    if (!enabled) return disabled();
    const user = await currentUser(req);
    if (!user) return { status: 401, body: { error: 'AUTH_REQUIRED', message: 'Войди в профиль, чтобы пополнить счёт.' } };
    // Сумму бонуса за первый урок клиент не выбирает: сервер всегда начисляет QUEST_REWARD.
    const isQuest = reason === 'quest';
    const value = isQuest ? QUEST_REWARD : Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= 0) return { status: 400, body: { error: 'BAD_AMOUNT', message: 'Сумма должна быть больше нуля.' } };
    if (value > depositLimit) {
      return { status: 429, body: { error: 'DEPOSIT_LIMIT_EXCEEDED', message: `Максимум ${depositLimit} ₽ в день.`, limit: depositLimit, used: 0, remaining: depositLimit } };
    }
    await ensureSchema();

    try {
      const out = await withTransaction(async (client) => {
        // Блокируем строку пользователя, чтобы два параллельных пополнения
        // не проскочили лимит и не потеряли одно из начислений.
        const cur = await client.query('SELECT data FROM user_state WHERE user_id = $1 FOR UPDATE', [user.id]);
        const data = normalizeEconomy(cur.rows[0]?.data || { balance: START_BALANCE });
        // Повторный клейм бонуса — 409 и НИКАКИХ начислений (было: печатали деньги).
        if (isQuest && data.questClaimed) {
          throw apiError('QUEST_ALREADY_CLAIMED', 'Приветственный бонус уже получен.', 409, {
            body: { questClaimed: true, amount: QUEST_REWARD },
          });
        }
        const sums = await client.query(
          `SELECT COALESCE(SUM(amount) FILTER (WHERE day = $2::date), 0)::int AS today,
                  COALESCE(SUM(amount), 0)::int AS total
             FROM deposits WHERE user_id = $1`,
          [user.id, moscowDayKey()],
        );
        const used = Number(sums.rows[0]?.today || 0);
        const allTime = Number(sums.rows[0]?.total || 0);
        const left = Math.max(0, depositLimit - used);
        if (value > left) {
          throw apiError('DEPOSIT_LIMIT_EXCEEDED', `Дневной лимит пополнений (${depositLimit} ₽) исчерпан. Доступно сегодня: ${left} ₽.`, 429, {
            body: { limit: depositLimit, used, remaining: left, amount: value },
          });
        }
        await client.query('INSERT INTO deposits (user_id, amount, day) VALUES ($1, $2, $3::date)', [user.id, value, moscowDayKey()]);
        data.balance = roundMoney(data.balance + value);
        // База доходности = стартовый капитал + все пополнения (награда тоже пишется
        // в deposits), поэтому сделки её не меняют и прибыль не «обнуляется».
        data.depositedTotal = roundMoney(Math.max(
          Number(data.depositedTotal) || 0,
          START_BALANCE + allTime,
        ) + value);
        if (isQuest) data.questClaimed = new Date().toISOString();
        const next = normalizeEconomy(data);
        await writeState(client, user.id, next);
        return { state: next, used: used + value, remaining: Math.max(0, depositLimit - (used + value)) };
      });
      return {
        status: 200,
        body: {
          ok: true, amount: value, limit: depositLimit, used: out.used, remaining: out.remaining,
          questClaimed: Boolean(out.state.questClaimed), questReward: QUEST_REWARD,
          balance: out.state.balance, economy: pickEconomy(out.state), state: out.state,
        },
      };
    } catch (e) {
      const { status, body } = toHttpError(e, { isDev: IS_DEV });
      return { status, body: { ok: false, ...body } };
    }
  }

  // ---------- экзамен ----------
  // Клиент больше не может прислать examPassed в PUT /api/state. Факт сдачи
  // подтверждает только сервер, сверив ответы с STOCK_EXAM.
  async function submitExam(req, answers) {
    if (!enabled) return disabled();
    const user = await currentUser(req);
    if (!user) return { status: 401, body: { error: 'AUTH_REQUIRED', message: 'Войди в профиль, чтобы сдать экзамен.' } };
    if (!Array.isArray(answers) || answers.length !== STOCK_EXAM.length) {
      return { status: 400, body: { error: 'BAD_ANSWERS', message: 'Нужно ответить на все вопросы.' } };
    }
    const result = scoreExam(answers);
    if (result.passed) {
      await ensureSchema();
      await query(
        `INSERT INTO user_state (user_id, data, updated_at)
         VALUES ($1, jsonb_build_object('examPassed', true), now())
         ON CONFLICT (user_id)
         DO UPDATE SET data = user_state.data || jsonb_build_object('examPassed', true), updated_at = now()`,
        [user.id],
      );
    }
    return {
      status: 200,
      body: {
        ok: true, passed: result.passed, score: result.score,
        total: result.total, passScore: result.passScore,
        review: result.review,
      },
    };
  }

  // ---------- пополнение брокерской песочницы ----------
  // Публичный payin раньше принимал любую сумму. Теперь это тот же денежный
  // потолок, что у /api/deposit: не больше DEPOSIT_DAILY_LIMIT в сутки (МСК).
  const payInUsage = new Map();

  async function applySandboxPayIn(req, userKey, { accountId, rub }) {
    const amount = Math.round(Number(rub));
    if (!Number.isFinite(amount) || amount <= 0) {
      return { status: 400, body: { ok: false, error: 'BAD_AMOUNT', message: 'Сумма должна быть больше нуля.' } };
    }
    if (amount > depositLimit) {
      return {
        status: 429,
        body: {
          ok: false, error: 'DEPOSIT_LIMIT_EXCEEDED',
          message: `Максимум ${depositLimit} ₽ в день.`,
          limit: depositLimit, used: 0, remaining: depositLimit,
        },
      };
    }
    const key = String(userKey || 'anon');
    const today = moscowDayKey();
    const checkLimit = (used) => {
      const left = Math.max(0, depositLimit - used);
      if (amount > left) {
        return {
          status: 429,
          body: {
            ok: false, error: 'DEPOSIT_LIMIT_EXCEEDED',
            message: `Дневной лимит пополнений (${depositLimit} ₽) исчерпан. Доступно сегодня: ${left} ₽.`,
            limit: depositLimit, used, remaining: left,
          },
        };
      }
      return null;
    };

    if (!enabled) {
      const rec = payInUsage.get(key);
      const used = rec && rec.day === today ? rec.used : 0;
      const denied = checkLimit(used);
      if (denied) return denied;
      if (!invest) return { status: 503, body: { ok: false, error: 'ACCOUNTS_DISABLED', message: 'Песочница недоступна.' } };
      try {
        await invest.sandboxPayIn(accountId, amount);
      } catch (e) {
        return { status: 502, body: { ok: false, error: 'UPSTREAM_ERROR', message: e.message } };
      }
      payInUsage.set(key, { day: today, used: used + amount });
      return { status: 200, body: { ok: true, amount, limit: depositLimit, used: used + amount, remaining: Math.max(0, depositLimit - used - amount) } };
    }

    if (!invest) return { status: 503, body: { ok: false, error: 'ACCOUNTS_DISABLED', message: 'Песочница недоступна.' } };
    await ensureSchema();

    let reservation;
    try {
      // Внешний HTTP нельзя держать внутри транзакции: брокер мог зачислить
      // деньги, а commit — откатиться. Поэтому сначала короткая транзакция
      // фиксирует резерв (он сразу учитывается в лимите), затем вызываем брокера.
      reservation = await withTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`payin:${key}`]);
        const sum = await client.query(
          `SELECT COALESCE(SUM(amount), 0)::int AS used
             FROM sandbox_payins
            WHERE user_key = $1 AND day = $2::date AND status <> 'failed'`,
          [key, today],
        );
        const used = Number(sum.rows[0]?.used || 0);
        const denied = checkLimit(used);
        if (denied) throw apiError('DEPOSIT_LIMIT_EXCEEDED', denied.body.message, 429, { body: denied.body });
        const ins = await client.query(
          `INSERT INTO sandbox_payins (user_key, account_id, amount, day, status, request_id)
           VALUES ($1, $2, $3, $4::date, 'reserved', $5)
           RETURNING id`,
          [key, accountId, amount, today, randomUUID()],
        );
        return { id: ins.rows[0].id, used: used + amount };
      });
    } catch (e) {
      const { status, body } = toHttpError(e, { isDev: IS_DEV });
      return { status, body: { ok: false, ...body } };
    }

    try {
      await invest.sandboxPayIn(accountId, amount);
    } catch (e) {
      // Определённый отказ освобождает лимит. Неизвестный исход оставляем
      // зарезервированным: повтор может задвоить зачисление.
      const nextStatus = isDefiniteBrokerRejection(e) ? 'failed' : 'unknown';
      try {
        await query('UPDATE sandbox_payins SET status = $2 WHERE id = $1', [reservation.id, nextStatus]);
      } catch { /* резерв всё равно учитывается в лимите */ }
      return {
        status: 502,
        body: {
          ok: false,
          error: 'UPSTREAM_ERROR',
          message: isDefiniteBrokerRejection(e)
            ? 'Брокер отклонил пополнение. Лимит не списан.'
            : 'Исход пополнения неизвестен. Проверь баланс перед повтором.',
          outcomeUnknown: nextStatus === 'unknown',
        },
      };
    }

    // Брокер подтвердил. Если отметить строку не удалось, резерв уже учтён в
    // лимите, поэтому деньги не «потеряются» для защиты от повторов.
    try {
      await query("UPDATE sandbox_payins SET status = 'confirmed' WHERE id = $1", [reservation.id]);
    } catch { /* статус останется reserved, но лимит уже занят */ }

    return {
      status: 200,
      body: {
        ok: true, amount, limit: depositLimit, used: reservation.used,
        remaining: Math.max(0, depositLimit - reservation.used),
      },
    };
  }

  function issueToken(session) {
    return signToken(session, secret);
  }

  return {
    enabled, register, login, logout, getMe, updateState, currentUser, issueToken,
    claimSandboxAccount, ownsSandboxAccount, listOwnedAccounts, bindSandboxAccount,
    applyTrade, listTrades, applyDeposit, depositStatus, submitExam, applySandboxPayIn,
    hasExamPassed,
    // обратная совместимость: sanitizeState теперь = санитайзер клиентских полей
    sanitizeState: sanitizeClientPatch,
  };
}

