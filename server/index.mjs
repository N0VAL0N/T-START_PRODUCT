import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfig } from './config.mjs';
import { createHttpsJson } from './tls.mjs';
import { createInvest } from './invest.mjs';
import { createAI } from './ai.mjs';
import { createOrders } from './orders.mjs';
import { createDeposit } from './deposit.mjs';
import { createStatic } from './static.mjs';
import { sanitizeHistory, fromQ } from './utils.mjs';
import { sanitizeTicker, sanitizeLots, sanitizeShares, sanitizeDirection, sanitizeInstrumentTicker, sanitizeInstrumentId } from './validators.mjs';
import { initDb, isDbAvailable } from './db.mjs';
import { createDbOrderStore, createMemoryOrderStore } from './orderStore.mjs';
import { createAccounts } from './accounts.mjs';
import { createMcpAccess } from './mcp.mjs';
import { createRealAccount } from './realAccount.mjs';
import { createTournament } from './tournament.mjs';
import { apiError, toHttpError } from './errors.mjs';
import { createLimiter, createDbLimiter, clientIp } from './ratelimit.mjs';

import { buildSessionCookie, buildClearCookie, parseCookies } from './auth.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

const config = createConfig(root);
const IS_DEV = process.env.NODE_ENV !== 'production';
// Cookie с флагом Secure на проде (Vercel/HTTPS) и без — на localhost.
// На Vercel запросы всегда https; локально TSTART_PORT на http.
const IS_SECURE = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production' || !!process.env.TSTART_HTTPS;
const httpsJson = createHttpsJson(root, config);
const invest = createInvest({ httpsJson, config });

// --- Аккаунты и заявки (Vercel Postgres / Neon) ---
// initDb вызываем ДО создания заявок: с БД они пишутся в таблицу orders и
// переживают рестарт; без DATABASE_URL остаётся память процесса.
initDb(config);
const orderStore = isDbAvailable() ? createDbOrderStore() : createMemoryOrderStore();
const orders = createOrders({
  investCall: invest.investCall,
  fromQ,
  getQuote: invest.getQuote,
  resolveTradeableShare: invest.resolveTradeableShare,
  store: orderStore,
});
const ai = createAI({ config, invest, orders });
const deposit = createDeposit({ config });
const serveStatic = createStatic(root);

// invest передаём как источник цен для серверных сделок (клиентскую цену не доверяем).
const accounts = createAccounts({ config, invest });
const mcp = createMcpAccess({
  config,
  getCurrentUser: (req) => accounts.currentUser(req),
  secure: IS_SECURE,
});
// Реальный счёт — отдельный read-only контур, не связанный с песочницей и
// игровым портфелем. Токен брокера читается только из config (Vercel ENV).
const realAccount = createRealAccount({ config, httpsJson });
// Дружеский вызов: серверный лидерборд по зарегистрированным пользователям.
// Без БД/аккаунтов модуль вернёт 503, а клиент останется в локальном режиме.
const tournament = createTournament({
  accountsEnabled: accounts.enabled,
  getCurrentUser: (req) => accounts.currentUser(req),
  invest,
});
if (!accounts.enabled) {
  console.log('[accounts] выключены (нет DATABASE_URL и/или JWT_SECRET) — фичи аккаунтов недоступны.');
}

// --- Защита от флуда/перебора ---
// Логин/регистрация: 10 попыток в минуту с одного IP (перебор пароля).
// С БД окно общее для инстансов; без БД — память процесса.
const authLimiter = isDbAvailable()
  ? createDbLimiter({ windowMs: 60_000, max: 10 })
  : createLimiter({ windowMs: 60_000, max: 10 });
// ИИ-чат: 20 сообщений в минуту (платный ключ + внешние квоты).
const chatLimiter = createLimiter({ windowMs: 60_000, max: 20 });
// Деньги: сделки/пополнения/заявки — 30 операций в минуту на владельца.
// При сбое БД fail-closed: иначе каждый инстанс считал бы свои 30.
const moneyLimiter = isDbAvailable()
  ? createDbLimiter({ windowMs: 60_000, max: 30, failClosed: true })
  : createLimiter({ windowMs: 60_000, max: 30 });
// Реальный счёт: запросы к брокеру платные по квотам, поэтому 30/мин на
// пользователя и fail-closed при недоступности общего счётчика в БД.
const realLimiter = isDbAvailable()
  ? createDbLimiter({ windowMs: 60_000, max: 30, failClosed: true })
  : createLimiter({ windowMs: 60_000, max: 30 });
// Турнир читает портфели и котировки: ограничиваем 30 запросов в минуту.
// Без БД счётчик локальный — это только социальная ручка, деньги не двигает.
const socialLimiter = isDbAvailable()
  ? createDbLimiter({ windowMs: 60_000, max: 30 })
  : createLimiter({ windowMs: 60_000, max: 30 });
