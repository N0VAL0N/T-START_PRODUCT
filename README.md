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

Текущее состояние и план работ — [`docs/plan-next.md`](docs/plan-next.md).

---

## server/ — бэкенд (Node, без фреймворка)

| Файл | Что делает |
|------|------------|
| `index.mjs` | Точка входа: создаёт HTTP(S)-сервер, связывает роуты (`/api/health`, `/api/auth/*`, `/api/me`, `/api/state`, `/api/trade*`, `/api/deposit*`, `/api/ai/chat`, `/api/quotes`, `/api/shares`, `/api/invest/*`), отдаёт статику. **Тонкий** — бизнес-логика в модулях ниже. |
| `config.mjs` | Загрузка `.env` и переменных окружения (ключи, лимиты, порт, флаги). |
| `tls.mjs` | Настройка HTTPS и сертификатов (Минцифры), если заданы. |
| `auth.mjs` | Регистрация/вход/выход и сессия в httpOnly-cookie (HMAC-JWT на `JWT_SECRET`). Без `JWT_SECRET` аккаунты выключены (fail-closed). |
| `accounts.mjs` | **Экономика на сервере**: `GET /api/me`, `PUT /api/state`, сделки, пополнения, дневной лимит, права на счёт песочницы. Всё денежное — внутри транзакции с `SELECT … FOR UPDATE`. |
| `state.mjs` | Чистая модель состояния (без БД): `normalizeEconomy`, `applyTradeToState`, `splitPatch` (что клиенту можно, а что нет), правила нарядов (`deriveOutfits`). Её же покрывают тесты. |
| `db.mjs` | Пул Postgres (Vercel/Neon), ленивые миграции схемы, `withTransaction`. Нет `DATABASE_URL` — аккаунты отключаются, остальное работает. |
| `errors.mjs` | Единый формат ошибок: `apiError` (`code` → HTTP-статус) и `toHttpError` (детали 5xx наружу не уходят). |
| `ratelimit.mjs` | Лимитеры по ключу (IP/пользователь): AI-чат и денежные ручки. |
| `ai.mjs` | DeepSeek: системный промпт (без ИИР — «купи/продай» запрещены), запрос к модели, `splitTradeMarkers()` — вырезает `[[TRADE:...]]` из текста в массив `metadata` и готовит серверную заявку. |
| `invest.mjs` | Запросы к T-Invest API: котировки, список акций, открытие счёта песочницы, портфель, свечи. |
| `orders.mjs` | Логика заявок: `PENDING_CONFIRM` → `QUEUED` → исполнение. Заявка принадлежит владельцу (`ownerKey`), чужие id отклоняются. Пока в памяти процесса (MVP). |
| `validators.mjs` | Валидация входных данных (тикеры, лоты, направления). |
| `deposit.mjs` | Пополнение песочницы без БД (локальная разработка): дневной лимит в памяти. С аккаунтами лимит считается по таблице `deposits`. |
| `static.mjs` | Раздача фронтенда (SPA fallback на `index.html`). |
| `utils.mjs` | Вспомогательные функции (чтение JSON-тела с лимитом размера, `httpsJson`, ответы). |
| `tests/` | `node --test` тесты экономики (`npm test`): `state`, `trade`, `portfolio` — без БД и сети; `api.db` — интеграционный (по умолчанию skip, см. «Тесты»). |

### Экономика: что считается только на сервере

Баланс, портфель, сделки, наряды, `realizedPnl`, `investedTotal` и `sandboxAccountId`
живут в `user_state` (JSONB) и меняются только сервером. Клиент их **отображает** и
зеркалит ответ (`applyEconomy`), но присылать свои значения не может.

