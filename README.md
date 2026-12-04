# T-Start

Приложение для инвестиций для молодого поколения. Обучение (истории), ИИ-ассистент,
каталог акций, песочница T-Invest, геймификация (наряды, дружеский вызов).

## Как читать код (важно!)

Сначала прочитай **этот README** — здесь описано, что делает каждый файл.
Дальше открывай только те файлы, которые нужны для задачи, а не всё подряд.

Ключевые принципы:
- **Страницы (`src/pages/*`)** — тонкий рендер. Бизнес-логика вынесена в **хуки (`src/hooks/*`)**.
- **Сервер (`server/*`)** — разбит по ответственности; точка входа тонкая.
- Ключи API (DeepSeek, T-Invest) **только на сервере**; фронт токенов не видит.

Текущее описание продукта и статус — [`docs/product-status.md`](docs/product-status.md),
план работ — [`docs/plan-next.md`](docs/plan-next.md), полный запуск на разных
устройствах и хостинге — [`docs/launch.md`](docs/launch.md), архитектурные схемы
(клиент, сервер, БД, T-Invest, сделки и реальный контур) —
[`docs/architecture.md`](docs/architecture.md).

## Что нового (3 декабря 2026)

- **Рыночные данные по режиму, а не «всё в прод».** В песочнице котировки, свечи,
  справочники и расписание идут в `TINVEST_SANDBOX_URL`/`TINVEST_TOKEN`; в реальном
  режиме клиент передаёт `market=real`, и те же методы идут в боевой контур
  (`MCP_URL`/`MCP_TOKEN` или `TINVEST_MARKET_*`). `SandboxService` (счёт, заявки,
  пополнение) всегда остаётся только в песочнице. Если реального токена нет,
  реальный режим честно отдаёт `marketSource: 'sandbox'` и предупреждение.
- **Свечи для ETF.** Резолвер знает не только акции: `TCNY`, `TPAY`, `TGLD@` и другие
  фонды находятся через `InstrumentsService/Etfs`. График может принимать `instrumentId`
  (UID из реального портфеля), поэтому свечи открываются даже для бумаг с нестандартным
  тикером. Денежные позиции (рубли) показывают отдельное сообщение, а не «нет данных».
- **Свечи.** `/api/invest/candles` отдаёт `{ candles, interval, source }` с реальными
  диапазонами: день — 1 день по часам, неделя — 7 дней по часам, месяц — 30 дней,
  год — 365 дней по неделям. Смена таймфрейма не пересоздаёт график: меняются только
  данные (`setData` + `fitContent`).
- **Торговля без чёрного экрана.** `/buy/:ticker` и `/sell/:ticker` открываются по кэшу котировок
  из стора (наполняется на Маркете/в карточке), свежая цена догружается в фоне.
- **Прогресс — из БД.** `state` из `/api/me` применяется на клиенте (`applyServerState`): главы и
  `examPassed` восстанавливаются из `user_state`, а не из кэша браузера. Работает и после входа.
- **Экзамен по акции** в карточке бумаги (`StockExam`): сдача без ошибок открывает все блоки и
  кнопки торговли. Ответы проверяет сервер (`POST /api/exam/submit`); прямой `/buy/:ticker`,
  чат и `/api/trade` без сданного экзамена получают `403 EXAM_REQUIRED`.
  Путешествие — это обучение, а экзамен — единая проверка перед доступом.
- **Экономика.** Приветственный бонус за первый урок одноразовый и серверный (`QUEST_REWARD = 1000`,
  `409 QUEST_ALREADY_CLAIMED` на повтор); сделки идемпотентны по `clientOrderId` (таблица `trades`).

## Что нового (30 ноября 2026)

- **Профиль как витрина прогресса.** `Profile.jsx` собран заново: карточка с аватаром и
  редактированием имени/био, уровень и XP, вкладки «Обзор / История / Достижения»,
  доходность (портфель, свободные деньги, себестоимость, зафиксированный результат),
  быстрые действия и цель. Аватар сжимается в браузере (`AvatarEditor`, 256×256 JPEG)
  и хранится как data URL; сервер по-прежнему проверяет тип и размер.
- **Достижения и уровни из реальных данных.** `data/achievements.js` считает 10 достижений
  (главы, сделки, размер и диверсификация портфеля, экзамен, серия, победа в турнире)
  и уровень по XP. `AchievementsPanel` показывает полученные, оставшиеся и прогресс.
- **История сделок с пагинацией.** `GET /api/trades?limit=30&beforeId=…` отдаёт только
  операции текущего пользователя, `summary` (количество/покупки/продажи/оборот) и
  `nextCursor`; в `trades` появилось человеческое `name` (для старых строк — fallback на тикер).
  Один компонент `TradeHistory` работает и вкладкой в профиле, и модалкой по кнопке истории на главной.
- **Комиссия не отдельной строкой.** Покупка идёт по рыночной цене, продажа — по
  `sellExecutionPrice(marketPrice)` с уже включёнными расходами 0,3%. Клиент и сервер
  используют одинаковую формулу (это закреплено тестом на всём диапазоне цен), поэтому
  в `BuyModal`, истории и профиле нет строки «комиссия» — только цена исполнения и итог.
- **Штуки → лоты на сервере.** Игровая экономика считает бумаги штуками, брокер — лотами.
  `/api/invest/order` принимает `qty` в штуках и сам делит на `lot` из справочника MOEX,
  а в `PostSandboxOrder.quantity` уходит число **лотов** (а не штук). Некратное лоту
  количество → `409 LOT_NOT_MULTIPLE` до создания заявки; меньше лота → `409 LOT_TOO_SMALL`.
  `lots` остался для AI-чата и старых клиентов.
- **Заявка переживает таймаут.** У каждой заявки есть `brokerRequestId` — `orderId` для
  идемпотентности T-Invest. Неизвестный исход (таймаут/5xx) не считается отказом: заявка
  остаётся `QUEUED`, повтор отправляет тот же ключ, а зависшие `EXECUTING` старше 2 минут
  подбираются `retryQueued`. Обещания «уйдёт автоматически» из чата убраны.
