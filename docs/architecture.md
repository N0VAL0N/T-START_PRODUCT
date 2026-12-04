# Архитектура T-Start

Документ описывает фактическую архитектуру текущей ветки `main`: как устроены
клиент, сервер, хранение данных и внешние контуры. Схемы записаны в Mermaid —
GitHub рендерит их прямо в Markdown, а исходник можно править как обычный текст.

Главный принцип: **браузер показывает данные и присылает прогресс, а деньги,
экзамен, заявки и доступ к реальному счёту считаются и проверяются на сервере**.
Секреты T-Invest и DeepSeek живут только в серверном окружении.

## 1. Контекст и контейнеры

```mermaid
flowchart TB
  subgraph Client["Браузер — React SPA"]
    Pages["Страницы и роуты<br/>Dashboard, Market, Portfolio, Profile, Settings, ..."]
    Components["UI-компоненты<br/>Layout, ChatModal, BuyModal, TradeHistory, ..."]
    Hooks["Хуки<br/>useMarket, useQuotes, useChat, useRealAccount, ..."]
    Store[("Zustand + IndexedDB<br/>userData, accountMode, isDark, кэш котировок")]
    ApiClient["API-клиенты<br/>fetch('/api/...', credentials: 'include')"]

    Pages --> Components
    Components --> Hooks
    Hooks --> Store
    Hooks --> ApiClient
    ApiClient --> Store
  end

  subgraph Entry["HTTP-вход"]
    Vite["Vite dev server<br/>:5173 + proxy /api"]
    VercelFn["Vercel Function<br/>api/index.js"]
    Node["server/index.mjs<br/>handler(req, res)"]
    Static["server/static.mjs<br/>dist/ + SPA fallback"]
  end

  ApiClient -->|"dev: /api"| Vite
  Vite --> Node
  ApiClient -.->|"prod: /api"| VercelFn
  VercelFn --> Node
  Node --> Static

  subgraph Server["Node API — server/*.mjs"]
    Router["index.mjs<br/>маршруты, cookie, CORS, лимит тела"]
    Config["config.mjs<br/>ENV и серверные секреты"]
    Auth["auth.mjs<br/>scrypt + JWT в httpOnly-cookie"]
    Accounts["accounts.mjs<br/>профиль, экзамен, экономика, сделки"]
    Orders["orders.mjs<br/>жизненный цикл заявок"]
    OrderStore["orderStore.mjs<br/>memory / Postgres"]
    Invest["invest.mjs<br/>шлюз к T-Invest"]
    AI["ai.mjs<br/>DeepSeek, модерация, рыночный контекст"]
    Real["realAccount.mjs<br/>read-only белый список"]
    MCP["mcp.mjs<br/>код доступа и короткая сессия"]
    Tournament["tournament.mjs<br/>лидерборд друзей"]
    Rate["ratelimit.mjs<br/>memory / Postgres"]
    Db["db.mjs<br/>pg Pool + ленивые миграции"]
  end

  Node --> Router
  Router --> Config
  Router --> Accounts
  Router --> Orders
  Router --> AI
  Router --> Real
  Router --> MCP
  Router --> Tournament
  Router --> Rate

  Accounts --> Auth
  Accounts --> Invest
  Accounts --> Db
  Orders --> OrderStore
  OrderStore --> Db
  Orders --> Invest
  AI --> Invest
  AI --> Orders
  Tournament --> Db
  Tournament --> Invest
  Rate --> Db

  Sandbox[("T-Invest Sandbox API<br/>SandboxService + рыночные данные песочницы")]
  Production[("T-Invest production API<br/>рыночные данные + read-only счёт")]
  DeepSeek[("DeepSeek API")]
  PG[("PostgreSQL / Neon<br/>users, user_state, trades, orders, ...")]

  Invest -->|"SandboxService и sandbox-рынок"| Sandbox
  Invest -->|"market=real, если настроен"| Production
  Real -->|"4 read-only метода"| Production
  AI -->|"chat completions"| DeepSeek
  Db --> PG
```

