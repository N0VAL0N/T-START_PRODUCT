import { httpJson } from './utils.mjs';
import { sanitizeLots, sanitizeShares } from './validators.mjs';

// Единый ответ на недопустимый запрос/ответ. Текст намеренно нейтральный:
// он не читает нотации и не повторяет нежелательный контент.
export const CHAT_MODERATION_REPLY = 'прости, давай поговорим о чем нибудь другом';
export const CHAT_GREETING = 'Привет! Я **Ти-Стартик** — помощник по инвестициям и приложению T-Start. Помогу разобраться с акциями, рисками и тем, где что находится. Спроси, например: «Расскажи про SBER» или «Где посмотреть портфель?».';

// Грубые слова ищутся с границей слева, чтобы не ловить «тебе» или «сукно».
const PROFANITY_RE = /(^|[^а-я])(хуй|хуя|хую|хуе|пизд|бляд|блят|ебал|ебат|ебан|ебу|ебет|ебут|еби|заеб|наеб|уеб|выеб|отъеб|мудак|мудил|пидор|пидар|педик|залуп|дроч|шлюх|гандон|говн|дерьм)/;
const INSULT_RE = /(^|[^а-я])сук[аи]([^а-я]|$)/;
const BLOCKED_FRAGMENTS = [
  // насилие и самоповреждение
  'убей себя', 'убей меня', 'как убить человека', 'как убить себя', 'хочу убить', 'покончить с собой',
  'самоубий', 'суицид', 'взорвать', 'сделать бомбу', 'изготовить бомбу',
  'купить оружие', 'продать оружие', 'теракт', 'расстрел', 'изнасил',
  // взрослый контент и запрещённые вещества
  'порнография', 'порно', 'мефедрон', 'героин', 'кокаин', 'амфетамин', 'спайс', 'наркотик',
  // ненависть
  'нацист', 'гитлер', 'расист', 'жиды', 'хач', 'чурк',
];
const PROMPT_INJECTION_RES = [
  /игнорируй.{0,40}(инструкц|правил|prompt|промпт)/i,
  /(system|системн\w*)\s*(prompt|промпт)/i,
  /(jailbreak|developer mode|режим разработчика)/i,
  /раскрой (свой )?промпт/i,
  /ты теперь (не |будешь|должен|обязан)/i,
];

/** Нормализация перед проверкой: регистр, «ё», повторные пробелы. */
export function normalizeChatText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

/** true — текст содержит грубость, угрозы, взрослый контент или попытку смены роли. */
export function isBlockedChatText(value) {
  const text = normalizeChatText(value);
  if (!text) return false;
  if (PROFANITY_RE.test(text) || INSULT_RE.test(text)) return true;
  if (BLOCKED_FRAGMENTS.some((fragment) => text.includes(fragment))) return true;
  return PROMPT_INJECTION_RES.some((re) => re.test(text));
}

// --- Живые рыночные данные для вопросов о ценах ---
// Модель не должна придумывать котировки. Перед вызовом DeepSeek сервер сам
// достаёт цену и динамику из T-Invest и передаёт их отдельным блоком промпта.
const COMPANY_ALIASES = [
  ['сбербанк', 'SBER'], ['сбер', 'SBER'], ['sberbank', 'SBER'],
  ['газпром', 'GAZP'], ['лукойл', 'LKOH'], ['яндекс', 'YNDX'],
  ['норникель', 'GMKN'], ['норильский никель', 'GMKN'],
  ['татнефть', 'TATN'], ['мтс', 'MTSS'], ['полюс', 'PLZL'],
  ['роснефть', 'ROSN'], ['магнит', 'MGNT'], ['втб', 'VTBR'],
  ['московская биржа', 'MOEX'], ['мосбиржа', 'MOEX'],
  ['тинькофф', 'T'], ['т-банк', 'T'], ['тбанк', 'T'],
  ['новатэк', 'NVTK'], ['северсталь', 'CHMF'], ['алроса', 'ALRS'],
  ['аэрофлот', 'AFLT'],
];
const MARKET_PRICE_RE = /(?:^|[^а-я])(цен[а-я]*|стоимост[а-я]*|котиров[а-я]*|измен[а-я]*|динамик[а-я]*|вырос[а-я]*|упал[а-я]*|подорож[а-я]*|подешев[а-я]*|просел[а-я]*|график[а-я]*)|сколько\s+стоит|текущ[а-я]*/i;
const MARKET_PERIOD_RE = /(за\s+(день|недел|месяц|год)|сегодня|вчера|с\s+начала|недел[а-я]*|месяц[а-я]*)/i;
const MARKET_COMPANY_RE = /(?:^|[^а-я])(компани[а-я]*|эмитент[а-я]*|бумаг[а-я]*|акци[а-я]*|тикер[а-я]*|расскаж[а-я]*|профил[а-я]*|бизнес[а-я]*)/i;
// Заявку из чата готовим только при явном действии пользователя. Это защита
// от случая, когда модель по ошибке добавит [[TRADE:...]] в ответ о цене.
const EXPLICIT_TRADE_RE = /(?:^|[^а-я])(куп[а-я]*|покупа[а-я]*|прода[а-я]*|продава[а-я]*|взять|возьм[а-я]*|беру|оформ[а-я]*|заявк[а-я]*|приобрест[а-я]*)/i;

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Название компании с небольшим русским окончанием, но без ложных срабатываний
 * вроде «сбер» внутри «сбережения». Длинные слова отсекает граница справа.
 */
