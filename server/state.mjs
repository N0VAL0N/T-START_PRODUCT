// ===== Серверная модель состояния пользователя =====
// Явно разделяем, что клиент может менять сам, а что считает ТОЛЬКО сервер.
// Раньше клиент присылал в PUT /api/state весь профиль (balance, portfolio,
// unlockedOutfits) — то есть мог «нарисовать» себе баланс и права на наряды.
//
// Здесь чистые функции без БД: их удобно переиспользовать и проверять отдельно.

import { apiError } from './errors.mjs';

export const START_BALANCE = 1000;      // стартовый капитал нового профиля
export const MAX_ANALYTICS = 50;        // столько последних событий храним
export const MAX_HOLDING_ROWS = 500;    // предохранитель по числу строк портфеля
export const MAX_SHARES_PER_TRADE = 500;
// Приветственный бонус за первый урок. Сумму задаёт СЕРВЕР: клиент не может попросить больше.
export const QUEST_REWARD = 1000;

// Комиссия брокера не показывается отдельной строкой: она уже «внутри» цены
// продажи, как расходы в готовой сумме сделки. Ставка — 0,3% (тариф «Инвестор»).
// Покупка идёт по рыночной цене, продажа — по цене за вычетом этого расхода.
export const SELL_SPREAD_RATE = 0.003;

/** Деньги храним в рублях с копейками, без промежуточного округления до рубля. */
export function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/** Цена исполнения продажи: рыночная цена с уже включёнными расходами. */
export function sellExecutionPrice(marketPrice) {
  const p = roundMoney(marketPrice);
  if (!Number.isFinite(p) || p <= 0) return 0;
  // Не поднимаем цену до 1 ₽: на бумагах дешевле рубля это создавало
  // прибыль из воздуха. Если после спреда получается 0 — сделка невозможна.
  return roundMoney(p * (1 - SELL_SPREAD_RATE));
}

// Поля, которые клиент присылает сам: прогресс, настройки, локальная аналитика.
// Экономики (деньги, портфель, права на наряды) здесь НЕТ.
export const CLIENT_STATE_KEYS = [
  'name', 'bio', 'avatar',
  'chaptersDone', 'achievements', 'champion', 'daysStreak', 'lastStreakDate',
  'goal', 'goalSum', 'activeOutfit',
  'friendInvites', 'analytics',
];

// Поля, которыми распоряжается только сервер (сделки/пополнения/песочница,
// экзамен после проверки ответов, режим счёта, место в турнире).
// Попытка прислать их в PUT /api/state → 403 FORBIDDEN_FIELD.
export const SERVER_STATE_KEYS = [
  'balance', 'portfolio', 'portfolioStocks', 'deals', 'profitability',
  'realizedPnl', 'investedTotal', 'depositedTotal', 'unlockedOutfits',
  'sandboxAccountId', 'examPassed', 'accountMode', 'cardMask', 'tournamentBestPlace',
];

// Правила нарядов — зеркало src/data/outfits.js.
// Тот модуль использует import.meta.env.BASE_URL и не может быть импортирован
// сервером, поэтому правила продублированы здесь (менять синхронно!).
const OUTFIT_RULES = [
  { id: 'default', type: 'always' },
  { id: 'hero', type: 'chapter', chapterId: 1 },
  { id: 'trader', type: 'deals', min: 1 },
  { id: 'winter', type: 'portfolio', min: 500 },
  { id: 'smart', type: 'chaptersCount', min: 3 },
];
export const OUTFIT_IDS = OUTFIT_RULES.map((r) => r.id);

// ---------- примитивы валидации ----------
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const int = (v, min, max, def = 0) => {
  const n = Math.floor(num(v));
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};
const str = (v, max, def = '') => (typeof v === 'string' ? v.trim().slice(0, max) : def);

/** Обрезает и нормализует список событий аналитики. */
export function capAnalytics(list, limit = MAX_ANALYTICS) {
  if (!Array.isArray(list)) return [];
  const clean = list
    .filter((e) => e && typeof e === 'object')
    .map((e) => ({ time: str(e.time, 24), event: str(e.event, 200) }))
    .filter((e) => e.event);
  return clean.length > limit ? clean.slice(-limit) : clean;
}

/** Сколько штук бумаги ticker в портфеле (учитывая qty; старые записи = 1 шт). */
export function holdingQty(stocks, ticker) {
  const t = String(ticker || '').toUpperCase();
  return (Array.isArray(stocks) ? stocks : []).reduce(
    (n, s) => (String(s?.ticker || '').toUpperCase() === t ? n + Math.max(1, Math.floor(num(s?.qty) || 1)) : n),
    0,
  );
}

/** Заработан ли наряд по правилу (данные уже нормализованы). */
function outfitEarned(rule, d) {
  switch (rule.type) {
    case 'always':
      return true;
    case 'chapter':
      return Array.isArray(d.chaptersDone) && d.chaptersDone.includes(rule.chapterId);
    case 'chaptersCount':
      return (Array.isArray(d.chaptersDone) ? d.chaptersDone.length : 0) >= rule.min;
    case 'deals':
      return num(d.deals) >= rule.min;
    case 'portfolio':
      return num(d.portfolio) >= rule.min;
    case 'tournamentWin':
      return Number(d.tournamentBestPlace) === 1;
    default:
      return false;
  }
}