Что важно в этой схеме:

- **Один HTTP-обработчик.** В dev Vite проксирует `/api` на `server/index.mjs`;
  в production тот же `handler` вызывается либо напрямую из Node-сервера, либо
  через Vercel-функцию `api/index.js`. Логика маршрутов не дублируется.
- **Тонкий роутер.** `server/index.mjs` отвечает за маршрутизацию, cookie, CORS,
  ограничение размера тела и rate-limit, а бизнес-логика лежит в модулях.
- **Два контура T-Invest.** `invest.mjs` по умолчанию работает с песочницей;
  боевой рынок включается только явным `market=real`. `realAccount.mjs` — вообще
  отдельный read-only контур, который не вызывает `SandboxService`.
- **Секреты не уходят в браузер.** `config.mjs` читает `.env`/ENV на сервере;
  в клиентский бандл попадают только публичные URL и данные ответов API.

## 2. Границы доверия и владение состоянием

```mermaid
flowchart LR
  subgraph Browser["Браузер — недоверенная среда"]
    Local[("IndexedDB / Zustand<br/>кэш профиля, тема, режим экрана")]
  end

  subgraph Backend["Сервер — доверенная граница"]
    StateApi["PUT /api/state<br/>splitPatch + sanitize"]
    ExamApi["POST /api/exam/submit<br/>ответы сверяет сервер"]
    TradeApi["POST /api/trade<br/>цена и экономика на сервере"]
    BrokerApi["POST /api/invest/*<br/>лоты, владелец, идемпотентность"]
    MarketApi["GET /api/quotes, /api/candles<br/>токен остаётся на сервере"]
    RealApi["GET /api/real/*<br/>только чтение"]
    AIApi["POST /api/ai/chat<br/>модерация + DeepSeek"]
    State[("user_state JSONB<br/>серверная правда")]
    Journal[("trades, deposits, orders<br/>журналы и идемпотентность")]
  end

  TInvest[("T-Invest")]
  DeepSeek[("DeepSeek")]

  Local -->|"PUT: только CLIENT_STATE_KEYS"| StateApi
  StateApi -->|"403 FORBIDDEN_FIELD<br/>для экономики"| Local
  StateApi --> State
  ExamApi -->|"examPassed = true при 6/6"| State
  TradeApi -->|"актуальная котировка"| MarketApi
  TradeApi -->|"BEGIN + SELECT ... FOR UPDATE"| State
  TradeApi -->|"INSERT + clientOrderId"| Journal
  BrokerApi -->|"quantity в лотах"| TInvest
  MarketApi --> TInvest
  RealApi -->|"read-only whitelist"| TInvest
  AIApi --> DeepSeek
  State -.->|"GET /api/me: снимок"| Local
  Journal -.->|"GET /api/trades: история"| Local
```

### Кто чем владеет

| Данные | Где живут | Кто может менять |
|---|---|---|
| Тема, `accountMode`, `tournamentBestPlace`, кэш котировок | IndexedDB / Zustand | Клиент как UI-состояние; сервер не принимает эти поля в `PUT /api/state` |
| Имя, био, аватар, цель, главы, достижения, настройки, аналитика | `user_state.data` | Клиент через `PUT /api/state`; сервер валидирует |
| Баланс, портфель, средняя цена, `realizedPnl`, `investedTotal`, `depositedTotal` | `user_state.data` | Только сервер: `/api/trade`, `/api/deposit`, `/api/invest/payin` |
| `examPassed` | `user_state.data` | Только сервер после проверки ответов |
| `sandboxAccountId`, `unlockedOutfits` | `user_state.data` | Только сервер |
| `cardMask` | Зарезервированное серверное поле, в текущей версии не сохраняется | Клиенту запрещено; `PUT /api/state` вернёт `403` |
| История сделок и идемпотентность | `trades` | Сервер, в транзакции |
| Заявки брокера | `orders` | Сервер, через `claim`/`update` |
| Реальный брокерский счёт | Вне `user_state` | Только чтение через `/api/real/*` |