// Поиск по пользователям — дешёвое чтение таблицы users, но живой ввод шлёт
// запросы чаще, чем лидерборд. 60/мин на инстанс достаточно и не мешает фильтру.
const userSearchLimiter = createLimiter({ windowMs: 60_000, max: 60 });

/** true — запрос отклонён (ответ уже отправлен). */
async function tooMany(res, limiter, key, extraHeaders = {}) {
  const r = await limiter.hit(key);
  if (r.ok) return false;
  if (r.unavailable) {
    send(res, 503, {
      error: 'RATE_LIMIT_UNAVAILABLE',
      message: 'Лимит операций временно недоступен. Повтори через минуту.',
    }, { ...extraHeaders, 'Retry-After': String(r.retryAfter || 60) });
    return true;
  }
  send(res, 429, {
    error: 'RATE_LIMITED',
    message: `Слишком много запросов. Повтори через ${r.retryAfter} с.`,
  }, { ...extraHeaders, 'Retry-After': String(r.retryAfter) });
  return true;
}

// Общий ключ денежных ручек: владелец (u:… / c:…), иначе IP. Один и тот же
// ключ у trade/deposit/order/payin — лимит нельзя обойти сменой эндпоинта.
async function moneyLimitKey(req) {
  const key = await getUserKey(req);
  return `money:${key || `ip:${clientIp(req)}`}`;
}

/**
 * Доступ к реальному счёту: тот же код из ENV, что и у /api/mcp, плюс
 * необязательный allowlist логинов MCP_ALLOWED_USERS. Возвращает пользователя
 * или null (ответ уже отправлен).
 */
async function requireRealAccess(req, res) {
  const auth = await mcp.authorize(req);
  if (!auth.ok) {
    send(res, auth.status, {
      error: auth.code,
      message: auth.code === 'MCP_ACCESS_REQUIRED'
        ? 'Сначала подтверди код доступа в настройках.'
        : 'Реальный счёт недоступен.',
    }, NO_STORE);
    return null;
  }
  if (!realAccount.isUserAllowed(auth.user)) {
    send(res, 403, {
      error: 'REAL_ACCOUNT_NOT_ALLOWED',
      message: 'Этот логин не входит в пилот реального счёта.',
    }, NO_STORE);
    return null;
  }
  const userKey = auth.user?.id || auth.user?.username || clientIp(req);
  if (await tooMany(res, realLimiter, `real:${userKey}`, NO_STORE)) return null;
  return auth.user;
}

// CORS по умолчанию выключен: фронт ходит на тот же origin через Vite-proxy
// или статику этого же сервера. Открытый `*` на cookie-ручках не нужен и
// позволяет читать ответы с чужих сайтов, поэтому origin задаётся явно в ENV.
const CORS_ORIGIN = String(process.env.CORS_ORIGIN || '').trim();
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function corsHeaders() {
  if (!CORS_ORIGIN || CORS_ORIGIN === '*') return {};
  return {
    'Access-Control-Allow-Origin': CORS_ORIGIN,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
}

function send(res, status, obj, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    ...corsHeaders(),
    ...extraHeaders,
  });
  res.end(JSON.stringify(obj));
}

// Данные реального счёта не должны оседать в кэше браузера после выхода.
const NO_STORE = { 'Cache-Control': 'no-store' };

// Ограничение размера тела: без него один запрос мог прислать сотни МБ JSON
// и съесть память процесса (state/analytics принимают массивы).
const MAX_BODY_BYTES = 128 * 1024;

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(apiError('PAYLOAD_TOO_LARGE', 'Слишком большой запрос.', 413));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

/**
 * Проверка владения счётом песочницы (защита от IDOR).
 * Возвращает ключ пользователя или null (ответ уже отправлен).
 * Даже «общий» счёт из env должен быть застолблён за конкретным ключом:
 * иначе любой клиент, узнав accountId, торгует и пополняет его.
 */
async function requireAccountOwner(req, res, accountId) {
  const key = await getUserKey(req);
  if (!key) {
    send(res, 401, { error: 'NO_IDENTITY', message: 'Не удалось определить клиента.' });
    return null;
  }
  if (!accountId) {
    send(res, 400, { error: 'NO_ACCOUNT', message: 'Не передан accountId.' });
    return null;
  }
  const owned = await accounts.ownsSandboxAccount(key, accountId);
  if (!owned) {
    send(res, 403, { error: 'ACCOUNT_NOT_OWNED', message: 'Этот счёт недоступен.' });
    return null;
  }
  return key;
}

// Ключ «владельца» песочницы: id залогиненного пользователя, иначе стабильный
// анонимный клиент из cookie tstart_cid (чтобы у каждого был свой счёт).
async function getUserKey(req) {
  try {
    const user = await accounts.currentUser(req);
    if (user?.id) return `u:${user.id}`;
  } catch { /* noop */ }
  const cookies = parseCookies(req.headers?.cookie || '');
  const cid = cookies.tstart_cid;
  if (cid) return `c:${cid}`;
  return null; // нет ключа — попросим клиента получить cookie
}