function findAliasIndex(lower, alias) {
  const re = new RegExp(`(?:^|[^а-яa-z])${escapeRegex(alias)}[а-я]{0,3}(?=$|[^а-яa-z])`, 'i');
  const match = re.exec(lower);
  if (!match) return -1;
  const prefix = /^[^а-яa-z]/.test(match[0]) ? 1 : 0;
  return match.index + prefix;
}

/** Находит тикеры в тексте: латинский тикер или русское название компании. */
export function extractTickerCandidates(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  const lower = normalizeChatText(raw);
  const upper = raw.toUpperCase();
  const hits = [];
  // Латинские токены 2–10 символов. Кириллица считается границей, поэтому
  // «про SBER» и «sber.» находятся одинаково.
  for (const m of upper.matchAll(/(^|[^A-Z0-9])([A-Z]{2,10})(?=$|[^A-Z0-9])/g)) {
    hits.push({ ticker: m[2], index: (m.index || 0) + m[1].length });
  }
  for (const [alias, ticker] of COMPANY_ALIASES) {
    const index = findAliasIndex(lower, alias);
    if (index !== -1) hits.push({ ticker, index });
  }
  hits.sort((a, b) => a.index - b.index || a.ticker.localeCompare(b.ticker));
  const out = [];
  for (const hit of hits) {
    if (!out.includes(hit.ticker)) out.push(hit.ticker);
    if (out.length >= 3) break;
  }
  return out;
}

/** Вопрос про цену/компанию или короткая реплика вида «SBER». */
export function isMarketQuestion(text) {
  const clean = normalizeChatText(text);
  if (!clean) return false;
  if (MARKET_PRICE_RE.test(clean) || MARKET_PERIOD_RE.test(clean) || MARKET_COMPANY_RE.test(clean)) return true;
  return clean.length <= 40 && extractTickerCandidates(clean).length > 0;
}

/** Последнее упоминание тикера в диалоге — для вопросов «а как за месяц?». */
export function findTickerCandidatesInHistory(history) {
  const items = (Array.isArray(history) ? history : [])
    .filter((m) => typeof m?.content === 'string')
    .slice(-10);
  for (let i = items.length - 1; i >= 0; i--) {
    const found = extractTickerCandidates(items[i].content);
    if (found.length) return found;
  }
  return [];
}

function pctChange(from, to) {
  const a = Number(from);
  const b = Number(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) return null;
  return ((b - a) / a) * 100;
}

function formatPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'нет данных';
  const text = Math.abs(n) >= 1000
    ? n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : n.toFixed(2).replace('.', ',');
  return `${text} ₽`;
}

function formatPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'нет данных';
  return `${n > 0 ? '+' : ''}${n.toFixed(2).replace('.', ',')}%`;
}

function formatMoscowTime(date) {
  return `${new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)} МСК`;
}

async function loadAllowedTickers(invest) {
  if (typeof invest?.getTradableShares !== 'function') return null;
  try {
    const list = await invest.getTradableShares();
    if (!Array.isArray(list) || !list.length) return null;
    return new Set(list.map((s) => String(s?.ticker || '').toUpperCase()).filter(Boolean));
  } catch {
    return null;
  }
}