Ключевое разделение: **прогресс и косметика — клиентские, экономика и права —
серверные**. Попытка прислать `balance`, `portfolio`, `examPassed` или
`unlockedOutfits` в `PUT /api/state` получает `403 FORBIDDEN_FIELD`, а не
молчаливое игнорирование.

## 3. Поток сделки в песочнице

```mermaid
sequenceDiagram
    autonumber
    actor U as Пользователь
    participant UI as BuyModal / App
    participant API as Node /api/trade
    participant A as accounts.mjs
    participant M as invest.mjs
    participant DB as PostgreSQL

    U->>UI: Купить N штук
    UI->>API: POST /api/trade с ticker, qty, side, clientOrderId
    API->>API: moneyLimiter + readBody
    API->>A: applyTrade(...)
    A->>A: examPassed? Иначе 403 EXAM_REQUIRED
    A->>M: resolveTradeableShare + getQuote
    M-->>A: lot и актуальная рыночная цена
    A->>A: qty кратно lot? Иначе 409 LOT_NOT_MULTIPLE
    A->>A: sellExecutionPrice для продажи
    A->>DB: BEGIN + SELECT user_state FOR UPDATE
    A->>DB: искать clientOrderId в trades

    alt Новый clientOrderId
        A->>A: applyTradeToState(...)
        A->>DB: UPDATE user_state + INSERT trades
        A->>DB: COMMIT
    else Повтор с тем же clientOrderId
        A->>DB: вернуть сохранённый результат
        Note over A: Деньги второй раз не меняются
    end

    A-->>API: economy + trade + replayed
    API-->>UI: 200 OK
    UI->>UI: applyEconomy() в Zustand
```

Почему поток устроен именно так:

- **Цену выбирает сервер.** Клиент не присылает цену или итог: `accounts.mjs`
  берёт котировку через `invest.mjs` и сам считает результат.
- **Штуки и лоты не смешиваются.** Игровая экономика считает бумаги штуками,
  брокер — лотами. Пересчёт `qty → lots` идёт на сервере, а не в форме.
- **Идемпотентность.** `clientOrderId` уникален в паре с `user_id`; повторный
  клик или ретрай после таймаута возвращает сохранённый результат. Другое тело
  с тем же ключом получает `409 CLIENT_ORDER_CONFLICT`.
- **Транзакция.** Проверка баланса/остатка, изменение `user_state` и запись в
  `trades` происходят под `SELECT ... FOR UPDATE`, поэтому два параллельных
  запроса не могут одновременно списать одни и те же деньги.
- **Локальный fallback.** Если сервер работает без БД/JWT (`ACCOUNTS_DISABLED`),
  `App.jsx` считает сделку локально в IndexedDB. Это режим разработки, а не
  продакшн-путь.

## 4. Поток ИИ-ассистента

```mermaid
sequenceDiagram
    autonumber
    actor U as Пользователь
    participant UI as ChatModal / useChat
    participant API as Node /api/ai/chat
    participant AI as ai.mjs
    participant M as invest.mjs
    participant DS as DeepSeek
    participant O as orders.mjs

    U->>UI: Вопрос в чат
    UI->>API: POST /api/ai/chat с history и userContext
    API->>API: chatLimiter + sanitizeHistory
    API->>AI: handleChat(...)
    AI->>AI: серверная модерация запроса
    alt Вопрос о цене или бумаге
        AI->>M: resolveMarketSnapshots(...)
        M-->>AI: цена, изменение, диапазон, время снимка
    end
    AI->>DS: system prompt + контекст + история
    alt DeepSeek доступен
        DS-->>AI: текст ответа
    else DeepSeek недоступен
        AI->>AI: детерминированный ответ по котировкам
    end
    AI->>AI: пост-модерация + splitTradeMarkers()
    AI-->>API: text + metadata
    API-->>UI: ответ и карточки
    UI->>UI: рендер Markdown / StockCard / OrderCard
    U->>UI: Явное подтверждение заявки
    UI->>API: POST /api/invest/order или /confirm
    API->>O: prepareOrder / confirmOrder
    Note over AI,O: Заявка создаётся только после экзамена и явной просьбы
```

