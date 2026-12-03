# Реальный счёт T-Invest: изолированный read-only контур

Новый контур читает **настоящий** брокерский счёт и ничего не меняет. Он не связан
с игровой экономикой (`user_state`), песочницей (`SandboxService`) и старым
`/api/mcp`: у него свой префикс `/api/real/*`, свой экран «Реальный» (в
`/portfolio`; `/real-account` — alias) и свой белый список методов.

## Главное правило

Сделки, пополнения и выводы в реальном контуре **физически отсутствуют**:
на сервере нет ни одного маршрута, который отправляет `PostOrder`, `SandboxPayIn`
или `SandboxService/*` на реальный счёт. Это не «кнопка выключена» — ручки нет
в коде.

Второй барьер — белый список в `server/realAccount.mjs`:

```
UsersService/GetAccounts
OperationsService/GetPortfolio
OperationsService/GetOperations
InstrumentsService/GetInstrumentBy
```

Любой другой метод отклоняется с `403 REAL_ACCOUNT_READ_ONLY`, даже если токен
технически разрешает торговлю. Третий барьер — сам токен: в T-Invest нужно
выпустить токен **только на чтение**.

Токен брокера живёт только в серверном ENV. Браузер его не получает: клиент
ходит в `/api/real/*`, а на upstream — только `server/realAccount.mjs`.

## Переменные окружения (Vercel)

| Переменная | Обязательна | Что делает |
|---|---|---|
| `MCP_URL` | да | База T-Invest REST: `https://invest-public-api.tbank.ru/rest` (без метода и без `/` на конце). Старый домен `https://invest-public-api.tinkoff.ru/rest` тоже работает. Можно `TINVEST_REAL_URL`. |
| `MCP_TOKEN` | да | Read-only токен T-Invest. Можно `TINVEST_REAL_TOKEN`. Никогда не попадает в бандл. |
| `MCP_ACCESS_CODE` | да | Код, который пользователь вводит в настройках. Это не T-Bank ID. Без него контур закрыт. |
| `JWT_SECRET` | да | Подпись сессии и cookie доступа. |
| `DATABASE_URL` | да | Аккаунты и общий rate-limit. Без БД реальный счёт недоступен (fail-closed). |
| `MCP_READ_ONLY` | рекомендуется | `1` (по умолчанию) — контур включён. `0` (или `false`/`off`/`no`) — аварийный выключатель, контур целиком выключен. |
| `MCP_ACCOUNT_ID` | рекомендуется | Ограничить пилот одним счётом. Пусто — доступны все счета токена. |
| `MCP_ALLOWED_USERS` | рекомендуется | Allowlist логинов через запятую: `alice,bob`. Пусто — любой пользователь с кодом. |
| `MCP_APP_NAME` | нет | Значение `x-app-name` для T-Invest. По умолчанию `T-Start`. |
| `TINVEST_MARKET_URL` | нет | Отдельный шлюз для `MarketDataService`/`InstrumentsService`. Если не задан, используется `MCP_URL`, затем sandbox URL. |
| `TINVEST_MARKET_TOKEN` | нет | Отдельный read-only токен для рыночных данных. Если не задан, используется `MCP_TOKEN`, затем `TINVEST_TOKEN`. |
| `TSTART_MCP_COOKIE_SECURE` | локально | `0` — отключить `Secure` у cookie доступа на localhost по http. На Vercel не задавать. |

Рыночные данные идут по режиму. В песочнице котировки, свечи, расписание торгов и
справочники бумаг читаются из `TINVEST_SANDBOX_URL` с `TINVEST_TOKEN`. В реальном
режиме клиент передаёт `market=real`, и те же методы идут в боевой контур: сначала
`TINVEST_MARKET_URL/TOKEN`, затем `MCP_URL/TOKEN`. `SandboxService` (счёт, заявки,
пополнение) всегда остаётся на `TINVEST_SANDBOX_URL` и `TINVEST_TOKEN`. Поэтому
read-only токен реального счёта должен иметь доступ к `MarketDataService` и
`InstrumentsService`. Если реального токена нет, реальный режим честно отдаёт
`marketSource: 'sandbox'`, а карточка показывает предупреждение. Запросы с
`market=real` требуют ту же cookie доступа, что и `/api/real/*`: прод-токен не
расходуется анонимными клиентами.

Для ETF (`TCNY`, `TPAY`, `TGLD@`) справочник акций не подходит: `ShareBy`
отвечает 404. Сервер ищет их через `InstrumentsService/Etfs`, а карточка
реальной позиции дополнительно передаёт `instrumentId` (UID), чтобы свечи
открывались даже для нестандартного тикера. Денежные позиции (например,
`RUB000UTSTOM`) график не строят.