- **`/api/invest/payin` с потолком.** Сумма и дневной лимит (5 000 ₽, МСК) пишутся в
  `sandbox_payins`. Резерв фиксируется до HTTP-вызова брокера, поэтому успешный payin
  не может «потеряться» при откате транзакции. Денежная ручка под общим `moneyLimiter`.
- **Реальный счёт T-Invest — read-only.** В настройках вводится код доступа
  (`MCP_ACCESS_CODE`, не T-Bank ID), сервер выдаёт httpOnly-cookie на 15 минут. Контур
  `/api/real/*` (экран «Реальный» в `/portfolio`) читает настоящий счёт через T-Invest REST, но не имеет
  ручек на заявки/пополнения/выводы. `/api/mcp` (торговые вызовы) по-прежнему отвечает
  `501 MCP_TRANSPORT_NOT_CONFIGURED`. Ложный серверный `accountMode='real'` невозможен.
- **Доходность от пополнений.** В `user_state` появился `depositedTotal` (стартовый капитал
  + все `/api/deposit`, включая бонус за первый урок). `profitability = realizedPnl / depositedTotal`,
  поэтому после продажи всех позиций (`investedTotal = 0`) метрика не обнуляется.
  У старых профилей поле бэкфиллится в `GET /api/me` по таблице `deposits`.
- **Экзамен = один вход в карточку.** Блоки `AssetDetail` больше не открываются по номерам глав:
  сначала изучаешь темы в путешествии, затем сдаёшь экзамен (`data/exam.js`, 6 вопросов) — и
  открываются все блоки и торговля. Ключ ответов хранится только в `server/exam.mjs` и не
  попадает в клиентский бандл; разбор приходит после неудачной попытки. При ошибках показывается
  свой ответ, правильный ответ, короткое объяснение и ссылка на урок (`/story?chapter=N`).
- **Дашборд.** В мини-списке только 3 бумаги, остальные — за кнопкой «Ещё … в портфеле» (ведёт в
  `/portfolio`). Строка бумаги кликабельна и открывает `/asset/:ticker`; справа показывается
  стоимость всей позиции (цена × количество), а не цена одной акции.
- **История без ложной кнопки.** После ответа на вопрос кнопка «Завершить главу» больше не висит:
  ветка переходит сама, а кнопка остаётся только на обычных шагах диалога.
- **Понятный бонус.** В `DepositModal` вместо абстрактного «За задание» — «Бонус за урок»:
  приветственный разовый бонус 1 000 ₽ за первый пройденный урок.
- **Заявки брокера в БД.** `PENDING_CONFIRM`/`QUEUED` больше не живут в `Map` процесса:
  таблица `orders` в Postgres (`orderStore.mjs`), `retryQueued` читает очередь из БД после
  рестарта/cold start. Перед отправкой брокеру заявка атомарно захватывается (`claim`), поэтому
  два инстанса не исполнят её дважды. Без `DATABASE_URL` остаётся память — для локальной разработки.
- **Rate-limit денежных ручек в БД.** Окно (30 операций/мин) хранится в `rate_limits` и общее
  для `/api/trade`, `/api/deposit`, `/api/invest/payin`, `/api/invest/order`,
  `/api/invest/confirm`; ключ — `money:<владелец>`, поэтому лимит не обходится сменой
  эндпоинта. При недоступности БД денежные ручки отвечают `503 RATE_LIMIT_UNAVAILABLE`
  (fail-closed), а не считают лимит отдельно в памяти каждого инстанса. Логин тоже
  использует БД, когда она доступна.

## Что нового (1 декабря 2026)

- **Реальный счёт T-Invest — отдельный read-only контур.** Новые маршруты
  `/api/real/status|accounts|portfolio|operations` читают настоящий брокерский
  счёт, но не имеют ни одной ручки на запись: заявок, пополнений и выводов
  здесь физически нет. Кроме read-only токена работает белый список методов
  (`server/realAccount.mjs`), так что торговый вызов отклонится даже при
  «широком» токене. Токен брокера живёт только в серверном ENV.
- **Ничего не смешивается.** Реальный контур не читает и не пишет `user_state`
  (игровой портфель), не вызывает `SandboxService` и не пересекается с
  `/api/invest/*`. Экран «Реальный» (сейчас часть `/portfolio`, `/real-account` —
  alias) показывает только данные брокера и честные состояния
  «не настроено / нет доступа / нет счетов».
- **Пилот ограничивается ENV.** `MCP_ACCOUNT_ID` оставляет один счёт,
  `MCP_ALLOWED_USERS` — список логинов, `MCP_READ_ONLY=0` — аварийный
  выключатель. Доступ — тот же код `MCP_ACCESS_CODE`, что и у MCP; cookie
  доступа теперь `Path=/api`, чтобы работать и в `/api/real/*`.
- **Данные без подмен.** `expectedYield` показывается как процент (это
  Quotation, а не рубли), нулевой или отрицательный итог брокера сохраняется,
  а отсутствующие `cash`, `expectedYield` и суммы операций выводятся как `—`,
  без выдуманных нулей. Доля позиции считается от стоимости всего портфеля,
  включая свободные деньги.
- Подробности, переменные Vercel и таблица ошибок — [`docs/real-account.md`](docs/real-account.md).

## Что нового (2 декабря 2026)

- **Единый режим «Песочница / Реальный».** Переключатель в настройках сохраняется
  в Zustand/IndexedDB и меняет основные экраны: Dashboard, Market, Portfolio и
  Tournament. На самих экранах отдельного выбора режима нет: после переключения
  они просто показывают соответствующий контур. Реальный режим — read-only: данные
  брокера, без кнопок покупки, продажи и пополнения. Это выбор экрана, а не право
  на торговлю — серверные ручки `/api/real/*` по-прежнему только читают.
- **Реальные экраны.** `RealDashboard` показывает сводку, позиции и операции;
  `Market` оставляет настоящие котировки, но блокирует сделки и использует
  реальные позиции для фильтра «Мои активы»; `Portfolio` переиспользует
  `RealAccount`; `Tournament` в реальном режиме показывает дневную доходность
  собственного портфеля и объясняет, почему рейтинг друзей остаётся в песочнице.