ИИ не является источником денег или торговых прав:

- ключ DeepSeek хранится на сервере;
- цены подмешиваются сервером из T-Invest, а не «вспоминаются» моделью;
- служебный маркер заявки без слов «купи/продай/оформи» игнорируется;
- в реальном режиме чат остаётся обучающим и заявок не создаёт.

## 5. Реальный счёт: отдельный read-only контур

```mermaid
sequenceDiagram
    autonumber
    actor U as Пользователь
    participant UI as SettingsPage / RealAccount
    participant API as Node /api
    participant MCP as mcp.mjs
    participant R as realAccount.mjs
    participant T as T-Invest production

    U->>UI: Ввести код доступа
    UI->>API: POST /api/mcp/access с code
    API->>API: authLimiter по IP
    API->>MCP: timingSafeEqual(SHA-256)
    MCP-->>UI: httpOnly-cookie на 15 минут

    UI->>API: GET /api/real/status
    API-->>UI: enabled, readOnly, accessEnabled

    UI->>API: GET /api/real/accounts / portfolio / operations
    API->>MCP: authorize(cookie)
    API->>API: allowlist логинов + realLimiter
    API->>R: listAccounts / getPortfolio / getOperations
    R->>R: проверить READ_METHODS
    R->>T: GetAccounts / GetPortfolio / GetOperations / GetInstrumentBy
    T-->>R: данные брокера
    R-->>API: нормализованные данные + Cache-Control no-store
    API-->>UI: счета, позиции, операции
    Note over R,T: Методов на заявку, пополнение или вывод здесь нет
```

Границы реального контура:

- доступ открывается **кодом из серверного ENV**, а не T-Bank ID;
- cookie живёт 15 минут и ограничена `Path=/api`;
- `realAccount.mjs` содержит белый список из четырёх read-only методов, поэтому
  даже «широкий» токен не даст отправить заявку;
- `MCP_READ_ONLY=0` полностью выключает контур;
- реальные данные не пишутся в `user_state`, не смешиваются с песочницей и не
  участвуют в турнире.

## 6. Жизненный цикл брокерской заявки

```mermaid
stateDiagram-v2
    [*] --> PENDING_CONFIRM: prepareOrder
    PENDING_CONFIRM --> EXECUTING: confirmOrder / claim
    PENDING_CONFIRM --> QUEUED: queueOrder
    PENDING_CONFIRM --> CANCELLED: cancelOrder

    EXECUTING --> EXECUTED: брокер принял заявку
    EXECUTING --> QUEUED: таймаут / 5xx, исход неизвестен
    EXECUTING --> FAILED_TEMP: явный 4xx от брокера

    QUEUED --> EXECUTING: retryQueued / claim
    QUEUED --> FAILED_TEMP: 4xx при повторе
    QUEUED --> CANCELLED: cancelOrder
    FAILED_TEMP --> QUEUED: повторная постановка в очередь

    EXECUTED --> [*]
    CANCELLED --> [*]
```

Ключевые свойства:

- `PENDING_CONFIRM → EXECUTING` делается атомарным `claim`, поэтому два
  инстанса не отправят одну заявку дважды;
- у заявки есть `brokerRequestId`, который уходит в T-Invest как `orderId`;
  повтор после таймаута использует **тот же** ключ;
- неизвестный исход (таймаут/5xx) не считается отказом: заявка остаётся
  `QUEUED`, а не создаётся заново;
- зависшие `EXECUTING` старше 2 минут подбирает `retryQueued`;
- владелец заявки проверяется по `ownerKey`, чужой `orderId` даёт
  `403 ORDER_NOT_OWNED`.

