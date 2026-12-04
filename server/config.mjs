import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function loadEnv(root) {
  const env = {};
  if (process.env.VERCEL) return { ...process.env };
  for (const name of ['.env', '.env.local']) {
    try {
      const txt = readFileSync(join(root, name), 'utf8');
      for (const line of txt.split('\n')) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    } catch { /* нет файла */ }
  }
  return { ...process.env, ...env };
}

const DEFAULT_SANDBOX_URL = 'https://sandbox-invest-public-api.tbank.ru/rest';

/**
 * Разделяет доступ к песочнице и к боевому контуру T-Invest.
 *
 * Песочница — это SandboxService (счёт, заявки, пополнение) и рыночные данные
 * режима «Песочница». Боевой контур используется только тогда, когда клиент
 * явно попросил `source='real'` (реальный счёт); сам по себе он не подменяет
 * данные песочницы.
 *
 * Приоритет боевого доступа:
 *   1. TINVEST_MARKET_URL / TINVEST_MARKET_TOKEN — явная настройка;
 *   2. MCP_URL / MCP_TOKEN (алиасы TINVEST_REAL_*) — реальный read-only контур;
 *   3. sandbox URL/токен — только локальная разработка без реального токена.
 *
 * Функция чистая, чтобы выбор источника проверялся тестами без чтения .env.
 */
export function resolveMarketAccess(env = {}) {
  const sandboxUrl = env.TINVEST_SANDBOX_URL || DEFAULT_SANDBOX_URL;
  const sandboxToken = env.TINVEST_TOKEN || null;
  const realUrl = env.MCP_URL || env.TINVEST_REAL_URL || null;
  const realToken = env.MCP_TOKEN || env.TINVEST_REAL_TOKEN || null;
  const explicitUrl = env.TINVEST_MARKET_URL || null;
  const explicitToken = env.TINVEST_MARKET_TOKEN || null;
  const realReady = Boolean(realUrl && realToken);

  let marketUrl;
  let marketToken;
  let marketSource;
  if (explicitUrl || explicitToken) {
    marketUrl = explicitUrl || realUrl || sandboxUrl;
    marketToken = explicitToken || realToken || sandboxToken;
    marketSource = 'custom';
  } else if (realReady) {
    marketUrl = realUrl;
    marketToken = realToken;
    marketSource = 'real';
  } else {
    marketUrl = sandboxUrl;
    marketToken = sandboxToken;
    marketSource = 'sandbox';
  }

  return {
    SANDBOX_URL: sandboxUrl,
    SANDBOX_TOKEN: sandboxToken,
    MARKET_URL: marketUrl,
    MARKET_TOKEN: marketToken,
    MARKET_SOURCE: marketSource,
    // Обратная совместимость: старые места читают INVEST_URL/INVEST_TOKEN.
    INVEST_URL: sandboxUrl,
    INVEST_TOKEN: sandboxToken,
  };
}

export function createConfig(root) {
  const ENV = loadEnv(root);
  const access = resolveMarketAccess(ENV);
  return {
    // Приоритет: переменные процесса (PaaS/хостинг) → .env → 8787.
    // ENV нужен, чтобы PORT/TSTART_PORT из .env тоже работали локально.
    PORT: Number(process.env.PORT || process.env.TSTART_PORT || ENV.PORT || ENV.TSTART_PORT || 8787),
    AI_URL: ENV.DEEPSEEK_API_URL || 'https://api.deepseek.com',
    AI_KEY: ENV.DEEPSEEK_API_KEY,
    MODEL: ENV.DEEPSEEK_MODEL || 'deepseek-chat',
    ...access,
    APP_NAME: ENV.TINVEST_APP_NAME || 'T-Start',
    // Рыночные данные читает тот же read-only контур, что и реальный счёт,
    // поэтому отдельное имя приложения не обязательно.
    MARKET_APP_NAME: ENV.TINVEST_MARKET_APP_NAME
      || ENV.MCP_APP_NAME
      || ENV.TINVEST_APP_NAME
      || 'T-Start',
    CONTRACT: 'tinkoff.public.invest.api.contract.v1',
        INSECURE_TLS: ENV.TSTART_INSECURE_TLS === '1',
    DEPOSIT_DAILY_LIMIT: Number(ENV.SANDBOX_DEPOSIT_DAILY_LIMIT || 5000),
    // Разовый стартовый грант при СОЗДАНИИ счёта песочницы (дальше — только /api/deposit).
    SANDBOX_OPEN_GRANT_RUB: Number(ENV.SANDBOX_OPEN_GRANT_RUB ?? 100000),
    // --- Аккаунты/БД (Vercel Postgres / Neon) ---
    // Приоритет: DATABASE_URL, иначе Neon-набор POSTGRES_* (Vercel сам их подставляет).
    DATABASE_URL: ENV.DATABASE_URL || ENV.POSTGRES_URL || ENV.DATABASE_URL_UNPOOLED || null,
    // Проверка сертификата Postgres включена по умолчанию. Для локальной отладки
    // можно явно выключить (TSTART_DB_INSECURE_TLS=1), а CA провайдера передать
    // в DATABASE_CA_CERT (содержимое PEM, \n можно оставить буквальными).
    DB_INSECURE_TLS: ENV.TSTART_DB_INSECURE_TLS === '1',
    DB_CA_CERT: ENV.DATABASE_CA_CERT ? String(ENV.DATABASE_CA_CERT).replace(/\\n/g, '\n') : null,
        // Секрет для подписи сессионных JWT. Нет секрета — аккаунты выключены (fail-closed).
    JWT_SECRET: ENV.JWT_SECRET || null,
    // Доступ к реальному контуру MCP: код задаётся только в ENV (Vercel),
    // в клиентский бандл не попадает. Пусто — доступ выключен.
    MCP_ACCESS_CODE: ENV.MCP_ACCESS_CODE || null,
    // Реальный контур (только чтение). Токен брокера живёт ТОЛЬКО здесь и
    // уходит исключительно на серверный upstream, никогда — в браузер.
    // MCP_URL — база T-Invest REST (prod), MCP_TOKEN — read-only токен.
    MCP_URL: ENV.MCP_URL || ENV.TINVEST_REAL_URL || null,
    MCP_TOKEN: ENV.MCP_TOKEN || ENV.TINVEST_REAL_TOKEN || null,
    MCP_APP_NAME: ENV.MCP_APP_NAME || ENV.TINVEST_APP_NAME || 'T-Start',
    // Если задан — пилот видит только этот счёт; пусто — все счета токена.
    MCP_ACCOUNT_ID: ENV.MCP_ACCOUNT_ID || ENV.TINVEST_REAL_ACCOUNT_ID || null,
    // Дополнительный allowlist логинов: MCP_ALLOWED_USERS=alice,bob.
    MCP_ALLOWED_USERS: ENV.MCP_ALLOWED_USERS || null,
    // Аварийный выключатель: MCP_READ_ONLY=0/false/off/no отключает контур целиком.
    MCP_READ_ONLY: !['0', 'false', 'off', 'no'].includes(String(ENV.MCP_READ_ONLY ?? '1').trim().toLowerCase()),
    // Для локальной разработки на http можно отключить Secure у cookie доступа.
    MCP_COOKIE_SECURE: ENV.TSTART_MCP_COOKIE_SECURE !== '0',
    // Старое имя оставлено для обратной совместимости health/старых сборок.
    REAL_ACCESS_KEY: ENV.REAL_ACCESS_KEY || null,
    ENV,
  };
}