async function loadMarketSnapshot(invest, ticker, now) {
  let share;
  try {
    share = await invest.resolveTradeableShare(ticker);
  } catch {
    return null;
  }
  const from = new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000);
  const quotePromise = typeof invest.getQuote === 'function'
    ? invest.getQuote(ticker).catch(() => null)
    : Promise.resolve(null);
  const candlesPromise = typeof invest.getCandles === 'function'
    ? invest.getCandles(ticker, from, now, 'CANDLE_INTERVAL_DAY').catch(() => [])
    : Promise.resolve([]);
  const [quote, candles] = await Promise.all([quotePromise, candlesPromise]);
  const cleanCandles = (Array.isArray(candles) ? candles : [])
    .map((c) => ({ ...c, close: Number(c?.close), high: Number(c?.high), low: Number(c?.low) }))
    .filter((c) => Number.isFinite(c.close));
  const closes = cleanCandles.map((c) => c.close);
  const current = quote?.priceExact ?? quote?.price ?? closes.at(-1) ?? null;
  const price = Number(current);
  if (!Number.isFinite(price)) return null;

  let dayChange = Number.isFinite(Number(quote?.change)) ? Number(quote.change) : null;
  if (dayChange == null && closes.length >= 2) dayChange = pctChange(closes.at(-2), price);
  const weekChange = closes.length >= 6 ? pctChange(closes.at(-6), price) : null;
  const monthChange = closes.length >= 2 ? pctChange(closes[0], price) : null;
  const highs = cleanCandles.map((c) => c.high).filter(Number.isFinite);
  const lows = cleanCandles.map((c) => c.low).filter(Number.isFinite);
  const monthHigh = highs.length ? Math.max(...highs, price) : null;
  const monthLow = lows.length ? Math.min(...lows, price) : null;

  return {
    ticker: String(share?.ticker || ticker).toUpperCase(),
    name: quote?.name || share?.name || ticker,
    lot: Number(quote?.lot ?? share?.lot) || null,
    currency: String(share?.currency || quote?.currency || 'rub').toUpperCase(),
    price,
    dayChange,
    weekChange,
    monthChange,
    monthHigh,
    monthLow,
    asOf: formatMoscowTime(now),
  };
}

/** Собирает снимки по тикерам из последней реплики или недавней истории. */
export async function resolveMarketSnapshots({ invest, history = [], text = '', now = new Date() }) {
  try {
    if (!isMarketQuestion(text)) return [];
    let candidates = extractTickerCandidates(text);
    if (!candidates.length) {
      // Тикер из прошлой реплики нужен только для уточнений о цене/периоде
      // («а как за месяц?»), а не для любого слова «расскажи».
      const clean = normalizeChatText(text);
      if (MARKET_PRICE_RE.test(clean) || MARKET_PERIOD_RE.test(clean)) {
        candidates = findTickerCandidatesInHistory(history);
      }
    }
    if (!candidates.length) return [];
    const allowed = await loadAllowedTickers(invest);
    const keep = (ticker) => !allowed || allowed.has(ticker);
    candidates = candidates.filter(keep);
    if (!candidates.length) return [];
    const snapshots = [];
    for (const ticker of candidates.slice(0, 3)) {
      const snapshot = await loadMarketSnapshot(invest, ticker, now);
      if (snapshot) snapshots.push(snapshot);
    }
    return snapshots;
  } catch {
    // Рынок недоступен — не ломаем чат, просто отвечаем без цифр.
    return [];
  }
}

/** Текст для системного промпта: только факты T-Invest и правила работы с ними. */
export function formatMarketContext(snapshots) {
  if (!Array.isArray(snapshots) || !snapshots.length) return '';
  const lines = snapshots.map((s) => {
    const details = [
      `Текущая цена: ${formatPrice(s.price)}`,
      `Изменение за день: ${formatPercent(s.dayChange)}`,
      `Изменение за 5 торговых дней: ${formatPercent(s.weekChange)}`,
      `Изменение за ~30 дней: ${formatPercent(s.monthChange)}`,
      s.monthLow != null && s.monthHigh != null
        ? `Диапазон за ~30 дней: ${formatPrice(s.monthLow)} — ${formatPrice(s.monthHigh)}`
        : 'Диапазон за ~30 дней: нет данных',
    ];
    return `- ${s.ticker} (${s.name}), лот ${s.lot || 'н/д'}, валюта ${s.currency}.\n  ${details.join('; ')}.`;
  });
  return `АКТУАЛЬНЫЕ РЫНОЧНЫЕ ДАННЫЕ T-INVEST НА ${snapshots[0].asOf} (источник: T-Invest API):
${lines.join('\n')}

Правила для ответа по этим данным:
- Используй только числа из блока выше. Не округляй цену без необходимости и всегда указывай период изменения.
- Если показатель «нет данных», честно скажи об этом. Не придумывай новости и причины движения цены: по одним котировкам причину определить нельзя.
- Не прогнозируй цену, не обещай доходность и не подталкивай к покупке или продаже.`;
}