## 7. Модель данных PostgreSQL

```mermaid
erDiagram
    users ||--o| user_state : "1:1, прогресс и экономика"
    users ||--o{ trades : "user_id"
    users ||--o{ deposits : "user_id"
    users ||..o{ sandbox_accounts : "user_key, без FK"
    users ||..o{ orders : "user_key, без FK"
    users ||..o{ sandbox_payins : "user_key, без FK"

    users {
        uuid id PK
        text username UK
        text pass_hash
        integer token_version
        timestamptz created_at
    }

    user_state {
        uuid user_id PK
        jsonb data
        timestamptz updated_at
    }

    trades {
        bigserial id PK
        uuid user_id FK
        text client_order_id
        text ticker
        text name
        text side
        integer qty
        double price
        timestamptz created_at
    }

    deposits {
        bigserial id PK
        uuid user_id FK
        integer amount
        date day
        timestamptz created_at
    }

    sandbox_accounts {
        text account_id PK
        text user_key
        timestamptz created_at
    }

    sandbox_payins {
        bigserial id PK
        text user_key
        text account_id
        integer amount
        date day
        text status
        text request_id
        timestamptz created_at
    }

    orders {
        text id PK
        text user_key
        text ticker
        text instrument_id
        integer lot
        integer lots
        integer quantity
        text direction
        double price
        bigint est_cost
        text status
        text account_id
        text broker_order_id
        text broker_request_id
        timestamptz created_at
        timestamptz queued_at
        timestamptz executing_at
        timestamptz updated_at
    }

    rate_limits {
        text key PK
        timestamptz window_start
        integer count
        timestamptz updated_at
    }
```

Пояснения к таблицам:

| Таблица | Назначение |
|---|---|
| `users` | Аккаунты: `scrypt`-хэш пароля, уникальный логин без учёта регистра, `token_version` для отзыва cookie |
| `user_state` | Единый JSONB-снимок: профиль, главы, `examPassed`, экономика, друзья. Экономику меняет только сервер |
| `trades` | История сделок и идемпотентность по `(user_id, client_order_id)` |
| `deposits` | Журнал пополнений и дневной лимит |
| `sandbox_accounts` | Владелец счёта песочницы: защита от IDOR по `accountId` |
| `sandbox_payins` | Резерв пополнения до вызова брокера, чтобы лимит не «сбрасывался» откатом |
| `orders` | Брокерские заявки и их статусы; переживают cold start Vercel |
| `rate_limits` | Общее окно денежных rate-limit для всех инстансов |

`orders.user_key`, `sandbox_accounts.user_key` и `sandbox_payins.user_key` — это
строковый ключ владельца (`u:<uuid>` для залогиненного или `c:<cid>` для
анонимного клиента). Это логическая связь с `users`, а не FK: анонимный счёт
тоже должен иметь владельца.

## 8. Варианты развёртывания

```mermaid
flowchart LR
  Dev["npm run dev<br/>Vite :5173 + Node :8787"] --> DevNode["server/index.mjs<br/>API"]
  Build["npm run build<br/>dist/"] --> Local["npm start<br/>Node :8787 + dist/"]
  Build --> Vercel["Vercel<br/>static dist/ + api/index.js"]
  Portable["npm run release:portable<br/>start.cmd / start.sh"] --> Local

  DevNode --> Env[(".env / ENV<br/>DATABASE_URL, JWT_SECRET,<br/>TINVEST_TOKEN, MCP_TOKEN,<br/>MCP_ACCESS_CODE, DEEPSEEK_API_KEY")]
  Local --> Env
  Vercel --> Env

  DevNode --> Ext[("T-Invest<br/>DeepSeek")]
  Local --> Ext
  Vercel --> Ext

  DevNode --> Pg[("PostgreSQL / Neon")]
  Local --> Pg
  Vercel --> Pg
```

