// ===== Доступ к Vercel Postgres / Neon =====
// Работает через стандартный пул pg. Если DATABASE_URL не задан (например, локально
// без БД) — модуль НЕ падает, а сообщает available=false: аккаунты-фичи отключаются,
// остальное приложение живёт как прежде.
//
// Схема (создаётся один раз при первом обращении):
//   users      (id UUID PK, username TEXT UNIQUE, pass_hash TEXT, created_at)
//   user_state (user_id UUID PK REFERENCES users, data JSONB, updated_at)
//   trades     (id PK, user_id, client_order_id, ticker, name, side, qty, price, created_at)
//   orders     (id PK, user_key, ticker, lots, direction, status, created_at) — заявки брокера
//   rate_limits(key PK, window_start, count) — общее окно денежных ручек
//
// Разделение «защищаемое/локальное»: в user_state лежит только то, что нужно
// защищать (капитал, портфель, достижения, champion/права на костюмы) и публичный
// профиль (имя, описание, сжатый аватар). Тема и анимации остаются в IndexedDB.

import pg from 'pg';

const { Pool } = pg;

let pool = null;
let schemaReady = null;
let available = false;

export function initDb(config) {
  if (pool) return { pool, available };
  const connectionString = config?.DATABASE_URL;
  if (!connectionString) {
    available = false;
    return { pool: null, available };
  }

  const ca = config?.DB_CA_CERT || null;
  const insecure = Boolean(config?.DB_INSECURE_TLS);
  pool = new Pool({
    connectionString,
    // По умолчанию проверяем сертификат сервера. Раньше rejectUnauthorized:false
    // принимал любой сертификат и делал TLS формальным.
    ssl: insecure
      ? { rejectUnauthorized: false }
      : { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
  });

  // Не роняем процесс, если пул сообщит об ошибке простаивающего соединения.
  pool.on('error', (e) => console.warn('[db] pool error:', e.message));

  available = true;
  return { pool, available };
}

export function isDbAvailable() {
  return available;
}

// Ленивая инициализация схемы: один раз на процесс.
export function ensureSchema() {
  if (!available || !pool) return Promise.resolve(false);
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id         UUID PRIMARY KEY,
          username   TEXT UNIQUE NOT NULL,
          pass_hash  TEXT NOT NULL,
          token_version INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      // Логин без учёта регистра: Anna и anna — один и тот же логин.
      // Существующая UNIQUE(username) не ловит разный регистр, поэтому нужен
      // отдельный индекс по lower(username). Если в старой базе уже есть дубли,
      // миграция упадёт и повторится на следующем запросе — это лучше, чем
      // молча выбирать «не ту» строку при входе.
      await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));
      `);
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0');
      await pool.query(`
        CREATE TABLE IF NOT EXISTS user_state (
          user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          data       JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      // Владелец счёта песочницы T-Invest: accountId → ключ пользователя.
      // Без этой таблицы любой клиент мог слать заявки на чужой accountId (IDOR).
      await pool.query(`
        CREATE TABLE IF NOT EXISTS sandbox_accounts (
          account_id TEXT PRIMARY KEY,
          user_key   TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS sandbox_accounts_user_key_idx ON sandbox_accounts (user_key);
      `);
      // Журнал пополнений: дневной лимит считается по БД, а не по памяти процесса
      // (иначе рестарт/второй инстанс «обнуляли» лимит и печатали деньги).
      await pool.query(`
        CREATE TABLE IF NOT EXISTS deposits (
          id         BIGSERIAL PRIMARY KEY,
          user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount     INTEGER NOT NULL,
          day        DATE NOT NULL DEFAULT CURRENT_DATE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS deposits_user_day_idx ON deposits (user_id, day);
      `);
      // Пополнения брокерской песочницы: тот же дневной потолок, что у виртуального
      // /api/deposit. Без журнала публичный payin позволял наращивать баланс пачками.
      await pool.query(`
        CREATE TABLE IF NOT EXISTS sandbox_payins (
          id         BIGSERIAL PRIMARY KEY,
          user_key   TEXT NOT NULL,
          account_id TEXT NOT NULL,
          amount     INTEGER NOT NULL,
          day        DATE NOT NULL,
          status     TEXT NOT NULL DEFAULT 'confirmed',
          request_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      // Резерв фиксируется ДО HTTP-вызова брокера, иначе успешный payin с
      // откатившимся commit снова открывал дневной лимит.
      await pool.query("ALTER TABLE sandbox_payins ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'confirmed'");
      await pool.query('ALTER TABLE sandbox_payins ADD COLUMN IF NOT EXISTS request_id TEXT');
      await pool.query(`
        CREATE INDEX IF NOT EXISTS sandbox_payins_key_day_idx ON sandbox_payins (user_key, day);
      `);
      // Журнал сделок. Две задачи:
      //  1) идемпотентность: повторный запрос с тем же client_order_id НЕ исполняется
      //     второй раз (двойной клик/ретрай после таймаута);
      //  2) история сделок пользователя (в т.ч. для будущих экранов).
      // UNIQUE с NULL в PostgreSQL допускает много строк без ключа (старые клиенты).
      await pool.query(`
        CREATE TABLE IF NOT EXISTS trades (
          id              BIGSERIAL PRIMARY KEY,
          user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          client_order_id TEXT,
          ticker          TEXT NOT NULL,
          name            TEXT,
          side            TEXT NOT NULL,
          qty             INTEGER NOT NULL,
          price           DOUBLE PRECISION NOT NULL,
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (user_id, client_order_id)
        );
      `);
      // Копейки: раньше цена была INTEGER и каждая сделка округлялась до рубля.
      // DOUBLE PRECISION сохраняет дробную цену; существующая колонка расширяется.
      await pool.query('ALTER TABLE trades ALTER COLUMN price TYPE DOUBLE PRECISION USING price::double precision');
      // Для баз, созданных до появления истории: добавляем имя бумаги, чтобы
      // профиль показывал «Сбербанк», а не только SBER.
      await pool.query('ALTER TABLE trades ADD COLUMN IF NOT EXISTS name TEXT');
      await pool.query(`
        CREATE INDEX IF NOT EXISTS trades_user_created_idx ON trades (user_id, created_at DESC);
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS trades_user_id_idx ON trades (user_id, id DESC);
      `);
      // Брокерские заявки. Раньше жили в Map процесса: рестарт/cold start на Vercel
      // терял PENDING_CONFIRM и QUEUED, хотя клиенту сказали «заявка сохранена».
      // status: PENDING_CONFIRM → EXECUTING → EXECUTED/FAILED_TEMP; QUEUED → …
      await pool.query(`
        CREATE TABLE IF NOT EXISTS orders (
          id              TEXT PRIMARY KEY,
          user_key        TEXT,
          ticker          TEXT NOT NULL,
          instrument_id   TEXT,
          lot             INTEGER NOT NULL DEFAULT 1,
          lots            INTEGER NOT NULL DEFAULT 1,
          quantity        INTEGER NOT NULL,
          direction       TEXT NOT NULL,
          price           DOUBLE PRECISION,
          est_cost        BIGINT,
          status          TEXT NOT NULL DEFAULT 'PENDING_CONFIRM',
          account_id      TEXT,
          broker_order_id TEXT,
          broker_request_id TEXT,
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
          queued_at       TIMESTAMPTZ,
          executing_at    TIMESTAMPTZ,
          updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      // Для баз, созданных до идемпотентности/подбора зависших заявок.
      await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS broker_request_id TEXT');
      await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS executing_at TIMESTAMPTZ');
      await pool.query(`
        CREATE INDEX IF NOT EXISTS orders_user_status_idx ON orders (user_key, status, created_at DESC);
      `);
      // Окно денежного rate-limit. Ключ общий для всех денежных ручек, поэтому
      // лимит не обходится сменой эндпоинта; таблица переживает cold start.
      await pool.query(`
        CREATE TABLE IF NOT EXISTS rate_limits (
          key          TEXT PRIMARY KEY,
          window_start TIMESTAMPTZ NOT NULL,
          count        INTEGER NOT NULL,
          updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS rate_limits_window_idx ON rate_limits (window_start);
      `);
      return true;
    } catch (e) {
      console.warn('[db] ensureSchema failed:', e.message);
      // Не кэшируем неудачу навсегда: сеть/Neon могут моргнуть при cold start,
      // а следующий запрос должен попробовать снова. DDL идемпотентен
      // (CREATE TABLE/INDEX IF NOT EXISTS), поэтому повтор безопасен.
      schemaReady = null;
      return false;
    }
  })();
  return schemaReady;
}

export function query(text, params) {
  if (!pool) throw new Error('DB_UNAVAILABLE');
  return pool.query(text, params);
}

// Для тестов: закрыть пул, чтобы node --test не ждал idle-соединения.
export async function closeDb() {
  if (!pool) return;
  const p = pool;
  pool = null;
  available = false;
  schemaReady = null;
  await p.end();
}

/**
 * Выполнить набор запросов в одной транзакции.
 * Нужно для денежных операций (сделка/пополнение): читаем состояние с
 * SELECT ... FOR UPDATE, меняем, пишем — без гонок между параллельными запросами.
 * @template T
 * @param {(client: import('pg').PoolClient) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withTransaction(fn) {
  if (!pool) throw new Error('DB_UNAVAILABLE');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* соединение уже могло умереть */ }
    throw e;
  } finally {
    client.release();
  }
}