/**
 * Полный список открытых нарядов: ранее выданные сервером + заработанные сейчас.
 * Клиентский unlockedOutfits не может «добавить» наряд — неизвестные id отбрасываются.
 */
export function deriveOutfits(data) {
  const d = data || {};
  const set = new Set(['default']);
  const stored = Array.isArray(d.unlockedOutfits) ? d.unlockedOutfits : [];
  for (const id of stored) if (OUTFIT_IDS.includes(id)) set.add(id);
  for (const rule of OUTFIT_RULES) if (outfitEarned(rule, d)) set.add(rule.id);
  return [...set];
}

/** Безопасный data-URL аватара: только изображения и ограниченный размер. */
export function sanitizeAvatar(value) {
  if (typeof value !== 'string' || !value) return null;
  if (value.length > 120_000) return null;
  return /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null;
}

/** Санитайзер клиентских полей (типы, диапазоны, лимиты размеров). */
export function sanitizeClientPatch(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;

  // Публичный профиль: имя и описание видны на экране, аватар — сжатая картинка.
  if ('name' in input) out.name = str(input.name, 40) || 'Инвестор';
  if ('bio' in input) out.bio = str(input.bio, 240);
  if ('avatar' in input) out.avatar = sanitizeAvatar(input.avatar);
  if ('chaptersDone' in input) {
    const ids = (Array.isArray(input.chaptersDone) ? input.chaptersDone : [])
      .map((v) => int(v, -1, 999, -1))
      .filter((v) => v >= 0);
    out.chaptersDone = [...new Set(ids)].slice(0, 200);
  }
  if ('achievements' in input) {
    out.achievements = (Array.isArray(input.achievements) ? input.achievements : [])
      .map((v) => str(v, 64))
      .filter(Boolean)
      .slice(0, 100);
  }
  if ('champion' in input) out.champion = input.champion === true;
  if ('daysStreak' in input) out.daysStreak = int(input.daysStreak, 0, 100000);
  if ('lastStreakDate' in input) {
    const v = String(input.lastStreakDate ?? '');
    out.lastStreakDate = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  }
  if ('goal' in input) out.goal = str(input.goal, 120) || 'Накопить на мечту';
  if ('goalSum' in input) out.goalSum = Math.min(1e9, Math.max(0, Math.round(num(input.goalSum))));
  if ('activeOutfit' in input) out.activeOutfit = str(input.activeOutfit, 32) || 'default';
  if ('friendInvites' in input) {
    out.friendInvites = (Array.isArray(input.friendInvites) ? input.friendInvites : [])
      .slice(0, 200)
      .map((f) => (typeof f === 'string'
        ? { name: str(f, 40) }
        : { name: str(f?.name, 40), joinedAt: int(f?.joinedAt, 0, 4e12) }))
      .filter((f) => f.name);
  }
  if ('analytics' in input) out.analytics = capAnalytics(input.analytics);

  return out;
}

/**
 * Делит присланный клиентом патч на разрешённые и «серверные» (запрещённые) поля.
 * @returns {{ allowed: object, forbidden: string[] }}
 */
export function splitPatch(input) {
  const forbidden = [];
  if (!input || typeof input !== 'object') return { allowed: {}, forbidden };
  for (const key of Object.keys(input)) {
    if (SERVER_STATE_KEYS.includes(key)) forbidden.push(key);
  }
  const clientOnly = {};
  for (const key of CLIENT_STATE_KEYS) if (key in input) clientOnly[key] = input[key];
  return { allowed: sanitizeClientPatch(clientOnly), forbidden };
}

/**
 * Нормализует экономическую часть состояния.
 * Единая модель портфеля: одна запись = { ticker, name, price (цена покупки за шт), qty }.
 * Старые записи без qty трактуются как 1 шт.
 */