- **Турнир стал серверным.** `/api/tournament` хранит друзей по логинам
  зарегистрированных пользователей и считает лидерборд по их виртуальным
  портфелям и живым котировкам. `/api/tournament/users` показывает всех
  зарегистрированных пользователей и фильтрует по подстроке логина — на мобилке
  это компактный поиск с кнопкой «Добавить». Без БД остаётся локальный fallback,
  поэтому турнир не ломает dev-режим. Реальные деньги и заявки в турнире не участвуют.
- **Отдельной страницы реального счёта больше нет.** `/real-account` оставлен
  как alias: он включает реальный режим и открывает общий `/portfolio`.
  Переключение — в настройках; в навигации отдельного пункта нет.
- **Проверки.** `npm test` — 125 pass / 3 skip (128 всего), с `RUN_DB_TESTS=1` —
  128/128; `npm run lint` и `npm run build` — чисто. Актуальный статус продукта —
  [`docs/product-status.md`](docs/product-status.md).

---

## server/ — бэкенд (Node, без фреймворка)

| Файл | Что делает |
|------|------------|
| `index.mjs` | Точка входа: создаёт HTTP(S)-сервер, связывает роуты (`/api/health`, `/api/auth/*`, `/api/me`, `/api/state`, `/api/trade*`, `/api/trades`, `/api/deposit*`, `/api/ai/chat`, `/api/quotes`, `/api/shares`, `/api/market/status`, `/api/mcp/*`, `/api/real/*`, `/api/invest/*`), отдаёт статику. **Тонкий** — бизнес-логика в модулях ниже. |
| `config.mjs` | Загрузка `.env` и переменных окружения (ключи, лимиты, порт, флаги). |
| `tls.mjs` | Настройка HTTPS и сертификатов (Минцифры), если заданы. |
| `auth.mjs` | Регистрация/вход/выход и сессия в httpOnly-cookie (HMAC-JWT на `JWT_SECRET`). Без `JWT_SECRET` аккаунты выключены (fail-closed). |
| `accounts.mjs` | **Экономика на сервере**: `GET /api/me`, `PUT /api/state`, сделки (идемпотентные по `clientOrderId`), история `GET /api/trades` с `beforeId`-пагинацией и агрегатами, пополнения, дневной лимит, права на счёт песочницы. Всё денежное — внутри транзакции с `SELECT … FOR UPDATE`. |
| `state.mjs` | Чистая модель состояния (без БД): `normalizeEconomy`, `applyTradeToState`, `sellExecutionPrice` (расходы 0,3% уже в цене продажи), `splitPatch` (что клиенту можно, а что нет), правила нарядов (`deriveOutfits`), константы `QUEST_REWARD`, `MAX_HOLDING_ROWS`. Её же покрывают тесты. |
| `db.mjs` | Пул Postgres (Vercel/Neon), проверка TLS-сертификата (для локальной отладки `TSTART_DB_INSECURE_TLS=1`), ленивые миграции схемы (`users` с `token_version` и UNIQUE по `lower(username)`, `user_state`, `deposits` с днём МСК, `sandbox_accounts`, `sandbox_payins` с `status`/`request_id` (резерв до HTTP), `trades` с `name`/`DOUBLE PRECISION price`/`UNIQUE (user_id, client_order_id)`, `orders` с `broker_request_id`/`executing_at`, `rate_limits`), `withTransaction`, `closeDb` для тестов. Нет `DATABASE_URL` — аккаунты и БД-заявки отключаются, остальное работает. |
| `errors.mjs` | Единый формат ошибок: `apiError` (`code` → HTTP-статус) и `toHttpError` (детали 5xx наружу не уходят). |
| `ratelimit.mjs` | Лимитеры по ключу: `createLimiter` (память — логин, ИИ-чат) и `createDbLimiter` (окно в `rate_limits`, общее для инстансов — денежные ручки). |
| `ai.mjs` | DeepSeek: системный промпт (без ИИР — «купи/продай» запрещены), серверный рыночный контекст для вопросов о ценах (`resolveMarketSnapshots` → цена, динамика за день/5 дней/30 дней, диапазон из T-Invest), `splitTradeMarkers()` — вырезает `[[TRADE:...]]` из текста в массив `metadata` и готовит серверную заявку только после экзамена и явной просьбы. |
| `exam.mjs` | Серверная проверка экзамена: `scoreExam(answers)` сверяет индексы с `src/data/exam.js`; клиент не может прислать `examPassed`. |
| `market.mjs` | Статус MOEX: `InstrumentsService/TradingSchedules` → `deriveScheduleStatus`; при недоступности API — `fallbackMarketStatus` (будни, 10:00–18:50 МСК) с пометкой `source='fallback'`. |
| `mcp.mjs` | Доступ к реальному контуру: код из `MCP_ACCESS_CODE` сравнивается через `timingSafeEqual` по SHA-256, выдаётся httpOnly-cookie (`Path=/api`) на 15 минут. Без кода/секрета — fail-closed. Транспорт T-Invest — в `realAccount.mjs`. |
| `realAccount.mjs` | **Реальный счёт только для чтения**: белый список из 4 методов (`GetAccounts`, `GetPortfolio`, `GetOperations`, `GetInstrumentBy`), нормализация счетов/портфеля/операций, TTL-кэш, безопасные коды ошибок без текста апстрима, `MCP_READ_ONLY=0`, `MCP_ACCOUNT_ID`, allowlist логинов. Токен брокера не покидает сервер. |
| `invest.mjs` | Два контура T-Invest: `marketCall(method, body, source)` — котировки, свечи, справочники акций/ETF и статус MOEX; по умолчанию `source='sandbox'`, а `source='real'` идёт в боевой контур. `investCall` — только `SandboxService` (счёт, заявки, пополнение). Резолвер поддерживает ETF через `InstrumentsService/Etfs` и прямой `instrumentId`; кэши раздельные по контурам. |
| `orders.mjs` | Логика заявок: `PENDING_CONFIRM` → `EXECUTING` → `EXECUTED`/`FAILED_TEMP`, `QUEUED` для ретраев. `sharesToLots()` пересчитывает штуки в лоты по `lot` из справочника MOEX (меньше лота → `409 LOT_TOO_SMALL`). Заявка принадлежит владельцу (`ownerKey`), чужие id → `403 ORDER_NOT_OWNED`. Перед брокером — атомарный `claim`, поэтому повтор/второй инстанс не исполнят заявку дважды. Все методы async, хранилище инжектится. |
| `orderStore.mjs` | Хранилище заявок: `createMemoryOrderStore()` (локально/тесты) и `createDbOrderStore()` (таблица `orders` в Postgres). `list` отдаёт только `PENDING_CONFIRM`/`QUEUED`; `listRecoverable` добавляет зависшие `EXECUTING` и не раскрывает `ownerKey`. |
| `validators.mjs` | Валидация входных данных (тикеры, лоты, направления). |
| `deposit.mjs` | Пополнение песочницы без БД (локальная разработка): дневной лимит в памяти. С аккаунтами лимит считается по таблице `deposits`. |
| `static.mjs` | Раздача фронтенда (SPA fallback на `index.html`). |
| `utils.mjs` | Вспомогательные функции (чтение JSON-тела с лимитом размера, `httpsJson`, ответы). |
| `tests/` | `node --test` тесты (`npm test`): `state`, `trade`, `portfolio`, `orders` (штуки→лоты, keyset/идемпотентность/retry), `achievements` (прогресс, XP и уровни профиля), `exam` (валидность вопросов + серверный `scoreExam`), `day` (граница суток Europe/Moscow), `candles` (разные таймфреймы), `market` (сессия MOEX + fallback), `mcp` (код/сессия/fail-closed), `realAccount` (нормализация, выключатель, заголовки, ограничение счёта/логинов) — без БД и сети; `repo` — гигиена репозитория (BOM в `package.json`/`vercel.json` ломал сборку); `api.db`, `orders.db`, `ratelimit.db` — интеграционные с Postgres (по умолчанию skip, см. «Тесты»). |