| Режим | Как работает |
|---|---|
| `npm run dev` | Vite на `5173` проксирует `/api` на Node-сервер `8787`. Удобно для hot reload |
| `npm start` после `npm run build` | Один Node-сервер отдаёт `dist/` и API, SPA-fallback для прямых ссылок |
| Vercel | `dist/` — статика, `api/index.js` — serverless-функция с тем же `handler`. `vercel.json` переписывает `/api/*` на функцию |
| Переносимый архив | `start.cmd` / `start.sh` запускают уже собранную версию без установки зависимостей |

Без `DATABASE_URL` и `JWT_SECRET` приложение остаётся работоспособным в локальном
режиме: аккаунты и серверные заявки отключаются (`503 ACCOUNTS_DISABLED`), а
клиент использует IndexedDB. Это осознанный fallback для разработки и демо, а не
production-режим.

## 9. Осознанные границы текущей версии

- **Реальная торговля отсутствует.** `/api/real/*` умеет только читать счёт.
  Отдельной ручки на заявку, пополнение или вывод нет.
- **MCP-транспорт не реализован.** `/api/mcp` после проверки кода отвечает
  `501 MCP_TRANSPORT_NOT_CONFIGURED` или `501 MCP_TRANSPORT_NOT_IMPLEMENTED`.
- **Реальный счёт не участвует в игре.** Его данные не попадают в `user_state`,
  турнир или виртуальный портфель.
- **Тема и режим экрана — локальные.** Они живут в IndexedDB и не являются
  серверными правами.
- **Нет фонового воркера заявок.** Очередь `QUEUED` продвигается явным
  `POST /api/pending/retry`, а не отдельным процессом.
- **Рыночные данные могут быть из песочницы.** Если боевой токен не настроен,
  `market=real` честно возвращает `marketSource: 'sandbox'` и предупреждение в UI.

## 10. Где смотреть код

| Слой | Пути |
|---|---|
| Точка входа и роуты | `server/index.mjs`, `api/index.js`, `vercel.json` |
| Аккаунты и экономика | `server/auth.mjs`, `server/accounts.mjs`, `server/state.mjs`, `server/db.mjs` |
| Заявки и брокер | `server/orders.mjs`, `server/orderStore.mjs`, `server/invest.mjs` |
| Рынок | `server/invest.mjs`, `server/market.mjs` |
| ИИ-ассистент | `server/ai.mjs`, `src/hooks/useChat.js`, `src/services/ai.js` |
| Реальный счёт | `server/mcp.mjs`, `server/realAccount.mjs`, `src/api/realAccount.js` |
| Турнир | `server/tournament.mjs`, `src/api/tournament.js` |
| Клиентское состояние | `src/store/userStore.js`, `src/App.jsx` |
| Экраны и UI | `src/pages/*`, `src/components/*`, `src/hooks/*` |
| Тесты | `server/tests/*.test.mjs` |

## 11. Тесты и проверка архитектуры

`npm test` запускает `node --test server/tests/*.test.mjs`. Большинство тестов
проверяют чистые модули без БД и сети: `state`, `trade`, `orders`, `exam`,
`market`, `mcp`, `realAccount`, `tournament`. Интеграционные тесты с PostgreSQL
(`api.db`, `orders.db`, `ratelimit.db`) по умолчанию пропускаются и включаются
через `RUN_DB_TESTS=1` при наличии тестовой БД.

Полезные команды:

```bash
npm run lint
npm test
npm run build
npm run test:integrations
```

Архитектурные инварианты, которые стоит проверять при изменениях:

1. Клиент не может записать экономическое поле через `PUT /api/state`.
2. Сделка без `examPassed` получает `403 EXAM_REQUIRED`.
3. `clientOrderId` не исполняет одну и ту же сделку дважды.
4. `qty` в штуках превращается в `lots` только на сервере.
5. Реальный контур не содержит методов записи и не читает `user_state`.
6. Секреты T-Invest и DeepSeek не попадают в клиентский бандл.