export function normalizeEconomy(data) {
  const d = data || {};
  const stocks = (Array.isArray(d.portfolioStocks) ? d.portfolioStocks : [])
    .slice(0, MAX_HOLDING_ROWS)
    .map((s) => {
      const ticker = str(s?.ticker, 10).toUpperCase();
      return {
        ticker,
        name: str(s?.name, 80) || ticker,
        price: Math.max(0, roundMoney(s?.price)),
        qty: int(s?.qty, 1, 1e6, 1),
      };
    })
    .filter((s) => /^[A-Z]{1,10}$/.test(s.ticker));

  const portfolio = roundMoney(stocks.reduce((sum, s) => sum + s.price * s.qty, 0));
  // Старое значение не «поднимаем» до portfolio: Math.max мог раздувать
  // себестоимость на копейках округления. Если поля нет — берём portfolio.
  const investedTotal = d.investedTotal == null
    ? portfolio
    : Math.max(0, roundMoney(d.investedTotal));
  const realizedPnl = roundMoney(d.realizedPnl);
  // Сумма пополнений (стартовый капитал + /api/deposit) — знаменатель доходности.
  // Сделками она не меняется, поэтому после полной продажи позиций метрика
  // не обнуляется, в отличие от расчёта от investedTotal.
  const depositedTotal = Math.max(0, roundMoney(d.depositedTotal));
  // У старых профилей поля depositedTotal нет — считаем как раньше, от себестоимости.
  const profitBase = depositedTotal > 0 ? depositedTotal : investedTotal;

  return {
    ...d,
    balance: d.balance == null ? START_BALANCE : Math.max(0, roundMoney(d.balance)),
    portfolioStocks: stocks,
    portfolio,
    deals: Math.max(0, Math.floor(num(d.deals))),
    investedTotal,
    realizedPnl,
    depositedTotal,
    // доходность = реализованный результат к сумме пополнений (в %)
    profitability: profitBase > 0 ? Number(((realizedPnl / profitBase) * 100).toFixed(2)) : 0,
    analytics: capAnalytics(d.analytics),
    unlockedOutfits: deriveOutfits(d),
  };
}

/** Экономический срез состояния — то, что сервер возвращает клиенту после сделки. */
export function pickEconomy(data) {
  const d = data || {};
  return {
    balance: roundMoney(d.balance),
    portfolio: roundMoney(d.portfolio),
    portfolioStocks: Array.isArray(d.portfolioStocks) ? d.portfolioStocks : [],
    deals: Math.max(0, Math.floor(num(d.deals))),
    profitability: num(d.profitability),
    realizedPnl: roundMoney(d.realizedPnl),
    investedTotal: roundMoney(d.investedTotal),
    depositedTotal: Math.max(0, roundMoney(d.depositedTotal)),
    unlockedOutfits: deriveOutfits(d),
  };
}

/**
 * Применяет сделку к экономической части состояния.
 * Чистая функция (ни БД, ни сети) — поэтому её удобно проверять юнит-тестами,
 * а вызывающий код держит только транзакцию.
 * @param {object} data состояние из user_state (может быть старым/неполным)
 * @param {{ticker: string, side: 'buy'|'sell', qty: number, price: number, name?: string}} trade
 * @returns {object} новое нормализованное состояние
 */
export function applyTradeToState(data, { ticker, side, qty, price, name = '' } = {}) {
  const t = String(ticker || '').trim().toUpperCase();
  if (!/^[A-Z]{1,10}$/.test(t)) throw apiError('BAD_TICKER', 'Неизвестный тикер.');
  const q = Math.floor(Number(qty));
  if (!Number.isFinite(q) || q < 1 || q > MAX_SHARES_PER_TRADE) {
    throw apiError('BAD_QTY', `Количество — целое от 1 до ${MAX_SHARES_PER_TRADE} шт.`);
  }
  const p = roundMoney(price);
  if (!Number.isFinite(p) || p <= 0) {
    throw apiError('NO_PRICE', `Нет актуальной цены по ${t}. Попробуй позже.`);
  }
  if (side !== 'buy' && side !== 'sell') throw apiError('BAD_SIDE', 'side: buy или sell.');

  const state = normalizeEconomy(data);
  const stocks = [...state.portfolioStocks];
  const idx = stocks.findIndex((x) => x.ticker === t);
  const cost = roundMoney(p * q);

  if (side === 'buy') {
    if (state.balance < cost) {
      throw apiError('INSUFFICIENT_FUNDS', `Не хватает ${roundMoney(cost - state.balance)} ₽.`, 400, {
        body: { cost, balance: state.balance, needed: roundMoney(cost - state.balance) },
      });
    }
    if (idx >= 0) {
      const row = stocks[idx];
      const total = row.qty + q;
      // price в строке — средняя цена покупки (себестоимость), не текущая котировка
      row.price = roundMoney((row.price * row.qty + cost) / total);
      row.qty = total;
    } else {
      // Без этой проверки normalizeEconomy молча срезал бы лишние строки:
      // деньги списаны, а бумаги в ответе уже нет.
      if (stocks.length >= MAX_HOLDING_ROWS) {
        throw apiError('PORTFOLIO_FULL', `В портфеле уже ${MAX_HOLDING_ROWS} бумаг — продай что-нибудь.`, 409);
      }
      stocks.push({ ticker: t, name: name || t, price: p, qty: q });
    }
    state.balance = roundMoney(state.balance - cost);
    state.investedTotal = roundMoney(state.investedTotal + cost);
  } else {
    if (idx < 0 || stocks[idx].qty < q) throw apiError('NOT_ENOUGH_SHARES', 'Не хватает бумаг на счёте.');
    const row = stocks[idx];
    state.balance = roundMoney(state.balance + cost);
    state.realizedPnl = roundMoney(state.realizedPnl + cost - row.price * q);
    state.investedTotal = Math.max(0, roundMoney(state.investedTotal - row.price * q));
    row.qty -= q;
    if (row.qty <= 0) stocks.splice(idx, 1);
  }

  state.portfolioStocks = stocks;
  state.deals += 1;
  return normalizeEconomy(state);
}