### Экономика: что считается только на сервере

Баланс, портфель, сделки, наряды, `realizedPnl`, `investedTotal`, `depositedTotal`
и `sandboxAccountId` живут в `user_state` (JSONB) и меняются только сервером. Клиент их
**отображает** и зеркалит ответ (`applyEconomy`), но присылать свои значения не может.

`profitability` считается не от текущей себестоимости, а от суммы пополнений
(`depositedTotal`; у старых профилей без поля — от `investedTotal`): после полной продажи
позиций прибыль остаётся видимой. `depositedTotal` в `GET /api/me` бэкфиллится
по журналу `deposits` (стартовый капитал + все начисления).

| Эндпоинт | Что делает |
|---|---|
| `POST /api/auth/register` / `login` / `logout` | сессия в httpOnly-cookie; пароль — не в открытом виде (хэш) |
| `GET /api/me` | текущий профиль: `state` + `economy` (портфель всегда нормализован). Клиент применяет снимок (`applyServerState`), поэтому главы/экзамен восстанавливаются из БД, а не из кэша браузера |
| `GET /api/tournament` | серверный лидерборд дружеского вызова: текущий пользователь + добавленные по логину пользователи, дневная доходность их виртуальных портфелей по живым котировкам. Возвращает `{ source, updatedAt, friends, leaderboard }`; без БД/сессии → `503`/`401`, клиент уходит в локальный fallback |
| `GET /api/tournament/users?q=` | список зарегистрированных пользователей для добавления в турнир: без `q` — все (до 50), с `q` — фильтр по подстроке логина без учёта регистра; возвращает `{ source, query, total, users: [{ username, isFriend }] }`, текущий пользователь исключён; без БД/сессии → `503`/`401` |
| `POST /api/tournament/friends` / `DELETE /api/tournament/friends` | добавить/удалить друга по логину (`{ username }`); логин проверяется по `users`, себя добавить нельзя (`400 BAD_FRIEND`), неизвестный логин → `404 USER_NOT_FOUND`. Список хранится в `friendInvites` текущего `user_state`; ответ — новый лидерборд |
| `PUT /api/state` | только «косметика» (имя/био/сжатый аватар, цель, главы, настройки, друзья); `examPassed`, `accountMode`, `cardMask`, `tournamentBestPlace` и экономические поля → `403 FORBIDDEN_FIELD` |
| `POST /api/exam/submit` | `{ answers: number[] }` → сервер сверяет с `src/data/exam.js`; при 6/6 пишет `examPassed: true` в `user_state`. Без серверного флага `/api/trade` и `/api/invest/order` отвечают `403 EXAM_REQUIRED` |
| `POST /api/trade` (алиасы `/api/trade/buy`, `/api/trade/sell`) | `{ ticker, qty, side?, clientOrderId? }` → цена из котировки MOEX, проверка экзамена/баланса/остатка, запись в транзакции, ответ содержит `economy`: `400 BAD_QTY`/`INSUFFICIENT_FUNDS`/`NOT_ENOUGH_SHARES`, `403 EXAM_REQUIRED`, `409 NO_PRICE`/`PORTFOLIO_FULL`/`CLIENT_ORDER_CONFLICT`. Продажа исполняется по `sellExecutionPrice` — расходы 0,3% уже внутри цены, отдельного поля комиссии нет. Повтор с тем же `clientOrderId` и тем же телом не исполняется второй раз (`replayed: true`); другое тело → `409` |
| `GET /api/trades?limit=30&beforeId=…` | история текущего пользователя: `{ trades, summary, nextCursor }`. Сделки отдаются от новых к старым, `name` — человеческое название (fallback на тикер), `total = price × qty`, `summary` — количество/покупки/продажи/оборот, `beforeId` — id последней загруженной строки. Без сессии → `401 AUTH_REQUIRED` |
| `POST /api/deposit` | виртуальные рубли в рамках дневного лимита; лимит считается по таблице `deposits` (день — Europe/Moscow), сумма пополнений увеличивает `depositedTotal` (база доходности). `reason: 'quest'` — приветственный бонус за первый урок: сумма фиксирована сервером (`QUEST_REWARD = 1000`), клейм одноразовый (`409 QUEST_ALREADY_CLAIMED`) |
| `GET /api/deposit/limit` | `{ limit, used, remaining, byDb, questClaimed, questReward }` |
| `POST /api/invest/payin` | пополнение брокерского счёта песочницы: только свой `accountId`, максимум `DEPOSIT_DAILY_LIMIT` в день (МСК), журнал `sandbox_payins`, под денежным лимитером |
| `POST /api/invest/order` | брокерская заявка: `{ accountId, ticker, qty? \| lots?, direction?, confirm? }`. `qty` — **штуки** (как в игре), сервер требует кратность `lot` MOEX (`409 LOT_NOT_MULTIPLE`) и кладёт в брокера число **лотов**; меньше лота → `409 LOT_TOO_SMALL`. `lots` — для AI-чата и старых клиентов. `confirm: false` только готовит заявку (`PENDING_CONFIRM`) и сохраняет её в `orders` |
| `POST /api/invest/confirm` / `queue` / `cancel` | подтверждение/очередь/отмена заявки только своего владельца; `queue`/`cancel` без идентичности → `401 NO_IDENTITY`, чужая заявка → `403 ORDER_NOT_OWNED`. `confirm` атомарно захватывает `PENDING_CONFIRM` → `EXECUTING`, отправляет `PostSandboxOrder` с `quantity = lots` и стабильным `orderId`; таймаут оставляет `QUEUED`, а не создаёт вторую заявку |
| Rate-limit денежных ручек | `/api/trade`, `/api/deposit`, `/api/invest/payin`, `/api/invest/order`, `/api/invest/confirm` делят одно окно `money:<владелец>` (30/мин) в таблице `rate_limits`; ответ `429 RATE_LIMITED` с `Retry-After`, при недоступной БД — `503 RATE_LIMIT_UNAVAILABLE` |
| `GET /api/risk?tickers=…` | оценка риска отдельно от цены (90 дней свечей, серверный кэш 6 ч) — каталог не ждёт её вместе с котировкой. `market=real` выбирает боевой контур, иначе песочницу |
| `GET /api/pending` / `POST /api/pending/retry` | активные `PENDING_CONFIRM`/`QUEUED` из БД (только свои, без `ownerKey`) и повтор очереди; `retryQueued` берёт `QUEUED` и зависшие `EXECUTING` старше 2 минут, повторяя тот же `brokerRequestId` |