Cookie доступа `tstart_mcp` имеет `Path=/api` (а не `/api/mcp`), чтобы тот же
код работал и для `/api/real/*`. Она `HttpOnly`, `SameSite=Strict`, живёт
15 минут.

### Форма запроса к T-Invest

`MCP_URL` — это база без метода. Сервер добавляет контракт и метод:

```
POST ${MCP_URL}/tinkoff.public.invest.api.contract.v1.UsersService/GetAccounts
Authorization: Bearer <MCP_TOKEN>
x-app-name: <MCP_APP_NAME>
Content-Type: application/json
```

Форма пути проверена на проде: без токена все четыре метода отвечают `401`, а
не `404`. Если ваш шлюз использует другую форму URL, поправьте только `call()`
в `server/realAccount.mjs` — остальной контур (маршруты, кэш, ошибки, UI) не
зависит от формы пути.

## API

Все маршруты — только `GET`. Любой не-GET под `/api/real/` получает
`405 METHOD_NOT_ALLOWED`. Ответы отдаются с `Cache-Control: no-store`, чтобы
данные брокера не оседали в кэше браузера после выхода.

| Маршрут | Что отдаёт | Кэш |
|---|---|---|
| `GET /api/real/status` | `{ enabled, readOnly, transport, configuredAccount, allowedUsers, accessEnabled, accountsEnabled }`. Без секретов. | — |
| `GET /api/real/accounts` | `{ accounts: [{ id, name, type, status, accessLevel, openedDate, closedDate }], readOnly: true }` | 5 мин |
| `GET /api/real/portfolio?accountId=…` | `{ accountId, asOf, source: 'tinvest', readOnly: true, totalValue, currency, cash, cashCurrency, expectedYield (в %), positions: [...] }` | 30 с |
| `GET /api/real/operations?accountId=…&from=…&to=…` | `{ accountId, from, to, source: 'tinvest', readOnly: true, operations: [...] }`, новые сверху. По умолчанию — 30 дней, максимум — год. | 1 мин |

Если брокер не прислал `totalAmountPortfolio`, стоимость считается как
«позиции + `totalAmountCurrencies`». Если нет `totalAmountCurrencies` или
`expectedYield`, соответствующие поля остаются `null` — UI показывает `—`, а
не выдуманный ноль.

`accountId` обязателен для портфеля и операций. Если задан `MCP_ACCOUNT_ID`,
любой другой id отклоняется с `403 REAL_ACCOUNT_NOT_ALLOWED` ещё до вызова
брокера. Это защита от чтения чужого счёта по угаданному id.

Инструменты (тикер, имя, лот) кэшируются отдельно на 6 часов через
`InstrumentsService/GetInstrumentBy` (`UID`, затем `FIGI`). Если карточка
инструмента недоступна, позиция всё равно отдаётся, но без тикера/имени. На
загрузку карточек отведено 3 секунды: при большом портфеле ответ не держится
до таймаута Vercel, а недостающие тикеры появятся после прогрева кэша.

## Ошибки

| Код | HTTP | Когда |
|---|---|---|
| `MCP_DISABLED` | 503 | Не заданы `MCP_ACCESS_CODE` и/или `JWT_SECRET`. |
| `AUTH_REQUIRED` | 401 | Нет сессии пользователя. |
| `MCP_ACCESS_REQUIRED` | 401 | Нет cookie доступа или она истекла. |
| `REAL_ACCOUNT_NOT_ALLOWED` | 403 | Логин не в `MCP_ALLOWED_USERS` или счёт не разрешён. |
| `REAL_ACCOUNT_READ_ONLY` | 403 | Метод вне белого списка. |
| `REAL_ACCOUNT_FORBIDDEN` | 403 | Токен не имеет доступа к счёту. |
| `REAL_ACCOUNT_AUTH` | 401 | Брокер отклонил токен. |
| `REAL_ACCOUNT_NOT_FOUND` | 404 | Счёт или инструмент не найден. |
| `REAL_ACCOUNT_RATE_LIMITED` | 429 | Брокер ограничил частоту запросов. |
| `REAL_ACCOUNT_UPSTREAM` | 502 | Брокер недоступен/ответил 5xx. Текст апстрима наружу не уходит. |
| `REAL_ACCOUNT_DISABLED` | 503 | `MCP_URL`/`MCP_TOKEN` не заданы или `MCP_READ_ONLY=0`. |
| `RATE_LIMITED` | 429 | Больше 30 запросов в минуту на пользователя. |
| `RATE_LIMIT_UNAVAILABLE` | 503 | Общий счётчик в БД недоступен (fail-closed). |

## UI

Режим «Песочница / Реальный» выбирается в **настройках**. Это UI-предпочтение
устройства (Zustand + IndexedDB), оно не даёт прав: сервер по-прежнему требует
`MCP_ACCESS_CODE` и read-only токен. В реальном режиме:

