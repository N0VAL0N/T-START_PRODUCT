// ===== Интеграционный тест: HTTP + настоящая БД =====
// По умолчанию ПРОПУСКАЕТСЯ (чтобы `npm test` был быстрым и без сети/БД).
// Запуск: PowerShell `$env:RUN_DB_TESTS='1'; npm test`
//         bash      `RUN_DB_TESTS=1 npm test`
// Нужны DATABASE_URL и JWT_SECRET (из .env или окружения): поднимается настоящий
// server/index.mjs на свободном порту, создаётся временный пользователь и удаляется в конце.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Client } from 'pg';
import { createConfig } from '../config.mjs';
import { EXAM_ANSWER_KEY } from '../exam.mjs';

const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const cfg = createConfig(fileURLToPath(new URL('../..', import.meta.url)));
const enabled = process.env.RUN_DB_TESTS === '1' && !!cfg.DATABASE_URL && !!cfg.JWT_SECRET;
const username = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`; // ≤ 24 символов (лимит логина)
const otherUsername = `u${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const password = 'Smoke12345';

const freePort = () => new Promise((resolve, reject) => {
  const srv = createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const { port } = srv.address();
    srv.close(() => resolve(port));
  });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('HTTP + БД: деньги, лимиты и запрет экономических полей', { skip: !enabled }, async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(SERVER_DIR, 'index.mjs')], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });

  let cookie = '';
  const call = async (path, opts = {}) => {
    const res = await fetch(base + path, {
      method: opts.method || 'GET',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json };
  };
  const stateOf = (r) => r.json?.economy || r.json?.state || {};
  let registered = false;
  let otherRegistered = false;

  try {
    // Сервер стартует лениво: ждём /api/health до 20 секунд.
    const deadline = Date.now() + 20000;
    let up = false;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.ok) { up = true; break; }
      } catch { /* ещё не слушает */ }
      await sleep(250);
    }
    assert.ok(up, `server/index.mjs не поднялся на ${port}: ${logs.slice(-600)}`);
    assert.equal(child.exitCode, null, 'сервер упал при старте');

    // Без cookie сервер не отдаёт чужую экономику: user: null (клиент уходит в гостевой режим).
    let r = await call('/api/me');
    assert.equal(r.status, 200);
    assert.equal(r.json.user, null, 'без cookie нет пользователя и нет экономики');

    r = await call('/api/auth/register', { method: 'POST', body: { username, password } });
    assert.equal(r.status, 200, `register: ${r.status} ${JSON.stringify(r.json)}`);
    registered = true;

    // Второй реальный пользователь — для списка/поиска в дружеском вызове.
    // Регистрируем отдельным fetch, чтобы не перезаписать cookie основного теста.
    const otherRegister = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: otherUsername, password }),
    });
    assert.equal(otherRegister.status, 200, `register other: ${otherRegister.status}`);
    otherRegistered = true;

    r = await call('/api/tournament/users?q=');
    assert.equal(r.status, 200, `users: ${r.status} ${JSON.stringify(r.json)}`);
    assert.ok(r.json.users.every((u) => u.username !== username), 'себя в списке не показываем');
    const otherInList = r.json.users.find((u) => u.username === otherUsername);
    assert.ok(otherInList, 'все зарегистрированные пользователи видны без запроса');
    assert.equal(otherInList.isFriend, false, 'новый пользователь ещё не в турнире');
    assert.ok(r.json.total >= 1, 'total считает найденных пользователей');

    r = await call(`/api/tournament/users?q=${encodeURIComponent(otherUsername.slice(0, 10))}`);
    assert.equal(r.status, 200);
    assert.ok(r.json.users.some((u) => u.username === otherUsername), 'поиск работает по части логина');

    r = await call('/api/tournament/friends', { method: 'POST', body: { username: otherUsername } });
    assert.equal(r.status, 200, `add friend: ${r.status} ${JSON.stringify(r.json)}`);
    assert.ok(r.json.friends.includes(otherUsername), 'второй пользователь добавлен в турнир');

    r = await call(`/api/tournament/users?q=${encodeURIComponent(otherUsername)}`);
    assert.equal(r.status, 200);
    assert.equal(
      r.json.users.find((u) => u.username === otherUsername)?.isFriend,
      true,
      'поиск показывает, что пользователь уже в турнире',
    );

    r = await call('/api/me');
    assert.equal(r.status, 200);
    assert.equal(stateOf(r).balance, 1000, 'новый профиль получает 1000 ₽ и не может их «нарисовать»');
    assert.equal(stateOf(r).depositedTotal, 1000, 'стартовый капитал — первая база доходности');
    assert.deepEqual(stateOf(r).portfolioStocks, []);

    r = await call('/api/deposit', { method: 'POST', body: { amount: 500 } });
    assert.equal(r.status, 200);
    assert.equal(stateOf(r).balance, 1500);
    assert.equal(stateOf(r).depositedTotal, 1500, 'база доходности = стартовый капитал + пополнение');

    // Бонус за первый урок: одноразовый и фиксированной суммы (сервер её задаёт сам).
    r = await call('/api/deposit', { method: 'POST', body: { amount: 999999, reason: 'quest' } });
    assert.equal(r.status, 200, `quest: ${r.status} ${JSON.stringify(r.json)}`);
    assert.equal(r.json.amount, 1000, 'сумму квеста клиент не выбирает');
    assert.equal(r.json.questClaimed, true);
    assert.equal(stateOf(r).balance, 2500, 'награда начислена один раз');
    assert.equal(stateOf(r).depositedTotal, 2500, 'награда тоже увеличивает базу доходности');

    r = await call('/api/deposit', { method: 'POST', body: { amount: 1000, reason: 'quest' } });
    assert.equal(r.status, 409, 'повторный клейм награды запрещён');
    assert.equal(r.json.error, 'QUEST_ALREADY_CLAIMED');
    r = await call('/api/me');
    assert.equal(stateOf(r).balance, 2500, 'повторный клейм НЕ печатает деньги');
    assert.equal(stateOf(r).depositedTotal, 2500, 'база доходности не растёт от повторного клейма');

    r = await call('/api/deposit/limit');
    assert.equal(r.status, 200);
    assert.equal(r.json.used, 1500, 'квест тоже списывает дневной лимит');
    assert.equal(r.json.byDb, true, 'дневной лимит считается по таблице deposits');
    assert.equal(r.json.questClaimed, true, 'статус квеста приходит из user_state');

    const left = r.json.limit - r.json.used;
    r = await call('/api/deposit', { method: 'POST', body: { amount: left } });
    assert.equal(r.status, 200, 'остаток лимита можно выбрать');
    r = await call('/api/deposit', { method: 'POST', body: { amount: 1 } });
    assert.equal(r.status, 429);
    assert.equal(r.json.error, 'DEPOSIT_LIMIT_EXCEEDED');
    assert.equal(r.json.remaining, 0);

    // Бэкфилл для старых профилей: поля depositedTotal нет — GET /api/me восстанавливает
    // его по журналу deposits (стартовый капитал + все начисления).
    const db = new Client({ connectionString: cfg.DATABASE_URL });
    await db.connect();
    let journal = 0;
    try {
      await db.query(
        `UPDATE user_state SET data = data - 'depositedTotal'
          WHERE user_id = (SELECT id FROM users WHERE lower(username) = lower($1))`,
        [username],
      );
      const sum = await db.query(
        `SELECT COALESCE(SUM(d.amount), 0)::int AS total
           FROM deposits d JOIN users u ON u.id = d.user_id
          WHERE lower(u.username) = lower($1)`,
        [username],
      );
      journal = Number(sum.rows[0]?.total || 0);
    } finally {
      await db.end();
    }
    r = await call('/api/me');
    assert.equal(
      stateOf(r).depositedTotal,
      1000 + journal,
      'GET /api/me бэкфиллит базу доходности из журнала deposits',
    );

    // Прогресс (главы) живёт в БД и возвращается при новом входе.
    // examPassed клиентом не принимается: только серверная проверка ответов.
    r = await call('/api/state', { method: 'PUT', body: { chaptersDone: [1, 2, 3], examPassed: true } });
    assert.equal(r.status, 403, 'examPassed нельзя нарисовать через PUT /api/state');
    assert.equal(r.json.error, 'FORBIDDEN_FIELD');
    r = await call('/api/state', { method: 'PUT', body: { chaptersDone: [1, 2, 3] } });
    assert.equal(r.status, 200);

    const wrongAnswers = EXAM_ANSWER_KEY.map((a) => (a + 1) % 3);
    r = await call('/api/exam/submit', { method: 'POST', body: { answers: wrongAnswers } });
    assert.equal(r.status, 200);
    assert.equal(r.json.passed, false, 'сервер сверяет ответы');
    assert.ok(Array.isArray(r.json.review) && r.json.review.length > 0, 'разбор ошибок после попытки');
    const correctAnswers = EXAM_ANSWER_KEY;
    r = await call('/api/exam/submit', { method: 'POST', body: { answers: correctAnswers } });
    assert.equal(r.status, 200);
    assert.equal(r.json.passed, true);
    assert.equal(r.json.score, EXAM_ANSWER_KEY.length);

    r = await call('/api/me');
    assert.deepEqual(r.json.state.chaptersDone, [1, 2, 3], 'главы сохранены на сервере');
    assert.equal(r.json.state.examPassed, true, 'экзамен сохранён после проверки ответов');

    r = await call('/api/state', { method: 'PUT', body: { balance: 999999 } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'FORBIDDEN_FIELD');

    r = await call('/api/state', { method: 'PUT', body: { portfolioStocks: [] } });
    assert.equal(r.status, 403, 'портфель тоже серверный');

    r = await call('/api/state', { method: 'PUT', body: { goal: 'Интеграционный тест' } });
    assert.equal(r.status, 200);
    r = await call('/api/me');
    assert.equal(r.json?.state?.goal ?? r.json?.goal, 'Интеграционный тест', 'косметика сохраняется');

    // Заявки в БД: строка, вставленная «другим инстансом», видна через /api/pending.
    // Это проверяет, что очередь читается из orders, а не из Map процесса.
    const ordersDb = new Client({ connectionString: cfg.DATABASE_URL });
    await ordersDb.connect();
    const ownOrderId = `PO-TEST-${Date.now().toString(36).toUpperCase()}`;
    const foreignOrderId = `PO-FOREIGN-${Date.now().toString(36).toUpperCase()}`;
    try {
      const owner = await ordersDb.query('SELECT id FROM users WHERE lower(username) = lower($1)', [username]);
      const userKey = `u:${owner.rows[0].id}`;
      const insert = (id, key) => ordersDb.query(
        `INSERT INTO orders
           (id, user_key, ticker, lot, lots, quantity, direction, price, est_cost, status)
         VALUES ($1, $2, 'SBER', 1, 1, 1, 'BUY', 250, 250, 'PENDING_CONFIRM')`,
        [id, key],
      );
      await insert(ownOrderId, userKey);
      await insert(foreignOrderId, 'u:foreign-test');

      r = await call('/api/pending');
      assert.equal(r.status, 200);
      assert.ok(r.json.pending.some((o) => o.id === ownOrderId), 'своя заявка видна из БД');
      assert.ok(!r.json.pending.some((o) => o.id === foreignOrderId), 'чужая заявка не попадает в список');
      assert.equal('ownerKey' in (r.json.pending.find((o) => o.id === ownOrderId) || {}), false);

      r = await call('/api/invest/cancel', { method: 'POST', body: { orderId: foreignOrderId } });
      assert.equal(r.status, 403, 'чужую заявку нельзя отменить');
      assert.equal(r.json.error, 'ORDER_NOT_OWNED');

      r = await call('/api/invest/cancel', { method: 'POST', body: { orderId: ownOrderId } });
      assert.equal(r.status, 200, `отмена своей заявки: ${r.status} ${JSON.stringify(r.json)}`);
      const saved = await ordersDb.query('SELECT status FROM orders WHERE id = $1', [ownOrderId]);
      assert.equal(saved.rows[0]?.status, 'CANCELLED', 'отмена сохранена в БД');
    } finally {
      await ordersDb.query('DELETE FROM orders WHERE id = ANY($1::text[])', [[ownOrderId, foreignOrderId]]);
      await ordersDb.end();
    }

    // Идемпотентность сделки: повтор с тем же clientOrderId не исполняется второй раз.
    // Цена берётся у брокера; если T-Invest не настроен, сделка невозможна — пропускаем.
    const orderId = `itest${Date.now().toString(36)}`;
    r = await call('/api/trade', { method: 'POST', body: { ticker: 'SBER', qty: 1, side: 'buy', clientOrderId: orderId } });
    if (r.status === 200) {
      const first = r.json;
      assert.equal(first.replayed, false);
      assert.equal(first.clientOrderId, orderId);
      const dealsAfterFirst = stateOf(r).deals;

      r = await call('/api/trade', { method: 'POST', body: { ticker: 'SBER', qty: 1, side: 'buy', clientOrderId: orderId } });
      assert.equal(r.status, 200, 'повтор идемпотентного запроса — успех');
      assert.equal(r.json.replayed, true, 'сервер узнал повтор и не исполнил сделку заново');
      assert.equal(r.json.price, first.price, 'повтор возвращает исходную цену исполнения');
      assert.equal(stateOf(r).deals, dealsAfterFirst, 'число сделок не выросло');
      assert.equal(stateOf(r).balance, first.economy.balance, 'баланс не изменился повторно');

      // Продаём всю позицию: база доходности (пополнения) не обнуляется вместе с investedTotal.
      const depositedAfterBuy = stateOf(r).depositedTotal;
      r = await call('/api/trade', {
        method: 'POST',
        body: { ticker: 'SBER', qty: 1, side: 'sell', clientOrderId: `${orderId}sell` },
      });
      assert.equal(r.status, 200, `sell: ${r.status} ${JSON.stringify(r.json)}`);
      const sold = stateOf(r);
      assert.deepEqual(sold.portfolioStocks, [], 'позиция закрыта');
      assert.equal(sold.investedTotal, 0, 'себестоимость обнулилась');
      assert.equal(sold.depositedTotal, depositedAfterBuy, 'сделки не меняют сумму пополнений');
      assert.equal(
        sold.profitability,
        Number(((sold.realizedPnl / sold.depositedTotal) * 100).toFixed(2)),
        'доходность считается от суммы пополнений',
      );
    } else {
      assert.ok(
        ['NO_PRICE', 'INSUFFICIENT_FUNDS', 'RATE_LIMITED', 'LOT_NOT_MULTIPLE'].includes(r.json?.error),
        `неожиданная ошибка сделки: ${r.status} ${JSON.stringify(r.json)}`,
      );
    }

    // История сделок: курсор, сводка и имя бумаги. Сделки вставляем напрямую,
    // чтобы проверка не зависела от доступности брокера (T-Invest может быть не настроен).
    const historyDb = new Client({ connectionString: cfg.DATABASE_URL });
    await historyDb.connect();
    let oldTradeId = null;
    let newTradeId = null;
    try {
      const owner = await historyDb.query('SELECT id FROM users WHERE lower(username) = lower($1)', [username]);
      const userId = owner.rows[0]?.id;
      assert.ok(userId, 'временный пользователь существует');

      const older = await historyDb.query(
        `INSERT INTO trades (user_id, ticker, name, side, qty, price)
         VALUES ($1, 'SBER', 'Сбербанк', 'sell', 2, 300) RETURNING id`,
        [userId],
      );
      oldTradeId = String(older.rows[0].id);
      // Старая строка без имени: профиль должен показать тикер, а не пустоту.
      const newer = await historyDb.query(
        `INSERT INTO trades (user_id, ticker, name, side, qty, price)
         VALUES ($1, 'GAZP', NULL, 'buy', 1, 120) RETURNING id`,
        [userId],
      );
      newTradeId = String(newer.rows[0].id);

      r = await call('/api/trades?limit=1');
      assert.equal(r.status, 200, `trades: ${r.status} ${JSON.stringify(r.json)}`);
      assert.equal(r.json.trades.length, 1, 'limit соблюдается');
      assert.equal(r.json.trades[0].id, newTradeId, 'сначала самые свежие');
      assert.equal(r.json.trades[0].name, 'GAZP', 'пустое имя подменяется тикером');
      assert.equal(r.json.trades[0].total, 120, 'total = цена × количество');
      assert.equal(r.json.nextCursor, newTradeId, 'курсор указывает на последнюю строку страницы');
      assert.ok(r.json.summary.count >= 2, 'сводка считает все сделки пользователя');
      assert.ok(r.json.summary.buys >= 1 && r.json.summary.sells >= 1, 'сводка различает покупки/продажи');
      assert.ok(r.json.summary.turnover >= 720, 'оборот = сумма всех исполненных сделок');

      r = await call(`/api/trades?limit=1&beforeId=${newTradeId}`);
      assert.equal(r.status, 200);
      assert.equal(r.json.trades[0].id, oldTradeId, 'beforeId отдаёт следующую страницу');
      assert.equal(r.json.trades[0].name, 'Сбербанк', 'человеческое имя сохраняется');

      r = await call('/api/trades?limit=0');
      assert.equal(r.status, 200, 'некорректный limit не ломает ручку');
      assert.ok(r.json.trades.length >= 1, 'limit по умолчанию остаётся рабочим');
    } finally {
      if (oldTradeId || newTradeId) {
        await historyDb.query('DELETE FROM trades WHERE id = ANY($1::bigint[])', [[oldTradeId, newTradeId].filter(Boolean)]);
      }
      await historyDb.end();
    }
  } finally {
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      setTimeout(resolve, 5000);
    });

    const client = new Client({ connectionString: cfg.DATABASE_URL });
    await client.connect();
    try {
      if (otherRegistered) {
        const { rowCount: otherRows } = await client.query('DELETE FROM users WHERE username = $1', [otherUsername]);
        assert.equal(otherRows, 1, 'временный второй пользователь удалён');
      }
      const { rowCount } = await client.query('DELETE FROM users WHERE username = $1', [username]);
      if (registered) {
        assert.equal(rowCount, 1, 'временный пользователь удалён (user_state/deposits — каскадом)');
      }
    } finally {
      await client.end();
    }
  }
});