Модель портфеля: **одна строка на тикер** `{ ticker, name, price = средняя цена покупки, qty }`.
Старые записи без `qty` считаются одной штукой — и на сервере (`state.mjs`), и на клиенте
(`src/utils/portfolio.js`).

---

## src/ — фронтенд (React + Vite)

### Точки входа
| Файл | Что делает |
|------|------------|
| `main.jsx` | Монтирует `<App/>`, подключает стили. |
| `App.jsx` | Корень: роутинг, ленивая загрузка страниц, тема, `ErrorBoundary`. Здесь же `TradePage`/`TradeLoading` (маршруты `/buy/:ticker`, `/sell/:ticker`) и карточка бумаги `/asset/:ticker`, применение снимка `/api/me` (`applyServerState`), авто-синк `PUT /api/state` и идемпотентные сделки (`clientOrderId`). |
| `index.css` | Tailwind + премиум-утилиты: `.story-stage`, `.story-panel`, `.skeleton`, **`.page-container`** (+ модификаторы `--narrow/--default/--wide`). |

### pages/ — экраны (тонкий рендер)
| Файл | Что делает |
|------|------------|
| `Dashboard.jsx` | Главная: в песочнице — баланс, стоимость портфеля, цель, мини-список из 3 бумаг (клик → `/asset/:ticker`, справа стоимость позиции; остальные — через «Ещё» → `/portfolio`), кнопка «Пополнить» (`DepositModal`), вход в чат и историю. В реальном режиме рендерит `RealDashboard` (read-only). |
| `RealDashboard.jsx` | Главная реального счёта: сводка брокера, свободные деньги, позиции, последние операции и обновление. Без пополнений, целей и сделок; переключение режима — только в настройках. |
| `Market.jsx` | Каталог акций: поиск, фильтры, ленивая подгрузка. Логика — в `hooks/useMarket.js`. Риск — `components/ui/RiskPill`. Статус сессии — `GET /api/market/status`, не «Онлайн». Каждая карточка — ссылка на `/asset/:ticker` (в том числе в новой вкладке). В реальном режиме показывает настоящие котировки, берёт «Мои активы» из реального портфеля и блокирует сделки. |
| `AssetDetail.jsx` | Карточка бумаги: котировка, «О компании», свечной график (`CandleChart` объявлен в этом же файле и создаётся один раз), блоки с замками и `StockExam`. Таймфреймы: день/неделя — часовые свечи, месяц — дневные, год — недельные. В песочнице блоки и торговля открываются после экзамена (`examPassed`); в реальном режиме карточка читается без экзамена, но кнопок покупки/продажи нет. |
| `Portfolio.jsx` | Портфель: в песочнице — агрегированные позиции (`aggregateHoldings`), живые цены (`useQuotes`), стоимость и изменение; в реальном режиме рендерит `RealAccount`. |
| `RealAccount.jsx` | Реальный счёт T-Invest (read-only): статус контура, выбор счёта, сводка, позиции и операции. Общий экран для режима «Реальный» в `/portfolio`; не читает `userData` и не вызывает торговые ручки; без ENV показывает честное «не подключён». |
| `Story.jsx` | «Хроники»: главы, квизы, озвучка и авточтение. Озвучка — `hooks/useSpeech.js`. Защита от петли автоплеера через `spokenStepRef`. Deep-link `/story?chapter=N` открывает урок из разбора ошибок экзамена; после ответа на квиз лишней кнопки «Завершить главу» нет. |
| `Profile.jsx` | Профиль: карточка с редактированием имени/био и аватаром (`AvatarEditor`), уровень/XP, вкладки «Обзор / История / Достижения». В обзоре — доходность (`aggregateHoldings` + `useQuotes`, реализованный и нереализованный результат), быстрые действия, цель и компактные достижения; история — встроенный `TradeHistoryPage`. |
| `SettingsPage.jsx` | Настройки: режим «Песочница / Реальный», доступ к MCP по коду из ENV, аналитика, выход. Реальный режим включается только после проверки контура и кода; код не попадает в бандл; реальные заявки не отправляются ни при каких условиях — контур только читает. |
| `Tournament.jsx` | Точка входа «Дружеского вызова»: в песочнице — `SandboxTournament`, в реальном режиме — `RealTournament`. |
| `SandboxTournament.jsx` | Серверный лидерборд по логинам зарегистрированных пользователей и виртуальным портфелям (`/api/tournament`), добавление/удаление друзей, локальный fallback без БД. |
| `RealTournament.jsx` | Read-only экран для реального режима: дневная доходность собственного портфеля и объяснение, почему рейтинг друзей остаётся в песочнице. |
| `Wardrobe.jsx` | Гардероб нарядов маскота: превью, разблокировка, надевание. |
| `Onboarding.jsx` | Первый запуск: 7 экранов (знакомство, обучение, путешествие, анализ, соревнование, цель, старт). Цель можно пропустить. |
| `Auth.jsx` | Вход/регистрация (httpOnly-cookie). После успеха вызывает `onAuthed` → `App` заново тянет `/api/me`, чтобы прогресс пришёл из БД. |