| Эндпоинт | Что делает |
|---|---|
| `POST /api/auth/register` / `login` / `logout` | сессия в httpOnly-cookie; пароль — не в открытом виде (хэш) |
| `GET /api/me` | текущий профиль: `state` + `economy` (портфель всегда нормализован). Клиент применяет снимок (`applyServerState`), поэтому главы/экзамен восстанавливаются из БД, а не из кэша браузера |
| `PUT /api/state` | только «косметика» (цель, главы, настройки, `examPassed`); экономическое поле → `403 FORBIDDEN_FIELD` |
| `POST /api/trade` (алиасы `/api/trade/buy`, `/api/trade/sell`) | `{ ticker, qty, side?, clientOrderId? }` → цена из котировки MOEX, проверка баланса/остатка, запись в транзакции, ответ содержит `economy`: `400 BAD_QTY`/`INSUFFICIENT_FUNDS`/`NOT_ENOUGH_SHARES`, `409 NO_PRICE`/`PORTFOLIO_FULL`. Повтор с тем же `clientOrderId` не исполняется второй раз (`replayed: true`, исходная цена/кол-во) — журнал в таблице `trades` |
| `POST /api/deposit` | виртуальные рубли в рамках дневного лимита; лимит считается по таблице `deposits`. `reason: 'quest'` — награда за задание: сумма фиксирована сервером (`QUEST_REWARD = 1000`), клейм одноразовый (`409 QUEST_ALREADY_CLAIMED`) |
| `GET /api/deposit/limit` | `{ limit, used, remaining, byDb, questClaimed, questReward }` |

Модель портфеля: **одна строка на тикер** `{ ticker, name, price = средняя цена покупки, qty }`.
Старые записи без `qty` считаются одной штукой — и на сервере (`state.mjs`), и на клиенте
(`src/utils/portfolio.js`).

---

## src/ — фронтенд (React + Vite)

### Точки входа
| Файл | Что делает |
|------|------------|
| `main.jsx` | Монтирует `<App/>`, подключает стили. |
| `App.jsx` | Корень: роутинг, ленивая загрузка страниц, тема, прокидывает `userData`/`executeTrade`/`trackEvent`/`onOpenChat`. Здесь же `ErrorBoundary` вокруг страниц и чата. |
| `index.css` | Tailwind + премиум-утилиты: `.story-stage`, `.story-panel`, `.skeleton`, **`.page-container`** (+ модификаторы `--narrow/--default/--wide`). |

### pages/ — экраны (тонкий рендер)
| Файл | Что делает |
|------|------------|
| `Dashboard.jsx` | Главная: баланс, стоимость портфеля, цель, мини-список бумаг, кнопка «Пополнить» (`DepositModal`), вход в чат и историю. |
| `Market.jsx` | Каталог акций: поиск, фильтры, ленивая подгрузка. Логика — в `hooks/useMarket.js`. Риск — `components/ui/RiskPill`. |
| `Story.jsx` | «Хроники»: главы, квизы, озвучка и авточтение. Озвучка — `hooks/useSpeech.js`. Защита от петли автоплеера через `spokenStepRef`. |
| `Profile.jsx` | Профиль: аватар/маскот, достижения, переход в гардероб. |
| `SettingsPage.jsx` | Настройки: реальный счёт (форма карты — `components/CardForm`), песочница, аналитика, поддержка, сброс/выход. |
| `Tournament.jsx` | «Дружеский вызов»: лидерборд по реальным котировкам, инвайт-код (хеш имени + случайность). |
| `Wardrobe.jsx` | Гардероб нарядов маскота: превью, разблокировка, надевание. |
| `Onboarding.jsx` | Первый запуск: имя + цель. |

### hooks/ — бизнес-логика (вынесена из компонентов)
| Файл | Что делает |
|------|------------|
| `useChat.js` | Вся логика ИИ-чата: отправка (`sendMessage` → `askAssistant`), `runFallback`, обработка `metadata`-заявок (`confirmOrder`), ручная покупка из карточки (`confirmTrade`), `selectStock`. Возвращает `messages, isThinking, sendMessage, …`. |
| `useMarket.js` | Загрузка рынка: справочник акций, чанковая загрузка цен, `IntersectionObserver`, стейты `pricesMap/allTickers/visibleCount`, фильтрация+поиск. Возвращает `displayStocks, …`. |
| `useSpeech.js` | Web Speech API: `{ speak, stop, isSpeaking, supported }`. Токен гасит устаревшие `onend` (защита от «озвучил→перерисовал→озвучил»). |
| `useQuotes.js` | Живые котировки с кэшем в сторе: `{ quotes, byTicker, loading, error, refresh }`. Пустой список тикеров → запросов нет. |

