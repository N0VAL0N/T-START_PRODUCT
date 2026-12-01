// ===== Доступ к реальному контуру MCP =====
// Реальный T-Bank ID использовать нельзя, поэтому доступ подтверждается кодом
// из серверной переменной окружения (Vercel): MCP_ACCESS_CODE. Код никогда не
// попадает в клиентский бандл. После проверки выдаётся короткоживущая
// httpOnly-cookie; сам транспорт MCP подключается отдельным этапом.
import { createHash, timingSafeEqual } from 'node:crypto';
import { signToken, verifyToken, parseCookies } from './auth.mjs';

const COOKIE_NAME = 'tstart_mcp';
const ACCESS_TTL_SEC = 15 * 60;

function sameCode(provided, expected) {
  if (!expected || typeof provided !== 'string') return false;
  // Сравниваем хэши: длина входа не влияет на время сравнения.
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function buildCookie(token, { secure = true, maxAge = ACCESS_TTL_SEC } = {}) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    // Path=/api, а не /api/mcp: тот же доступ нужен новому read-only контуру
    // /api/real/*. Cookie остаётся HttpOnly и SameSite=Strict.
    'HttpOnly', 'SameSite=Strict', 'Path=/api', `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie({ secure = true, path = '/api' } = {}) {
  const parts = [`${COOKIE_NAME}=`, 'HttpOnly', 'SameSite=Strict', `Path=${path}`, 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function createMcpAccess({ config, getCurrentUser, secure = config.MCP_COOKIE_SECURE !== false }) {
  const secret = config.JWT_SECRET;
  const code = config.MCP_ACCESS_CODE;
  // Без кода или секрета подписи доступ выключен fail-closed.
  const enabled = Boolean(code && secret);
  const transportReady = Boolean(config.MCP_URL);

  function tokenFrom(req) {
    return parseCookies(req.headers?.cookie || '')[COOKIE_NAME] || null;
  }

  async function currentUser(req) {
    if (!enabled || typeof getCurrentUser !== 'function') return null;
    try { return await getCurrentUser(req); } catch { return null; }
  }

  async function authorize(req) {
    if (!enabled) return { ok: false, status: 503, code: 'MCP_DISABLED' };
    const user = await currentUser(req);
    if (!user?.id) return { ok: false, status: 401, code: 'AUTH_REQUIRED' };
    const token = tokenFrom(req);
    if (!token) return { ok: false, status: 401, code: 'MCP_ACCESS_REQUIRED' };
    const payload = verifyToken(token, secret);
    if (!payload || payload.scope !== 'mcp' || payload.uid !== user.id) {
      return { ok: false, status: 401, code: 'MCP_ACCESS_REQUIRED' };
    }
    return { ok: true, user, expiresAt: payload.exp || null };
  }

  async function status(req) {
    if (!enabled) {
      return { status: 200, body: { enabled: false, unlocked: false, transportReady } };
    }
    const auth = await authorize(req);
    return {
      status: 200,
      body: {
        enabled: true,
        unlocked: auth.ok === true,
        expiresAt: auth.ok ? auth.expiresAt : null,
        transportReady,
      },
    };
  }

  async function unlock(req, providedCode) {
    if (!enabled) {
      return {
        status: 503,
        body: {
          ok: false,
          error: 'MCP_DISABLED',
          message: 'MCP_ACCESS_CODE или JWT_SECRET не настроены на сервере.',
        },
      };
    }
    const user = await currentUser(req);
    if (!user?.id) {
      return { status: 401, body: { ok: false, error: 'AUTH_REQUIRED', message: 'Сначала войди в профиль.' } };
    }
    if (!sameCode(providedCode, code)) {
      return { status: 403, body: { ok: false, error: 'INVALID_MCP_CODE', message: 'Неверный код доступа.' } };
    }
    const token = signToken({ uid: user.id, scope: 'mcp' }, secret, ACCESS_TTL_SEC);
    return {
      status: 200,
      body: {
        ok: true,
        expiresIn: ACCESS_TTL_SEC,
        transportReady,
        message: transportReady
          ? 'Доступ к MCP подтверждён.'
          : 'Код принят. Транспорт MCP ещё не подключён на сервере.',
      },
      cookie: buildCookie(token, { secure }),
    };
  }

  function lock() {
    return {
      status: 200,
      body: { ok: true, unlocked: false },
      cookie: clearCookie({ secure }),
      // Старые cookie с Path=/api/mcp (до перехода на общий /api) тоже гасим,
      // иначе после «Выйти» они продолжали бы уходить в /api/mcp до истечения.
      cookies: [
        clearCookie({ secure, path: '/api' }),
        clearCookie({ secure, path: '/api/mcp' }),
      ],
    };
  }

  return { enabled, transportReady, authorize, status, unlock, lock };
}