### hooks/ — бизнес-логика (вынесена из компонентов)
| Файл | Что делает |
|------|------------|
| `useChat.js` | Вся логика ИИ-чата: отправка (`sendMessage` → `askAssistant`), `runFallback`, обработка `metadata`-заявок (`confirmOrder`), ручная покупка из карточки (`confirmTrade`), `selectStock`. Возвращает `messages, isThinking, sendMessage, …`. |
| `useMarket.js` | Загрузка рынка: справочник акций, чанковая загрузка цен, `IntersectionObserver`, стейты `pricesMap/allTickers/visibleCount`, фильтрация+поиск. Возвращает `displayStocks, …`. |
| `useSpeech.js` | Web Speech API: `{ speak, stop, isSpeaking, supported }`. Токен гасит устаревшие `onend` (защита от «озвучил→перерисовал→озвучил»). |
| `useQuotes.js` | Живые котировки с кэшем в сторе: `{ quotes, byTicker, loading, error, refresh }`. Пустой список тикеров → запросов нет. |
| `useRealAccount.js` | Общая загрузка реального счёта (read-only): статус, счета, портфель, операции, выбор счёта, `reload`, плоский `stocks` для фильтров. Не ходит в API, если режим песочницы. |
| `useAccountMode.js` | Глобальный режим `sandbox / real` из Zustand: `{ mode, isReal, setMode }`. |

### components/ — переиспользуемые UI
| Файл | Что делает |
|------|------------|
| `Layout.jsx` | Каркас: сайдбар (ПК) + нижняя навигация (моб., `z-50`). Контент в `.page-container` не перекрывается панелью. Отдельного пункта «Реальный счёт» нет: режим выбирается в настройках, а `/real-account` — alias на `/portfolio`. |
| `real/RealAccountBadge.jsx`, `real/RealAccountNotice.jsx`, `real/RealAccountGate.jsx`, `real/RealAccountSummary.jsx`, `real/RealPositionsList.jsx`, `real/RealOperationsList.jsx`, `real/format.js` | UI реального контура: плашка `Real · read-only`, единые состояния «не настроено / нет доступа / ошибка / нет счетов», сводка, позиции и операции, форматирование валюты. Без кнопок торговли. |
| `ChatModal.jsx` | Модалка чата — **только рендер** (логика в `useChat`). Пузыри, Markdown, карточки бумаг, заявки `OrderCard`. |
| `Markdown.jsx` | Безопасный мини-Markdown (**жирный**, *курсив*, `код`, списки). Без `dangerouslySetInnerHTML`. |
| `DepositModal.jsx` | Пополнение песочницы: табы «Бонус за урок»/«Своя сумма», дневной лимит и статус бонуса — с сервера (`GET /api/deposit/limit`). Приветственный бонус 1 000 ₽ за первый урок одноразовый: кнопка блокируется после получения, повторный запрос защищён `actionRef`. |
| `BuyModal.jsx` | Экран сделки (ПК/мобайл): выбор количества, цена из кэша/котировки, кнопка «Купить/Продать», текст ошибок сервера. Для продажи цена и итог уже включают расходы (`sellExecutionPrice`) — отдельной строки «комиссия» нет. |
| `profile/TradeHistory.jsx` | История сделок из `GET /api/trades`: группировка по дням, сводка, «Показать ещё» по `beforeId`, понятные сообщения для локального режима/без сессии. `TradeHistory` — модалка (кнопка истории на главной), `TradeHistoryPage` — встроенная вкладка профиля. |
| `profile/AchievementsPanel.jsx` | Достижения с прогрессом и замками; `compact` — 4 ближайшие карточки для обзора профиля. |
| `profile/AvatarEditor.jsx` | Кроп/зум/перетаскивание файла на canvas → сжатый data URL 256×256 JPEG (q = 0.82). |
| `StockExam.jsx` | Мини-экзамен по акции (6 вопросов, `data/exam.js`): сдача без ошибок → `unlockExam` (все блоки и кнопки открыты). При ошибках — разбор с правильными ответами и ссылками на главы. Закрытие сбрасывает попытку. |
| `GoalModal.jsx`, `AccountModeModal.jsx` | Модалка цели накопления (Dashboard). `AccountModeModal`/`CardForm` оставлены как неиспользуемый код до подключения MCP; ложный «real» больше не включается. |
| `chat/MessageBubble.jsx`, `chat/ThinkingBubble.jsx`, `chat/StockCard.jsx`, `chat/OrderCard.jsx` | Элементы чата: сообщения, «печатает…», карточка бумаги, карточка заявки. |
| `CardForm.jsx` | Форма банковской карты (номер/срок/CVV/имя) + валидация (Луна). `onSubmit(mask, raw)`. |
| `ErrorBoundary.jsx` | Ловит ошибки рендера. Кнопки «Обновить» и «Вернуться на главную». |
| `Mascot.jsx` | Только картинка маскота по наряду (`outfitId, size`). Бейдж рисуется отдельно, где нужен (см. `Wardrobe`). |
| `SettingsModal.jsx`, `Toggle.jsx` | Базовая модалка и переключатель. |
| `ui/RiskPill.jsx` | Единый индикатор риска (`variant="dot"` \| `"solid"`). Используется в `Market` и `ChatModal`. |