### components/ — переиспользуемые UI
| Файл | Что делает |
|------|------------|
| `Layout.jsx` | Каркас: сайдбар (ПК) + нижняя навигация (моб., `z-50`). Контент в `.page-container` не перекрывается панелью. |
| `ChatModal.jsx` | Модалка чата — **только рендер** (логика в `useChat`). Пузыри, Markdown, карточки бумаг, заявки `OrderCard`. |
| `Markdown.jsx` | Безопасный мини-Markdown (**жирный**, *курсив*, `код`, списки). Без `dangerouslySetInnerHTML`. |
| `DepositModal.jsx` | Пополнение песочницы: табы «за задание»/«своя сумма», дневной лимит (проверка на бэке). Защита от повторного запроса лимита (`loadedKeyRef`). |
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
| `store/userStore.js` | Zustand + IndexedDB (persist): `userData`, тема, котировки-кэш. Действия: `applyEconomy` (зеркалит экономику из ответа сервера), `executeTrade` (локальный фолбэк, когда аккаунты/БД выключены), `setBalance`, `completeChapter`, `syncOutfits`, `resetAccount` и др. Аналитика ограничена 50 событиями. |
| `services/ai.js` | Клиент чата: `askAssistant(history, ctx)` → `{ text, metadata }`, `isAiConfigured()`. |
| `api/auth.js` | Клиент аккаунтов и экономики: `register`, `login`, `logout`, `getMe`, `putState`, `trade`/`buyShares`/`sellShares`, `deposit`, `getDepositStatus`, `requestAccountMode`. Все запросы с `credentials: 'include'` (сессия в httpOnly-cookie). |
| `services/invest.js` | Клиент песочницы T-Invest через бэкенд: `openSandboxAccount`, `tradeByTicker` (заявка на реальном счёте), `fetchQuotes`, `fetchShares`, `fetchDepositLimit`, `requestDeposit`. |
| `utils/portfolio.js` | Единственное место, где считается «сколько у меня бумаг»: `holdingQty`, `aggregateHoldings` (сливает дубли, средняя цена), `portfolioInvested`. Старые строки без `qty` = 1 шт. |
| `utils/format.js` | Форматтеры: `fmtPrice`, `fmtChange(1)`, `formatCardNumber`, `formatExpiry`, `luhnValid`. |
| `utils/readiness.js` | `computeReadiness` — готовность к реальному профилю (по достижениям/главам). |

---

## Запуск
```bash
npm install
npm run dev             # фронт (Vite)
node server/index.mjs   # бэкенд (порт из .env, по умолчанию 8787)
```

Переменные окружения (сервер): `DEEPSEEK_API_KEY`, `TINVEST_TOKEN`,
`SANDBOX_DEPOSIT_DAILY_LIMIT`, `PORT` и др. — см. `server/config.mjs`.

Аккаунты и серверная экономика включаются двумя переменными:

| Переменная | Зачем |
|---|---|
| `DATABASE_URL` | Postgres (Vercel Postgres/Neon; подойдут и `POSTGRES_URL`/`DATABASE_URL_UNPOOLED`). Схема создаётся лениво при первом запросе. Без неё работает только локальный режим без аккаунтов. |
| `JWT_SECRET` | Подпись сессионной cookie. Без него `/api/auth/*`, `/api/me`, `/api/state`, `/api/trade` отвечают `503 ACCOUNTS_DISABLED` (fail-closed). |
| `REAL_ACCESS_KEY` | Ключ-пароль для перехода в REAL-режим; пусто — режим недоступен. |

## Тесты
```bash
npm test        # node --test: экономика (state/trade/portfolio), БД и сеть не нужны
npm run lint    # eslint, 0 ошибок
npm run build   # прод-сборка фронта
```

Интеграционный тест (`server/tests/api.db.test.mjs`) поднимает настоящий `server/index.mjs`
на свободном порту, создаёт временного пользователя и проверяет пополнение → дневной лимит →
награду за задание (одноразово, сумма от сервера) → сохранение глав/`examPassed` в БД →
`PUT /api/state` с `balance` (403) → идемпотентность сделки (`replayed: true`, без второго
списания), а в конце удаляет пользователя. По умолчанию он **пропускается**; чтобы включить:

```bash
RUN_DB_TESTS=1 npm test                     # bash
$env:RUN_DB_TESTS='1'; npm test             # PowerShell
```

Нужны `DATABASE_URL` и `JWT_SECRET` (из `.env` или окружения).

`server/tests/*.test.mjs` проверяют то, где ошибка стоит денег: баланс, средняя цена
покупки, `investedTotal`/`realizedPnl`, продажа больше остатка, лимит строк портфеля,
`403 FORBIDDEN_FIELD` для экономических полей и совпадение подсчёта количества
на клиенте и сервере.

План работ и известные дефекты — [`docs/plan-next.md`](docs/plan-next.md).

 