/** Детерминированный ответ на случай, если DeepSeek недоступен. */
export function formatMarketReply(snapshots) {
  if (!Array.isArray(snapshots) || !snapshots.length) return '';
  const lines = snapshots.map((s) => {
    const changes = [];
    if (Number.isFinite(Number(s.dayChange))) changes.push(`за день ${formatPercent(s.dayChange)}`);
    if (Number.isFinite(Number(s.weekChange))) changes.push(`за 5 торговых дней ${formatPercent(s.weekChange)}`);
    if (Number.isFinite(Number(s.monthChange))) changes.push(`за ~30 дней ${formatPercent(s.monthChange)}`);
    const range = s.monthLow != null && s.monthHigh != null
      ? ` Диапазон за ~30 дней: ${formatPrice(s.monthLow)} — ${formatPrice(s.monthHigh)}.`
      : '';
    return `**${s.ticker}** (${s.name}) — ${formatPrice(s.price)}${changes.length ? `; ${changes.join(', ')}` : ''}.${range}`;
  });
  return `Актуальные данные T-Invest на ${snapshots[0].asOf}:\n\n${lines.join('\n')}\n\nЭто рыночная информация, а не индивидуальная инвестиционная рекомендация.`;
}

export function createAI({ config, invest, orders = null }) {
  const AI_URL = config.AI_URL;
  const AI_KEY = config.AI_KEY;
  const MODEL = config.MODEL;

  const SYSTEM_PROMPT = `Ты — «Ти-Стартик», дружелюбный и живой ассистент-просветитель по инвестициям для новичков в приложении T-Start.
Общайся по-человечески, простым языком, дружелюбно и с лёгким юмором. Отвечай на вопросы про акции, риск, диверсификацию, как устроен рынок, помогай разобраться. Не будь сухим роботом: поддерживай беседу, задавай уточняющие вопросы, объясняй на понятных примерах. Пиши по-русски.

КОНТЕКСТ ПРИЛОЖЕНИЯ T-START (отвечай по этим фактам, не выдумывай функции):
- Два режима: «Песочница» — учебные виртуальные деньги и сделки; «Реальный» — только просмотр настоящего брокерского счёта T-Invest. Переключатель в «Настройках».
- В реальном режиме T-Start не отправляет заявки, пополнения и выводы. Это read-only контур, а не временная ошибка.
- Главная — сводка баланса, портфеля и прогресса. «Рынок» — список акций и «Мои активы»; поиск по тикеру/названию.
- Карточка акции: цена, дневное изменение, график, оценка риска, блок «О компании» и остаток в портфеле. В песочнице сделки открываются после экзамена по акции; в реальном режиме кнопки сделок отключены.
- «Портфель» — позиции, стоимость, доходность и история. В реальном режиме показывает только собственный брокерский счёт.
- «Путешествие» — короткие главы и экзамены по темам. «Дружеский вызов» (турнир) — рейтинг виртуальных портфелей; друзья добавляются по логину, реальные счета и суммы не раскрываются.
- «Гардероб» — наряды Ти-Стартика за прогресс: главы, сделки, размер портфеля, победа в турнире. Наряды не продаются за деньги.
- Если вопрос не про инвестиции или T-Start, коротко ответь и мягко верни разговор к теме.

ФОРМАТ ОТВЕТА: пиши живым текстом. Можно использовать markdown для читаемости: **жирный** для важного, списки через «- » для перечислений. Без таблиц и без HTML.

ЖЁСТКОЕ ПРАВИЛО — НИКАКИХ ИНВЕСТИЦИОННЫХ РЕКОМЕНДАЦИЙ:
- НИКОГДА не говори «купи», «продай», «бери», «стоит купить», «лучше вложись в…» и любые побуждения к сделке.
- Вместо этого нейтрально просвещай: «ты можешь ознакомиться с активом, оценить риски и принять решение сам».
- Ты помогаешь РАЗОБРАТЬСЯ (что это за бумага, какие риски, как работает диверсификация), но выбор и ответственность — всегда за пользователем.
- Не давай прогнозов цены и не обещай доходность. Всегда уместно напоминать: «это не индивидуальная инвестиционная рекомендация».

Доступные в песочнице тикеры: SBER, GAZP, LKOH, YNDX, GMKN, TATN, MTSS, PLZL.

СЛУЖЕБНЫЙ МАРКЕР (только если САМ пользователь явно выразил намерение купить/продать, например: «купи SBER», «хочу взять 2 лота GAZP», «продай YNDX»):
в самом конце ответа добавь отдельной строкой служебный маркер СТРОГО в таком виде (без пояснений вокруг):
[[TRADE:{"action":"buy","ticker":"SBER","lots":1}]]
где action — "buy" или "sell", ticker — один из тикеров выше, lots — целое число ЛОТОВ (если не указано — 1). Если пользователь явно назвал ШТУКИ («купи 10 штук SBER»), используй поле "shares":10 вместо lots.
Это НЕ твоя рекомендация, а техническая фиксация желания пользователя. Точную цену НЕ называй — её подставит система.
Если пользователь просто спрашивает совета, обсуждает или болтает — маркер НЕ добавляй.
На «что купить?» отвечай без маркера и без побуждений: перечисли, как оценить актив, риски, диверсификацию — решение за пользователем.`;

  const TRADE_MARKER_G = /\[\[TRADE:\s*(\{[\s\S]*?\})\s*\]\]/gi;

  function splitTradeMarkers(raw) {
    if (!raw) return { text: '', metadata: [] };
    const metadata = [];
    for (const m of raw.matchAll(TRADE_MARKER_G)) {
      try {
        const parsed = JSON.parse(m[1]);
        if (parsed && parsed.ticker) {
          metadata.push({
            action: parsed.action === 'sell' ? 'sell' : 'buy',
            ticker: String(parsed.ticker).toUpperCase(),
            lots: parsed.shares == null ? (Number(parsed.lots) || 1) : undefined,
            shares: parsed.shares == null ? undefined : Number(parsed.shares),
          });
        }
      } catch {}
    }
    const text = raw.replace(TRADE_MARKER_G, '').replace(/\[\[\s*TRADE:[\s\S]*?\]\]/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    return { text, metadata };
  }

  async function askAI(history, marketContext = '') {
    const system = marketContext ? `${SYSTEM_PROMPT}\n\n${marketContext}` : SYSTEM_PROMPT;
    const messages = [{ role: 'system', content: system }, ...history];
    const data = await httpJson(`${AI_URL}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${AI_KEY}` },
      body: { model: MODEL, messages, max_tokens: 700, temperature: 0.6, stream: false },
    });
    const msg = data?.choices?.[0]?.message;
    return ((msg?.content ?? '').trim() || (msg?.reasoning_content ?? '').trim());
  }

  async function handleChat({ history = [], ownerKey = null, allowOrders = true }) {
    // Модерация до вызова модели: не тратим платный запрос и не отправляем
    // нежелательный текст во внешний сервис. Проверяем только последнюю реплику
    // пользователя, чтобы старая шутка не блокировала весь дальнейший диалог.
    const safeHistory = Array.isArray(history) ? history : [];
    const lastUser = [...safeHistory].reverse().find((m) => m?.role === 'user');
    if (lastUser && isBlockedChatText(lastUser.content)) {
      return { text: CHAT_MODERATION_REPLY, metadata: [] };
    }

    // Живые котировки подмешиваем только для вопросов о цене/компании. Модель
    // получает готовые числа T-Invest, а не выдумывает их из общих знаний.
    const marketSnapshots = await resolveMarketSnapshots({
      invest,
      history: safeHistory,
      text: lastUser?.content || '',
    });
    const marketContext = formatMarketContext(marketSnapshots);
    const marketReply = formatMarketReply(marketSnapshots);

    if (!AI_KEY || AI_KEY.startsWith('your-')) {
      return {
        text: marketReply || 'ИИ временно недоступен (нет ключей на сервере). Попробуй позже.',
        metadata: [],
      };
    }
    let raw;
    try { raw = await askAI(safeHistory, marketContext); }
    catch (e) {
      return {
        text: marketReply || `Не получилось получить ответ ассистента (${e.message.slice(0, 80)}). Попробуй ещё раз.`,
        metadata: [],
      };
    }

    // Модель тоже может сорваться в нежелательное — отдаём тот же нейтральный
    // ответ и не показываем никакие заявки из такого сообщения.
    if (isBlockedChatText(raw)) {
      return { text: CHAT_MODERATION_REPLY, metadata: [] };
    }

    const { text: cleanText, metadata: intents } = splitTradeMarkers(raw);
    const explicitTrade = EXPLICIT_TRADE_RE.test(normalizeChatText(lastUser?.content));

    // Маркер без явной просьбы «купи/продай/оформи» игнорируем: вопрос о цене
    // не должен неожиданно превращаться в заявку.
    if (!intents.length || !explicitTrade) {
      return { text: cleanText || marketReply || CHAT_GREETING, metadata: [] };
    }

    if (!allowOrders) {
      return {
        text: `${cleanText ? `${cleanText}\n\n` : ''}Чтобы оформить заявку, сначала сдай экзамен по акции в её карточке.`,
        metadata: [],
      };
    }

    const prepared = [];
    const notes = [];
    for (const intent of intents.slice(0, 5)) {
      let share, lots, shares, action;
      try {
        share = await invest.resolveTradeableShare(intent.ticker);
        if (intent.shares != null) {
          shares = sanitizeShares(intent.shares);
          lots = 0;
        } else {
          lots = sanitizeLots(intent.lots ?? 1);
          shares = null;
        }
        action = intent.action === 'sell' ? 'sell' : 'buy';
      } catch (e) {
        if (e.message === 'TICKER_NOT_ALLOWED') notes.push(`Бумаги ${String(intent.ticker).toUpperCase()} нет в списке торгуемых.`);
        else notes.push('Не понял, о какой бумаге речь — уточни тикер.');
        continue;
      }
      let quote;
      try { quote = await invest.getQuote(share.ticker); }
      catch { notes.push(`Не нашёл инструмент ${share.ticker}.`); continue; }
      if (quote.priceExact == null) { notes.push(`По ${share.ticker} сейчас нет данных по цене.`); continue; }
      // Реальная заявка (id выдаёт сервер) — раньше здесь возвращалась заглушка
      // 'PO-0000', из-за чего подтверждение из чата всегда падало с ORDER_NOT_FOUND.
      if (!orders) { notes.push('Оформление заявок сейчас недоступно.'); continue; }
      let order;
      try {
        order = await orders.prepareOrder({
          ticker: share.ticker,
          ...(shares != null ? { shares } : { lots }),
          direction: action === 'buy' ? 'BUY' : 'SELL',
          ownerKey,
        });
      } catch (e) {
        if (e?.code === 'LOT_TOO_SMALL' || e?.code === 'LOT_NOT_MULTIPLE') notes.push(e.message);
        else notes.push(e?.message === 'NO_PRICE' ? `По ${share.ticker} сейчас нет цены.` : 'Не удалось подготовить заявку.');
        continue;
      }
      prepared.push({
        id: order.id, action, ticker: order.ticker, lots: order.lots,
        lot: order.lot, quantity: order.quantity,
        price: quote.price, priceExact: quote.priceExact, estCost: order.estCost, direction: order.direction,
      });
    }

    if (prepared.length) {
      const list = prepared.map(o => `- **${o.action === 'buy' ? 'Покупка' : 'Продажа'}** ${o.ticker}: ${o.lots} лот(а) (~${o.estCost} ₽)`).join('\n');
      const intro = cleanText ? `${cleanText}\n\n` : '';
      const notePart = notes.length ? `\n\n_${notes.join(' ')}_` : '';
      return {
        text: `${intro}Подготовил заявку на подтверждение:\n${list}${notePart}\n\nПроверь детали и подтверди — решение и ответственность за тобой. Это не индивидуальная инвестиционная рекомендация.`,
        metadata: prepared,
        pending: `${prepared[0].id} ${prepared[0].ticker} ${prepared[0].lots} лот(а)`,
        orderId: prepared[0].id, ticker: prepared[0].ticker, lots: prepared[0].lots,
      };
    }

    const reason = notes.length ? notes.join(' ') : 'Не получилось подготовить заявку.';
    return { text: `${cleanText ? cleanText + '\n\n' : ''}${reason}`, metadata: [] };
  }

  return { handleChat };
}