### data/, store/, services/, utils/
| Файл | Что делает |
|------|------------|
| `data/chapters.js` | Главы истории (объединяет `story.json`). |
| `data/story.json` | Текст глав/вопросов истории. |
| `data/chatCards.js` | `SUGGEST_TICKERS`, `CHOICE_PHRASES`, `toStockCard()` — маппинг котировки в карточку чата. |
| `data/outfits.js` | Наряды маскота и правила разблокировки (`resolveOutfit`, `computeUnlocked`, `unlockLabel`). |
| `data/exam.js` | `STOCK_EXAM` (6 вопросов с `lesson` и `explanation`) и `EXAM_PASS_SCORE` для экзамена в карточке бумаги. Инварианты проверяет `server/tests/exam.test.mjs`. |
| `data/achievements.js` | `createAchievementStats`, `ACHIEVEMENTS` (10 штук с прогрессом), `evaluateAchievements`, `LEVELS`/`getLevelInfo` — достижения и уровень из реального прогресса. |
| `data/marketFilters.js` | Пресеты фильтров рынка (цены/изменение) — используются `useMarket`. |
| `store/userStore.js` | Zustand + IndexedDB (persist): `userData`, глобальный `accountMode` (`sandbox / real`), тема, кэш котировок (`quotes`, `setQuotes`). Действия: `applyEconomy` (зеркалит ответ сервера), `applyServerState` (снимок `/api/me`: экономика + главы + `examPassed`), `updateProfile` (имя ≤ 40, био ≤ 240, аватар), `unlockExam`, `executeTrade` (локальный фолбэк без аккаунтов), `setBalance`, `completeChapter`, `syncOutfits`, `resetAccount` и др. Аналитика ограничена 50 событиями. |
| `services/ai.js` | Клиент чата: `askAssistant(history, ctx)` → `{ text, metadata }`, `isAiConfigured()`. |
| `api/auth.js` | Клиент аккаунтов и экономики: `register`, `login`, `logout`, `getMe`, `putState`, `trade`/`buyShares`/`sellShares` (с `clientOrderId`), `getTrades` (пагинация `beforeId`), `deposit` (в т.ч. `reason: 'quest'`), `getDepositStatus`, `requestAccountMode`. Все запросы с `credentials: 'include'`. |
| `api/invest/quotes.js` / `candles.js` / `brand.js` | Тонкие клиенты `/api/quotes`, `/api/invest/candles` (→ `{ candles, interval, source }`, с необязательным `instrumentId`) и бренда бумаги. Все три принимают `market` (`sandbox` по умолчанию, `real` — боевой контур). Кэш котировок живёт в сторе и разделён по режиму, а не в модуле. |
| `api/realAccount.js` | Клиент `/api/real/*`: `getRealStatus`, `getRealAccounts`, `getRealPortfolio`, `getRealOperations`. Только GET, токен брокера сюда не попадает. |
| `api/tournament.js` | Клиент серверного турнира: `getTournament`, `addTournamentFriend`, `removeTournamentFriend`. Логин друга проверяется на сервере. |
| `services/invest.js` | Клиент песочницы T-Invest через бэкенд: `openSandboxAccount`, `prepareBrokerOrder` (только готовит заявку), `confirmPreparedOrder` (подтверждает уже созданную), `tradeByTicker` (для обратной совместимости; `qty` — штуки, `lots` — лоты), `fetchQuotes`, `fetchRisk`, `fetchShares`, `fetchDepositLimit`, `requestDeposit`. Ошибки несут `code`/`message` с сервера (например, `LOT_TOO_SMALL`/`LOT_NOT_MULTIPLE`). |
| `utils/portfolio.js` | Единственное место, где считается «сколько у меня бумаг»: `holdingQty`, `aggregateHoldings` (сливает дубли, средняя цена), `portfolioInvested`. Старые строки без `qty` = 1 шт. |
| `utils/trade.js` | `sellExecutionPrice` — та же формула, что на сервере: цена продажи с уже включёнными расходами 0,3%; совпадение проверяет `trade.test.mjs`. |
| `utils/format.js` | Форматтеры: `fmtPrice`, `fmtChange(1)`, `formatCardNumber`, `formatExpiry`, `luhnValid`. |
| `utils/readiness.js` | `computeReadiness` — готовность к реальному профилю (по достижениям/главам). |

---

## Запуск

Полная инструкция — [`docs/launch.md`](docs/launch.md): Windows, macOS, Linux,
доступ с телефона/планшета по локальной сети, переносимый zip, хостинг и первый
запуск интерфейса.

Коротко для разработки (одна команда поднимает API и Vite):

```bash
npm ci
npm run dev             # API :8787 + UI :5173, открыть http://localhost:5173
```

Проверка production-сборки на одном порту:

```bash
npm run build
npm start               # http://localhost:8787 — API и dist/ на одном origin
```

`npm run dev` уже запускает `server/index.mjs`; не запускайте второй экземпляр
отдельно, иначе порт 8787 будет занят. Для production отдельный Vite не нужен:
`server/index.mjs` сам отдаёт `dist/` и API, включая SPA-fallback для `/market`,
`/portfolio` и других клиентских маршрутов.

Перед запуском при необходимости создайте `.env` в корне проекта и заполните
значения (файл уже в `.gitignore`). Без `.env` интерфейс и локальный профиль
работают, но аккаунты, турнир, реальный счёт, ИИ и рыночные данные могут быть
недоступны.

Переменные окружения (сервер): `DEEPSEEK_API_KEY`, `TINVEST_TOKEN`,
`SANDBOX_DEPOSIT_DAILY_LIMIT`, `PORT` и др. — см. `server/config.mjs`.

Аккаунты и серверная экономика включаются двумя переменными:

| Переменная | Зачем |
|---|---|
| `DATABASE_URL` | Postgres (Vercel Postgres/Neon; подойдут и `POSTGRES_URL`/`DATABASE_URL_UNPOOLED`). Схема создаётся лениво при первом запросе. Без неё работает только локальный режим без аккаунтов. |
| `JWT_SECRET` | Подпись сессионной cookie. Без него `/api/auth/*`, `/api/me`, `/api/state`, `/api/trade` отвечают `503 ACCOUNTS_DISABLED` (fail-closed). |
| `MCP_ACCESS_CODE` | Код доступа к реальному контуру (вводится в настройках). Пусто — доступ выключен. Это не T-Bank ID. |
| `MCP_URL`, `MCP_TOKEN` | База T-Invest REST и **read-only** токен реального счёта. Нужны для `/api/real/*`, а также по умолчанию используются для котировок и свечей. Алиасы: `TINVEST_REAL_URL`, `TINVEST_REAL_TOKEN`. |
| `TINVEST_MARKET_URL`, `TINVEST_MARKET_TOKEN` | Необязательный отдельный доступ к рыночным данным. Если заданы, имеют приоритет над `MCP_*`. Без них котировки/свечи идут через `MCP_*`; без реального токена — через песочницу (с предупреждением в UI). |
| `TINVEST_SANDBOX_URL`, `TINVEST_TOKEN` | Только `SandboxService`: виртуальные счета, заявки и пополнения. Рыночные данные сюда больше не ходят. |
| `MCP_READ_ONLY` | `1` (по умолчанию) — контур включён; `0` (а также `false`/`off`/`no`) — аварийный выключатель. |
| `MCP_ACCOUNT_ID` | Если задан — пилот видит только этот реальный счёт. |
| `MCP_ALLOWED_USERS` | Allowlist логинов через запятую (`alice,bob`). Пусто — любой пользователь с кодом. |
| `MCP_APP_NAME` | `x-app-name` для T-Invest. По умолчанию `T-Start`. |
| `TSTART_MCP_COOKIE_SECURE` | `0` — отключить `Secure` у cookie доступа для локальной разработки по http. На Vercel не задавать. |

## Демо для жюри

Показ идёт с hosted-стенда: жюри получает ссылку, репозиторий и `.env` с
доступами отдельно. `.env` не коммитится и не попадает в клиентский бандл —
в нём лежат серверные ключи и `DATABASE_URL`.

Если стенд нужно поднять локально из репозитория:

```powershell
New-Item .env                 # заполнить реальными значениями
npm ci
npm run build
npm start                     # http://localhost:8787 — API и dist/ на одном порту
```

`server/index.mjs` сам раздаёт собранный фронт, поэтому отдельный `vite` для
показа не нужен. Без `DATABASE_URL` и `JWT_SECRET` аккаунты, турнир и реальный
контур остаются выключенными (fail-closed), а песочница работает в локальном
fallback-режиме.

### Резервная переносимая сборка

Если внешний стенд или Vercel недоступен, можно собрать zip, который запускается
на любой машине с Node.js 20+ без установки зависимостей и без VPN:

```bash
# безопасный архив без секретов
npm run release:portable

# один архив с текущим .env — для загрузки на площадку одним файлом
npm run release:portable:env
```

Скрипт `scripts/make-portable-release.mjs` собирает свежий `dist/`, кладёт в
архив `server/`, публичные `certs/`, production-`node_modules/`, скрипты
`start.cmd` / `start.sh` и `START-HERE.md`. Файлы лежат в корне zip, без
вложенной папки: после распаковки `package.json` сразу оказывается на месте.

Архив появляется в `release/t-start-product-<дата>-portable.zip` (с `.env` —
`...-portable-with-env.zip`). Внешний `.sha256` не создаётся: для загрузки
достаточно одного файла, а информация о сборке лежит внутри в `BUILD-INFO.txt`.
Вариант с `.env` содержит секреты — его нельзя коммитить или передавать
третьим лицам. Без `.env` приложение поднимается в fallback-режиме.

Если Vercel недоступен без VPN, тот же Node-сервер можно задеплоить на VPS:
он также отдаст API и `dist/`.

## Тесты
```bash
npm test        # node --test: 125 pass / 3 skip (128 всего)
npm run lint    # eslint, 0 ошибок
npm run build   # прод-сборка фронта
```

Интеграционный тест (`server/tests/api.db.test.mjs`) поднимает настоящий `server/index.mjs`
на свободном порту, создаёт временного пользователя и проверяет пополнение (и рост
`depositedTotal`) → дневной лимит → бонус за первый урок (одноразово, сумма от сервера) →
запрет `examPassed` через `PUT /api/state` (403) → сдачу экзамена через `/api/exam/submit` →
идемпотентность сделки (`replayed: true`, без второго списания) → полную продажу позиции
(доходность считается от пополнений и не обнуляется) → историю `GET /api/trades` (лимит,
порядок, fallback имени на тикер, `summary`, `nextCursor` и страница по `beforeId`) →
строку `orders`, вставленную «другим инстансом» (видна в `/api/pending`, чужая не видна и не
отменяется), а в конце удаляет пользователя.
`orders.db.test.mjs` отдельно проверяет полный цикл `prepareOrder` → новый инстанс → `confirm`
(заявка в БД, брокер вызывается ровно один раз), `ratelimit.db.test.mjs` — общее окно
`rate_limits`, отказ на лишней попытке и `reset`.
По умолчанию все три **пропускаются**; чтобы включить:

```bash
RUN_DB_TESTS=1 npm test                     # bash
$env:RUN_DB_TESTS='1'; npm test             # PowerShell
```

Нужны `DATABASE_URL` и `JWT_SECRET` (из `.env` или окружения). С `RUN_DB_TESTS=1`
запускаются все **93** теста; три интеграционных требуют живую БД и не входят в обычный прогон.

`server/tests/*.test.mjs` проверяют то, где ошибка стоит денег: баланс, средняя цена
покупки, `investedTotal`/`realizedPnl`, сохранение доходности после полной продажи
(`profitability` от `depositedTotal`), продажа больше остатка, лимит строк портфеля,
`403 FORBIDDEN_FIELD` для экономических полей, санитайзинг имени/био/аватара (только
data URL jpeg/png/webp и лимит размера), пересчёт штук в лоты для брокерской
заявки (`orders.test.mjs`: `lot = 10` → 9 шт. дают `LOT_TOO_SMALL`), валидность
вопросов экзамена и ссылок на уроки (`exam.test.mjs`), совпадение подсчёта
количества на клиенте и сервере, а также формулу `sellExecutionPrice` на всём
диапазоне цен (цена продажи клиента = цена исполнения сервера, включая крайние
значения и `null`/`undefined`).

План работ и известные дефекты — [`docs/plan-next.md`](docs/plan-next.md).

 