- `/` — `RealDashboard`: сводка, позиции и операции, без пополнений и целей;
- `/market` — те же настоящие котировки, но кнопки сделок отключены, а «Мои
  активы» берутся из реального портфеля; каждая карточка ведёт на
  `/asset/:ticker`;
- `/portfolio` — `RealAccount`: сводка, позиции, операции;
- `/tournament` — отдельный экран с дневной доходностью реального портфеля;
  дружеский рейтинг остаётся игровой механикой песочницы.

`/real-account` оставлен как alias: он включает режим «Реальный» и открывает
общий `/portfolio`. Отдельного пункта в навигации нет. Страница не читает и
не меняет `userData`, не вызывает `/api/trade` и не показывает выдуманных цифр.
Состояния:

- **не настроено** — нет `MCP_URL`/`MCP_TOKEN` или `MCP_READ_ONLY=0`;
- **аккаунты выключены** — нет `DATABASE_URL`/`JWT_SECRET`;
- **нет кода доступа** — транспорт есть, но `MCP_ACCESS_CODE` не задан;
- **нужен доступ** — код не введён/истёк, ссылка в настройки;
- **нет счетов** — брокер вернул пустой список;
- **данные** — сводка, позиции, операции за 30 дней.

В шапке — тот же заголовок «Портфель» и плашка `Real · read-only`; ниже —
дисклеймер. Переключателя режима на экране нет: режим меняется в настройках,
а портфель просто показывает выбранный контур. Кнопок «купить», «продать»,
«пополнить», «вывести» нет.

## Как проверить без реального токена

```powershell
npm test
npm run lint
npm run build
node server/index.mjs
```

Без переменных `GET /api/real/status` отвечает `200` с `enabled: false`,
`/api/real/accounts` — `503 MCP_DISABLED`, а `POST /api/real/portfolio` —
`405 METHOD_NOT_ALLOWED`. Страница `/real-account` честно показывает
«не подключён на сервере», игровой портфель и песочница не меняются.

Юнит-тесты контура (`server/tests/realAccount.test.mjs`) не ходят в сеть:
нормализация счетов/портфеля/операций, запрет выключенного контура,
`MCP_READ_ONLY=0`, заголовки `Bearer` + `x-app-name`, fallback карточки
инструмента `UID → FIGI`, ограничение счёта и allowlist логинов.

## Сверка с контрактом T-Invest

Имена полей и enum-значения сверены 01.12.2026 с официальными
`operations.proto` и `instruments.proto` из репозитория T-Invest:

- `PortfolioResponse` → `totalAmountPortfolio`, `totalAmountCurrencies`,
  `expectedYield` (Quotation, относительная доходность в %), `positions`;
- `PortfolioPosition` → `instrumentUid`, `figi`, `quantity`,
  `averagePositionPrice`, `currentPrice`;
- `Operation` → `operationType`, `state`, `date`, `instrumentUid`, `figi`,
  `quantity`, `price`, `payment`, `type` (текстовое описание), `currency`;
- `InstrumentRequest` → `idType`, `id`; `Instrument` → `ticker`, `name`, `lot`,
  `instrumentType`, `currency`, `uid`, `figi`;
- `PortfolioRequest.currency` — enum, поэтому в REST уходит `'RUB'`, а не
  `'rub'`;
- `OperationState` — `OPERATION_STATE_EXECUTED`;
- `InstrumentIdType` — `INSTRUMENT_ID_TYPE_UID` и `INSTRUMENT_ID_TYPE_FIGI`.

Форма URL и заголовки (`Bearer` + `x-app-name`) взяты из текущего
`server/invest.mjs`. 01.12.2026 контур проверен живым read-only токеном на
`https://invest-public-api.tbank.ru/rest`: шлюз принял `portfolio.currency='RUB'`,
ISO-даты операций, `OPERATION_STATE_EXECUTED` и `INSTRUMENT_ID_TYPE_UID`,
вернул один открытый счёт с `ACCOUNT_ACCESS_LEVEL_READ_ONLY`, портфель и
исполненные операции. Отсутствующая комиссия пришла как `null`, а не `0`.
Правки `call()`/`getInstrument()` не потребовались.

03.12.2026 отдельно проверены рыночные ручки на том же prod-контуре:
`InstrumentsService/ShareBy`, `InstrumentsService/Etfs`,
`MarketDataService/GetLastPrices` и `MarketDataService/GetCandles`.
По реальному портфелю ETF `TCNY`, `TPAY`, `TGLD@` вернули 16, 29 и 22
дневные свечи соответственно; `GetLastPrices` — текущие цены. Для денежной
позиции `RUB000UTSTOM` инструмента в справочнике нет, поэтому график не
строится. Те же данные получены через HTTP-ручку
`/api/invest/candles?...&market=real` с `source: 'real'`; без `market=real`
сервер отвечает из песочницы, как и положено режиму «Песочница».