/**
 * Доступ к боевым рыночным данным. `market=real` использует прод-токен,
 * поэтому требует ту же сессию доступа, что и `/api/real/*`. Для песочницы
 * проверка не нужна. Лимитер реального счёта здесь не применяем: каталог
 * делает несколько запросов на котировки и риск, это не операции по счёту.
 */
async function allowRealMarket(req, res, source) {
  if (source !== 'real') return true;
  const auth = await mcp.authorize(req);
  if (!auth.ok) {
    send(res, auth.status, {
      error: auth.code,
      message: auth.code === 'MCP_ACCESS_REQUIRED'
        ? 'Сначала подтверди код доступа в настройках.'
        : 'Реальные рыночные данные недоступны.',
    }, NO_STORE);
    return false;
  }
  if (!realAccount.isUserAllowed(auth.user)) {
    send(res, 403, {
      error: 'REAL_ACCOUNT_NOT_ALLOWED',
      message: 'Этот логин не входит в пилот реального счёта.',
    }, NO_STORE);
    return false;
  }
  return true;
}

/**
 * Рыночный контур запроса: `market=real` — боевой рынок, иначе песочница.
 * Клиент передаёт режим явно; без параметра сервер остаётся в песочнице,
 * чтобы старые вызовы и заявки не начали неожиданно читать боевые данные.
 */
function marketMode(url) {
  const raw = String(url.searchParams.get('market') || url.searchParams.get('source') || '')
    .trim()
    .toLowerCase();
  return raw === 'real' ? 'real' : 'sandbox';
}

async function handler(req, res) {
  const url = new URL(req.url, `http://localhost:${config.PORT}`);
  const path = url.pathname;
  if (req.method === 'OPTIONS') {
    const preflight = CORS_ORIGIN && CORS_ORIGIN !== '*'
      ? {
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600',
      }
      : {};
    return send(res, 204, {}, {
      ...preflight,
      ...(path.startsWith('/api/real/') ? NO_STORE : {}),
    });
  }

  try {
    if (path === '/api/health') {
      return send(res, 200, {
        ok: true,
        ai: !!config.AI_KEY,
        invest: !!config.INVEST_TOKEN,
        accounts: accounts.enabled,
        mcp: mcp.enabled,
        mcpTransport: mcp.transportReady,
        // Реальный read-only контур (новый, не влияет на старые поля).
        real: realAccount.enabled,
        realReadOnly: realAccount.readOnly,
        // Старое поле оставлено для совместимости со старыми клиентами.
        realEnabled: mcp.enabled,
      });
    }

    // Статус торговой сессии MOEX (виден на всех страницах через Layout).
    if (path === '/api/market/status') {
      const source = marketMode(url);
      if (!(await allowRealMarket(req, res, source))) return;
      const status = await invest.getMarketStatus({ source });
      return send(res, 200, { ...status, marketSource: invest.marketSourceFor(source) });
    }

    // Legacy-путь смены режима. «real» больше не включается клиентом: он лишь
    // проверяет код доступа и выдаёт ту же короткоживущую MCP-сессию.
    if (path === '/api/account/mode' && req.method === 'POST') {
      const body = await readBody(req);
      const mode = body?.mode;
      if (mode === 'sandbox') return send(res, 200, { ok: true, mode: 'sandbox' });
      if (mode !== 'real') return send(res, 400, { ok: false, error: 'BAD_MODE' });
      if (await tooMany(res, authLimiter, `mcp:${clientIp(req)}`)) return;
      const r = await mcp.unlock(req, body?.key);
      return send(res, r.status, r.body, r.cookie ? { 'Set-Cookie': r.cookie } : {});
    }

    // ---------- реальный контур MCP: доступ по коду из ENV ----------
    if (path === '/api/mcp/status' && req.method === 'GET') {
      const r = await mcp.status(req);
      return send(res, r.status, r.body);
    }
    if (path === '/api/mcp/access' && req.method === 'POST') {
      if (await tooMany(res, authLimiter, `mcp:${clientIp(req)}`)) return;
      const body = await readBody(req);
      const r = await mcp.unlock(req, body?.code);
      return send(res, r.status, r.body, r.cookie ? { 'Set-Cookie': r.cookie } : {});
    }
    if (path === '/api/mcp/lock' && req.method === 'POST') {
      const r = mcp.lock();
      return send(res, r.status, r.body, r.cookies ? { 'Set-Cookie': r.cookies } : {});
    }

    // ---------- Реальный счёт: только чтение ----------
    // Отдельный префикс, чтобы не менять существующие /api/mcp и /api/invest.
    // Никаких POST/ордеров здесь нет: только счета, портфель и операции.
    if (path === '/api/real/status' && req.method === 'GET') {
      // accessEnabled отдельно от enabled: транспорт может быть настроен,
      // а код доступа (MCP_ACCESS_CODE/JWT_SECRET) — ещё нет.
      return send(res, 200, {
        ...realAccount.status(),
        accessEnabled: mcp.enabled && accounts.enabled,
        accountsEnabled: accounts.enabled,
      }, NO_STORE);
    }
    if (path === '/api/real/accounts' && req.method === 'GET') {
      const user = await requireRealAccess(req, res);
      if (!user) return;
      const accounts = await realAccount.listAccounts();
      return send(res, 200, { accounts, readOnly: true }, NO_STORE);
    }
    if (path === '/api/real/portfolio' && req.method === 'GET') {
      const user = await requireRealAccess(req, res);
      if (!user) return;
      const accountId = url.searchParams.get('accountId');
      const portfolio = await realAccount.getPortfolio(accountId);
      return send(res, 200, portfolio, NO_STORE);
    }
    if (path === '/api/real/operations' && req.method === 'GET') {
      const user = await requireRealAccess(req, res);
      if (!user) return;
      const accountId = url.searchParams.get('accountId');
      const operations = await realAccount.getOperations(accountId, {
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
      });
      return send(res, 200, operations, NO_STORE);
    }
    if (path.startsWith('/api/real/') && req.method !== 'GET') {
      return send(res, 405, {
        error: 'METHOD_NOT_ALLOWED',
        message: 'Реальный счёт доступен только для чтения.',
      }, NO_STORE);
    }
    if (path.startsWith('/api/real/')) {
      return send(res, 404, {
        error: 'NOT_FOUND',
        message: 'Неизвестный метод реального счёта.',
      }, NO_STORE);
    }

    // ---------- Аккаунты ----------
    if (path === '/api/auth/register' && req.method === 'POST') {
      const ip = clientIp(req);
      if (await tooMany(res, authLimiter, `reg:${ip}`)) return;
      const body = await readBody(req);
      const r = await accounts.register({ username: body.username, password: body.password });
      if (r.setSession) {
        const cookie = buildSessionCookie(accounts.issueToken(r.setSession), { secure: IS_SECURE });
        return send(res, r.status, r.body, { 'Set-Cookie': cookie, ...NO_STORE });
      }
      return send(res, r.status, r.body, NO_STORE);
    }

    if (path === '/api/auth/login' && req.method === 'POST') {
      const ip = clientIp(req);
      if (await tooMany(res, authLimiter, `login:${ip}`)) return;
      const body = await readBody(req);
      const r = await accounts.login({ username: body.username, password: body.password });
      if (r.setSession) {
        // Успешный вход обнуляет счётчик неудач этого IP.
        authLimiter.reset(`login:${ip}`);
        const cookie = buildSessionCookie(accounts.issueToken(r.setSession), { secure: IS_SECURE });
        return send(res, r.status, r.body, { 'Set-Cookie': cookie, ...NO_STORE });
      }
      return send(res, r.status, r.body, NO_STORE);
    }

    if (path === '/api/auth/logout' && req.method === 'POST') {
      // Увеличиваем token_version: украденная до выхода cookie больше не проходит.
      await accounts.logout(req);
      const cookie = buildClearCookie({ secure: IS_SECURE });
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie, ...NO_STORE });
    }

    if (path === '/api/me' && req.method === 'GET') {
      const r = await accounts.getMe(req);
      return send(res, r.status, r.body, NO_STORE);
    }

    // ---------- Дружеский вызов (серверный лидерборд) ----------
    if (path === '/api/tournament' && req.method === 'GET') {
      const key = await getUserKey(req);
      if (await tooMany(res, socialLimiter, `social:${key || clientIp(req)}`)) return;
      const r = await tournament.leaderboard(req);
      return send(res, r.status, r.body, NO_STORE);
    }
    if (path === '/api/tournament/users' && req.method === 'GET') {
      const key = await getUserKey(req);
      if (await tooMany(res, userSearchLimiter, `search:${key || clientIp(req)}`)) return;
      const r = await tournament.listUsers(req, url.searchParams.get('q'));
      return send(res, r.status, r.body, NO_STORE);
    }
    if (path === '/api/tournament/friends' && req.method === 'POST') {
      const key = await getUserKey(req);
      if (await tooMany(res, socialLimiter, `social:${key || clientIp(req)}`)) return;
      const body = await readBody(req);
      const r = await tournament.addFriend(req, body?.username);
      return send(res, r.status, r.body, NO_STORE);
    }
    if (path === '/api/tournament/friends' && req.method === 'DELETE') {
      const key = await getUserKey(req);
      if (await tooMany(res, socialLimiter, `social:${key || clientIp(req)}`)) return;
      const body = await readBody(req);
      const r = await tournament.removeFriend(req, body?.username || url.searchParams.get('username'));
      return send(res, r.status, r.body, NO_STORE);
    }

    // Частичное обновление защищаемого состояния (баланс, портфель, достижения…).
    if (path === '/api/state' && req.method === 'PUT') {
      const body = await readBody(req);
      const r = await accounts.updateState(req, body);
      return send(res, r.status, r.body, NO_STORE);
    }

    // Сдача экзамена: ответы проверяет сервер, клиент не может «нарисовать» флаг.
    if (path === '/api/exam/submit' && req.method === 'POST') {
      const body = await readBody(req);
      const r = await accounts.submitExam(req, body?.answers);
      return send(res, r.status, r.body, NO_STORE);
    }

    // ---------- Сделки: единственный путь изменения денег на сервере ----------
    // /api/trade/buy | /api/trade/sell (или /api/trade с side в теле).
    if ((path === '/api/trade' || path === '/api/trade/buy' || path === '/api/trade/sell') && req.method === 'POST') {
      if (await tooMany(res, moneyLimiter, await moneyLimitKey(req))) return;
      const body = await readBody(req);
      const side = path.endsWith('/sell') ? 'sell' : path.endsWith('/buy') ? 'buy' : body?.side;
      const r = await accounts.applyTrade(req, {
        ticker: body?.ticker, qty: body?.qty, side, clientOrderId: body?.clientOrderId,
      });
      return send(res, r.status, r.body, NO_STORE);
    }

    // История сделок для профиля: сервер отдаёт только операции текущего пользователя.
    if (path === '/api/trades' && req.method === 'GET') {
      const r = await accounts.listTrades(req, {
        limit: url.searchParams.get('limit'),
        beforeId: url.searchParams.get('beforeId'),
      });
      return send(res, r.status, r.body, NO_STORE);
    }

    // /api/invest/open — старый путь, который уже вызывает клиент (services/invest.js).
    if ((path === '/api/invest/account' || path === '/api/invest/open') && req.method === 'POST') {
      // Ключ пользователя; если аноним без cookie — выдаём стабильный clientId.
      let userKey = await getUserKey(req);
      let extraHeaders = {};
      if (!userKey) {
        const cid = randomUUID();
        userKey = `c:${cid}`;
        const secure = IS_SECURE ? '; Secure' : '';
        extraHeaders = { 'Set-Cookie': `tstart_cid=${cid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 365}${secure}` };
      }
      // Сначала возвращаем уже сохранённый счёт: cold start не должен создавать
      // новый счёт с повторным грантом. Только если записи нет — OpenSandboxAccount.
      const owned = await accounts.listOwnedAccounts(userKey);
      const savedAccountId = owned[0] || null;
      let accountId = await invest.openSandbox(userKey, savedAccountId);
      // Застолбляем счёт за этим ключом (включая фиксированный demo-счёт):
      // «ничей» счёт позволял любому клиенту торговать и пополнять его.
      let claimed = await accounts.claimSandboxAccount(userKey, accountId);
      if (!claimed) {
        // Общий TINVEST_SANDBOX_ACCOUNT_ID уже занят первым пользователем.
        // Раньше второй получал 403 навсегда — теперь открываем персональный счёт.
        accountId = await invest.openSandbox(userKey, null, { allowFixed: false });
        claimed = await accounts.claimSandboxAccount(userKey, accountId);
      }
      if (!claimed) {
        return send(res, 403, { error: 'ACCOUNT_NOT_OWNED', message: 'Счёт уже привязан к другому пользователю.' }, extraHeaders);
      }
      // Для залогиненного профиля дополнительно запоминаем счёт в его состоянии.
      const me = await accounts.currentUser(req);
      if (me) await accounts.bindSandboxAccount(req, accountId);
      return send(res, 200, { accountId }, extraHeaders);
    }

    if (path === '/api/invest/accounts') {
      // Отдаём только свои счета: полный список брокера — это утечка чужих accountId.
      const key = await getUserKey(req);
      const owned = new Set(await accounts.listOwnedAccounts(key));
      const brokerAccounts = await invest.listSandboxAccounts();
      const list = (Array.isArray(brokerAccounts) ? brokerAccounts : []).filter((a) => {
        const id = typeof a === 'string' ? a : (a?.id || a?.accountId);
        return Boolean(id) && owned.has(id);
      });
      return send(res, 200, { accounts: list });
    }

    if (path === '/api/instruments' || path === '/api/quotes' || path === '/api/invest/quotes') {
      // Упрощенная версия handleQuotes
      const source = marketMode(url);
      if (!(await allowRealMarket(req, res, source))) return;
      const param = url.searchParams.get('tickers');
      let tickers = [];
      if (param) {
        tickers = param.split(',').map(t => t.trim().toUpperCase()).filter(t => /^[A-Z0-9@._-]{1,32}$/.test(t)).slice(0, 24);
      } else {
        const all = await invest.getAllShares({ source });
        tickers = all.slice(0, 24).map(s => s.ticker);
      }
      const quotes = await Promise.all(tickers.map(async (t) => {
        try { return await invest.getQuote(t, { source }); }
        catch { return { ticker: t, name: t, price: null, priceExact: null, change: null, riskLevel: null, riskNote: 'нет данных', marketSource: invest.marketSourceFor(source) }; }
      }));
      return send(res, 200, { quotes, source: invest.marketSourceFor(source) });
    }

    // Риск отдельно от цены: 90 дней свечей на тикер не должны блокировать каталог.
    if (path === '/api/risk' || path === '/api/invest/risk') {
      const source = marketMode(url);
      if (!(await allowRealMarket(req, res, source))) return;
      const param = url.searchParams.get('tickers') || '';
      const tickers = param.split(',').map(t => t.trim().toUpperCase())
        .filter(t => /^[A-Z0-9@._-]{1,32}$/.test(t)).slice(0, 12);
      const risks = await Promise.all(tickers.map(async (ticker) => {
        try {
          return { ticker, ...(await invest.getRisk(ticker, { source })) };
        } catch {
          return { ticker, riskLevel: null, volatility: null, maxDrawdown: null, riskNote: 'оценка недоступна' };
        }
      }));
      return send(res, 200, { risks, source: invest.marketSourceFor(source) });
    }

    if (path === '/api/ai/chat' && req.method === 'POST') {
      if (await tooMany(res, chatLimiter, `chat:${clientIp(req)}`)) return;
      const body = await readBody(req);
      // ownerKey — чтобы подготовленная в чате заявка принадлежала этому клиенту.
      const ownerKey = await getUserKey(req);
      // Заявку из чата можно готовить только после серверного экзамена.
      const allowOrders = accounts.enabled ? await accounts.hasExamPassed(req) : true;
      const result = await ai.handleChat({ ...body, history: sanitizeHistory(body?.history), ownerKey, allowOrders });
      return send(res, 200, result);
    }

    if (path === '/api/invest/payin' && req.method === 'POST') {
      const { accountId, rub } = await readBody(req);
      // Пополнять брокерский счёт можно только свой.
      const key = await requireAccountOwner(req, res, accountId);
      if (!key) return;
      // Денежная ручка: тот же лимитер, что у сделок/пополнений (ключ — владелец счёта).
      if (await tooMany(res, moneyLimiter, `money:${key}`)) return;
      // Сумма и дневной потолок проверяются в журнале sandbox_payins, а не в памяти.
      const r = await accounts.applySandboxPayIn(req, key, { accountId, rub });
      return send(res, r.status, r.body);
    }

    if (path === '/api/deposit/limit') {
      // Источник правды — журнал пополнений в БД. Без аккаунтов (локальная разработка) —
      // прежний лимит в памяти процесса.
      if (!accounts.enabled) {
        const userId = url.searchParams.get('userId') || 'anon';
        return send(res, 200, deposit.getDepositStatus(userId));
      }
      const r = await accounts.depositStatus(req);
      return send(res, r.status, r.body);
    }

    if (path === '/api/deposit' && req.method === 'POST') {
      if (await tooMany(res, moneyLimiter, await moneyLimitKey(req))) return;
      const body = await readBody(req);
      if (accounts.enabled) {
        // Начисление на баланс + проверка дневного лимита — в одной транзакции.
        const r = await accounts.applyDeposit(req, { amount: body?.amount, reason: body?.reason });
        return send(res, r.status, r.body);
      }
      const userId = body?.userId || 'anon';
      // Приветственный бонус за первый урок: одноразовый, сумму задаёт сервер.
      if (body?.reason === 'quest') {
        try {
          return send(res, 200, deposit.claimQuest(userId));
        } catch (e) {
          if (e.message === 'QUEST_ALREADY_CLAIMED') {
            return send(res, 409, {
              ok: false, error: 'QUEST_ALREADY_CLAIMED',
              message: 'Приветственный бонус уже получен.', questClaimed: true,
            });
          }
          if (e.message === 'DEPOSIT_LIMIT_EXCEEDED') {
            return send(res, 429, {
              ok: false, error: 'DEPOSIT_LIMIT_EXCEEDED',
              message: `Дневной лимит пополнений (${config.DEPOSIT_DAILY_LIMIT} ₽) исчерпан.`,
              ...deposit.getDepositStatus(userId),
            });
          }
          throw e;
        }
      }
      const amount = Math.round(Number(body?.amount) || 0);
      if (amount <= 0) return send(res, 400, { ok: false, error: 'BAD_AMOUNT', ...deposit.getDepositStatus(userId) });
      try {
        const status = deposit.registerDeposit(userId, amount);
        return send(res, 200, { ok: true, amount, ...status });
      } catch (e) {
        if (e.message === 'DEPOSIT_LIMIT_EXCEEDED') {
          return send(res, 429, { ok: false, error: 'DEPOSIT_LIMIT_EXCEEDED', message: `Дневной лимит пополнений (${config.DEPOSIT_DAILY_LIMIT} ₽) исчерпан. Доступно сегодня: ${e.remaining} ₽.`, ...deposit.getDepositStatus(userId) });
        }
        throw e;
      }
    }

    if (path === '/api/invest/portfolio' && req.method === 'POST') {
      const { accountId } = await readBody(req);
      const key = await requireAccountOwner(req, res, accountId);
      if (!key) return;
      const p = await invest.getPortfolio(accountId);
      return send(res, 200, p);
    }

    if (path === '/api/invest/order' && req.method === 'POST') {
      if (await tooMany(res, moneyLimiter, await moneyLimitKey(req))) return;
      const body = await readBody(req);
      if (accounts.enabled && !(await accounts.hasExamPassed(req))) {
        return send(res, 403, { executed: false, error: 'EXAM_REQUIRED', message: 'Сначала сдай экзамен по акции в карточке бумаги.' });
      }
      let ticker, lots, direction, qty = null;
      try {
        ticker = sanitizeTicker(body.ticker);
        lots = sanitizeLots(body.lots);
        direction = sanitizeDirection(body.direction);
        // qty — штуки (приходят из игровой экономики). Сервер сам пересчитает их
        // в лоты по справочнику MOEX: клиент не должен решать, сколько бумаг купит брокер.
        if (body.qty != null) qty = sanitizeShares(body.qty);
      } catch (e) {
        return send(res, 400, { executed: false, error: e.message });
      }
      const { accountId, confirm = true } = body;
      const ownerKey = await getUserKey(req);
      try {
        if (!confirm) {
          const order = await orders.prepareOrder({ ticker, lots, shares: qty, direction, ownerKey });
          // ownerKey — внутренний ключ владельца, клиенту он не нужен.
          const { ownerKey: _owner, ...safeOrder } = order;
          return send(res, 200, { executed: false, pending: `${order.id} ${order.ticker} ${order.lots} лот(а) к ${direction === 'SELL' ? 'продаже' : 'покупке'}`, orderId: order.id, ticker: order.ticker, order: safeOrder });
        }
        if (!accountId) return send(res, 400, { executed: false, error: 'NO_ACCOUNT' });
        const key = await requireAccountOwner(req, res, accountId);
        if (!key) return;
        const order = await orders.prepareOrder({ ticker, lots, shares: qty, direction, ownerKey: key });
        const result = await orders.confirmOrder(accountId, order.id, key);
        return send(res, 200, result);
      } catch (e) {
        const { status, body: err } = toHttpError(e, { isDev: IS_DEV });
        return send(res, status, { executed: false, ...err });
      }
    }

    if (path === '/api/invest/confirm' && req.method === 'POST') {
      const { accountId, orderId } = await readBody(req);
      const key = await requireAccountOwner(req, res, accountId);
      if (!key) return;
      // Подтверждение тоже денежная операция: входит в общее окно 30/мин.
      if (await tooMany(res, moneyLimiter, `money:${key}`)) return;
      if (accounts.enabled && !(await accounts.hasExamPassed(req))) {
        return send(res, 403, { executed: false, error: 'EXAM_REQUIRED', message: 'Сначала сдай экзамен по акции в карточке бумаги.' });
      }
      try {
        const result = await orders.confirmOrder(accountId, orderId, key);
        return send(res, 200, result);
      } catch (e) {
        const { status, body: err } = toHttpError(e, { isDev: IS_DEV });
        return send(res, status, { executed: false, ...err });
      }
    }

    if (path === '/api/invest/queue' && req.method === 'POST') {
      const { order, orderId } = await readBody(req);
      const key = await getUserKey(req);
      if (!key) return send(res, 401, { error: 'NO_IDENTITY', message: 'Не удалось определить клиента.' });
      try {
        // Приоритет — серверная заявка по id: объект из тела клиент мог подделать.
        const q = orderId ? await orders.queueFromPending(orderId, key) : await orders.queueOrder(order, key);
        return send(res, 200, { order: q });
      } catch (e) {
        const { status, body: err } = toHttpError(e, { isDev: IS_DEV });
        return send(res, status, err);
      }
    }

    if (path === '/api/invest/cancel' && req.method === 'POST') {
      const { orderId } = await readBody(req);
      const key = await getUserKey(req);
      if (!key) return send(res, 401, { error: 'NO_IDENTITY', message: 'Не удалось определить клиента.' });
      try {
        return send(res, 200, await orders.cancelOrder(orderId, key));
      } catch (e) {
        const { status, body: err } = toHttpError(e, { isDev: IS_DEV });
        return send(res, status, err);
      }
    }

    if (path === '/api/pending') {
      const key = await getUserKey(req);
      if (!key) return send(res, 401, { error: 'NO_IDENTITY', message: 'Не удалось определить клиента.' });
      return send(res, 200, await orders.list(key));
    }

    if (path === '/api/pending/retry' && req.method === 'POST') {
      const key = await getUserKey(req);
      if (!key) return send(res, 401, { error: 'NO_IDENTITY', message: 'Не удалось определить клиента.' });
      const results = await orders.retryQueued(key);
      return send(res, 200, { results, queued: (await orders.list(key)).queued });
    }

    if (path === '/api/mcp' && req.method === 'POST') {
      const auth = await mcp.authorize(req);
      if (!auth.ok) {
        return send(res, auth.status, {
          error: auth.code,
          message: auth.code === 'MCP_ACCESS_REQUIRED'
            ? 'Сначала подтверди код доступа в настройках.'
            : 'Реальный контур MCP недоступен.',
        });
      }
      if (!mcp.transportReady) {
        return send(res, 501, {
          error: 'MCP_TRANSPORT_NOT_CONFIGURED',
          note: 'Код доступа принят, но транспорт MCP ещё не подключён на сервере.',
        });
      }
      // Транспорт намеренно не вызывается до отдельного этапа: нельзя изображать
      // реальную заявку, пока контур не проверен на живом счёте.
      return send(res, 501, {
        error: 'MCP_TRANSPORT_NOT_IMPLEMENTED',
        note: 'MCP_URL задан, но вызовы реального контура ещё не реализованы.',
      });
    }

    // Эндпоинт для свечей
    if (path === '/api/invest/candles') {
      const source = marketMode(url);
      if (!(await allowRealMarket(req, res, source))) return;
      let ticker = null;
      let instrumentId = null;
      try {
        const rawTicker = url.searchParams.get('ticker');
        const rawInstrumentId = url.searchParams.get('instrumentId');
        if (rawTicker) ticker = sanitizeInstrumentTicker(rawTicker);
        if (rawInstrumentId) instrumentId = sanitizeInstrumentId(rawInstrumentId);
      } catch (e) {
        return send(res, 400, { error: e.message, message: 'Некорректный тикер или instrumentId.' });
      }
      if (!ticker && !instrumentId) {
        return send(res, 400, { error: 'BAD_TICKER', message: 'Нужен ticker или instrumentId.' });
      }
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const interval = url.searchParams.get('interval') || 'CANDLE_INTERVAL_DAY';
      try {
        const candles = await invest.getCandles(ticker, from, to, interval, instrumentId, { source });
        return send(res, 200, { candles, source: invest.marketSourceFor(source) });
      } catch (e) {
        // Пустой период — это не 500: брокеру могли не понравиться даты.
        const status = e.message === 'INSTRUMENT_NOT_FOUND' ? 404
          : e.message === 'BAD_CANDLE_PERIOD' ? 400
            : 502;
        return send(res, status, { error: e.message, message: 'Не удалось получить свечи T-Invest.' });
      }
    }

    // Эндпоинт для бренда
    if (path.startsWith('/api/invest/brand/')) {
      const source = marketMode(url);
      if (!(await allowRealMarket(req, res, source))) return;
      const ticker = path.split('/').pop();
      const brand = await invest.getBrand(ticker, { source });
      return send(res, 200, brand || {});
    }

    // Обновленный эндпоинт для списка акций (только торгуемые)
    if (path === '/api/shares') {
      const source = marketMode(url);
      if (!(await allowRealMarket(req, res, source))) return;
      const all = await invest.getTradableShares({ source });
      return send(res, 200, {
        count: all.length,
        source: invest.marketSourceFor(source),
        shares: all.map(s => ({ ticker: s.ticker, name: s.name, lot: s.lot, classCode: s.classCode })),
      });
    }
    if (!path.startsWith('/api/') && serveStatic(path, res)) return;

    // Даже неизвестный /api/real/* не должен кэшироваться: префикс целиком
    // относится к данным брокера.
    return send(res, 404, { error: 'NOT_FOUND', path }, path.startsWith('/api/real/') ? NO_STORE : {});
  } catch (e) {
    const { status, body } = toHttpError(e, { isDev: IS_DEV });
    console.error('[api error]', path, e?.code || e?.message);
    return send(res, status, body, path.startsWith('/api/real/') ? NO_STORE : {});
  }

}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  createServer(handler).listen(config.PORT, () => {
    console.log(`T-Start backend on port ${config.PORT}`);
    console.log(`  AI ready:     ${!!config.AI_KEY}`);
    console.log(`  Invest ready: ${!!config.INVEST_TOKEN}`);
    console.log(`  Market data:  sandbox (${(() => { try { return new URL(config.SANDBOX_URL).host; } catch { return 'invalid URL'; } })()})`
      + ` | real ${invest.realMarketReady ? `(${invest.marketSource}, ${(() => { try { return new URL(config.MARKET_URL).host; } catch { return 'invalid URL'; } })()})` : '(нет токена — fallback в песочницу)'}`);
  });
}

export { handler };