import { toQ, fromQ } from './utils.mjs';
import { deriveScheduleStatus, fallbackMarketStatus } from './market.mjs';

export function createInvest({ httpsJson, config }) {
  // Два независимых контура T-Invest:
  // - sandbox — песочница: SandboxService (счёт, заявки, пополнение) и
  //   рыночные данные для режима «Песочница»;
  // - real — боевой рынок: MarketDataService/InstrumentsService для режима
  //   «Реальный счёт».
  // Контур выбирается ЯВНО на каждом рыночном вызове (`source`). По умолчанию
  // используется песочница: так заявки и игровая экономика не могут случайно
  // уйти в боевой контур.
  const SANDBOX_URL = config.SANDBOX_URL || config.INVEST_URL;
  const SANDBOX_TOKEN = config.SANDBOX_TOKEN || config.INVEST_TOKEN;
  const MARKET_URL = config.MARKET_URL || SANDBOX_URL;
  const MARKET_TOKEN = config.MARKET_TOKEN || SANDBOX_TOKEN;
  const APP_NAME = config.APP_NAME;
  const MARKET_APP_NAME = config.MARKET_APP_NAME || APP_NAME;
  const CONTRACT = config.CONTRACT;
  const REAL_MARKET_SOURCE = config.MARKET_SOURCE
    || (MARKET_URL === SANDBOX_URL ? 'sandbox' : 'real');
  const REAL_MARKET_READY = REAL_MARKET_SOURCE !== 'sandbox'
    && Boolean(MARKET_URL && MARKET_TOKEN);

  /** Куда идти за рыночными данными: sandbox (по умолчанию) или real. */
  function resolveMarket(source = 'sandbox') {
    if (source === 'real' && REAL_MARKET_READY) {
      return {
        key: 'real',
        source: REAL_MARKET_SOURCE,
        url: MARKET_URL,
        token: MARKET_TOKEN,
        appName: MARKET_APP_NAME,
      };
    }
    return {
      key: 'sandbox',
      source: 'sandbox',
      url: SANDBOX_URL,
      token: SANDBOX_TOKEN,
      appName: APP_NAME,
    };
  }

  /** Подпись источника для UI: real/custom/sandbox. */
  const marketSourceFor = (source = 'sandbox') => resolveMarket(source).source;
  // Старое поле оставлено для health/логов; рыночные ручки используют
  // marketSourceFor(), потому что источник теперь зависит от режима.
  const marketSource = REAL_MARKET_SOURCE;
  const CANDLE_INTERVALS = new Set([
    'CANDLE_INTERVAL_1_MIN',
    'CANDLE_INTERVAL_5_MIN',
    'CANDLE_INTERVAL_15_MIN',
    'CANDLE_INTERVAL_HOUR',
    'CANDLE_INTERVAL_DAY',
    'CANDLE_INTERVAL_WEEK',
    'CANDLE_INTERVAL_MONTH',
  ]);

  const request = (baseUrl, token, appName, method, body = {}) =>
    httpsJson(`${baseUrl}/${CONTRACT}.${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'x-app-name': appName },
      body,
    });

  // Оставлено именем investCall для заявок: orders.mjs должен ходить только
  // в песочницу и не может случайно отправить сделку в боевой контур.
  const investCall = (method, body = {}) =>
    request(SANDBOX_URL, SANDBOX_TOKEN, APP_NAME, method, body);
  const marketCall = (method, body = {}, source = 'sandbox') => {
    const target = resolveMarket(source);
    return request(target.url, target.token, target.appName, method, body);
  };

  const sharesCache = new Map();
  const quotesCache = new Map();
  // ETF — не акции: InstrumentsService/ShareBy для них отвечает 404, хотя
  // MarketDataService/GetCandles по их UID работает. Держим отдельный
  // справочник и общий кэш разрешённых тикеров. Ключи кэшей включают контур:
  // sandbox и real не должны перетирать данные друг друга.
  const marketInstrumentsCache = new Map();
  const allEtfsCache = new Map();
  // Риск считаем отдельно от цены: 90 дней свечей на каждый тикер в одном
  // запросе каталога не помещаются в лимит Vercel. Кэш — 6 часов.
  const riskCache = new Map();
  const allSharesCache = new Map();
  const SHARE_TTL_MS = 6 * 60 * 60 * 1000;
  const RISK_TTL_MS = 6 * 60 * 60 * 1000;
  // Статус MOEX нужен всем экранам. Кэшируем на 2 минуты, чтобы Layout и
  // «Рынок» не дёргали расписание на каждый переход.
  const marketStatusCache = new Map();
  const MARKET_STATUS_TTL_MS = 2 * 60 * 1000;
  const cacheKey = (source, ticker) => `${resolveMarket(source).key}:${String(ticker || '').toUpperCase()}`;
  // accountId персональной песочницы на каждого пользователя (ключ — userKey).
  // Раньше была ОДНА глобальная переменная → все юзеры делили один счёт. Теперь — у каждого свой.
  const accountByUser = new Map();
  const FIXED_ACCOUNT_ID = config.ENV.TINVEST_SANDBOX_ACCOUNT_ID || null;

  /** Приводит инструмент из любого справочника к единому виду. */
  function normalizeMarketInstrument(i, instrumentType) {
    return {
      ticker: String(i.ticker || '').toUpperCase(),
      name: i.name || i.ticker || '',
      uid: i.uid || null,
      figi: i.figi || null,
      lot: Number(i.lot || 1),
      classCode: i.classCode || null,
      currency: i.currency || 'rub',
      brand: i.brand || null,
      instrumentType: i.instrumentType || instrumentType,
      apiTradeAvailableFlag: i.apiTradeAvailableFlag !== false,
    };
  }

  async function getAllShares({ source = 'sandbox' } = {}) {
    const target = resolveMarket(source);
    const cached = allSharesCache.get(target.key);
    if (cached?.list.length && Date.now() - cached.at < SHARE_TTL_MS) {
      return cached.list;
    }
    const data = await marketCall('InstrumentsService/Shares', { instrumentStatus: 'INSTRUMENT_STATUS_BASE' }, target.key);
    const raw = data?.instruments || [];
    const byTicker = new Map();
    for (const i of raw) {
      if (!i.ticker) continue;
      const key = i.ticker.toUpperCase();
      const item = normalizeMarketInstrument(i, 'share');
      const prev = byTicker.get(key);
      if (!prev || (item.classCode === 'TQBR' && prev.classCode !== 'TQBR')) byTicker.set(key, item);
    }
    const list = [...byTicker.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
    allSharesCache.set(target.key, { at: Date.now(), list });
    return list;
  }

  async function getAllEtfs({ source = 'sandbox' } = {}) {
    const target = resolveMarket(source);
    const cached = allEtfsCache.get(target.key);
    if (cached?.list.length && Date.now() - cached.at < SHARE_TTL_MS) {
      return cached.list;
    }
    const data = await marketCall('InstrumentsService/Etfs', { instrumentStatus: 'INSTRUMENT_STATUS_BASE' }, target.key);
    const list = (data?.instruments || [])
      .filter((i) => i?.ticker)
      .map((i) => normalizeMarketInstrument(i, 'etf'));
    allEtfsCache.set(target.key, { at: Date.now(), list });
    return list;
  }

  async function getShare(ticker, { source = 'sandbox' } = {}) {
    const key = String(ticker || '').toUpperCase();
    const target = resolveMarket(source);
    const cacheId = cacheKey(target.key, key);
    const cached = sharesCache.get(cacheId);
    if (cached && Date.now() - cached.at < SHARE_TTL_MS) return cached.share;
    try {
      const all = await getAllShares({ source: target.key });
      const found = all.find(s => s.ticker === key);
      if (found) {
        sharesCache.set(cacheId, { at: Date.now(), share: found });
        return found;
      }
    } catch { /* ниже — точечный запрос */ }
    const data = await marketCall('InstrumentsService/ShareBy', { idType: 'INSTRUMENT_ID_TYPE_TICKER', classCode: 'TQBR', id: key }, target.key);
    const inst = data?.instrument;
    if (!inst) throw new Error(`INSTRUMENT_NOT_FOUND: ${key}`);
    const share = normalizeMarketInstrument(inst, 'share');
    sharesCache.set(cacheId, { at: Date.now(), share });
    return share;
  }

  /**
   * Резолв любого торгуемого инструмента по тикеру: акции и ETF.
   * Для карточек реального портфеля этого достаточно; заявки по-прежнему
   * проверяются отдельно через resolveTradeableShare (только акции).
   */
  async function getMarketInstrument(ticker, { source = 'sandbox' } = {}) {
    const key = String(ticker || '').toUpperCase();
    if (!key) throw new Error('BAD_TICKER');
    const target = resolveMarket(source);
    const cacheId = cacheKey(target.key, key);
    const cached = marketInstrumentsCache.get(cacheId);
    if (cached && Date.now() - cached.at < SHARE_TTL_MS) return cached.instrument;

    const all = await getAllShares({ source: target.key });
    let found = all.find(s => s.ticker === key);
    let instrumentType = 'share';
    if (!found) {
      try {
        const etfs = await getAllEtfs({ source: target.key });
        found = etfs.find(s => s.ticker === key);
        instrumentType = 'etf';
      } catch { /* нет списка ETF — попробуем точечный EtfBy ниже */ }
    }
    // Точечные запросы — если бумага ещё не попала в кэш списка.
    if (!found) {
      try {
        const data = await marketCall('InstrumentsService/ShareBy', {
          idType: 'INSTRUMENT_ID_TYPE_TICKER', classCode: 'TQBR', id: key,
        }, target.key);
        if (data?.instrument) {
          found = normalizeMarketInstrument(data.instrument, 'share');
          instrumentType = 'share';
        }
      } catch { /* не акция — проверим ETF ниже */ }
    }
    if (!found) {
      try {
        const data = await marketCall('InstrumentsService/EtfBy', {
          idType: 'INSTRUMENT_ID_TYPE_TICKER', classCode: 'TQBR', id: key,
        }, target.key);
        if (data?.instrument) {
          found = normalizeMarketInstrument(data.instrument, 'etf');
          instrumentType = 'etf';
        }
      } catch { /* инструмента нет ни в одном справочнике */ }
    }
    if (!found) throw new Error(`INSTRUMENT_NOT_FOUND: ${key}`);
    found.instrumentType = found.instrumentType || instrumentType;
    marketInstrumentsCache.set(cacheId, { at: Date.now(), instrument: found });
    return found;
  }

  async function getLastPrice(instrumentId, { source = 'sandbox' } = {}) {
    const data = await marketCall('MarketDataService/GetLastPrices', { instrumentId: [instrumentId] }, source);
    return fromQ(data?.lastPrices?.[0]?.price);
  }

  async function computeRisk(instrumentId, { source = 'sandbox' } = {}) {
    try {
      const to = new Date();
      const from = new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
      const data = await marketCall('MarketDataService/GetCandles', { instrumentId, from: from.toISOString(), to: to.toISOString(), interval: 'CANDLE_INTERVAL_DAY' }, source);
      const candles = data?.candles || [];
      if (candles.length < 10) return { riskLevel: null, volatility: null, maxDrawdown: null, riskNote: 'нет данных для оценки' };
      const closes = candles.map(c => fromQ(c.close));
      const rets = [];
      for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0) rets.push((closes[i] - closes[i - 1]) / closes[i - 1]);
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
      const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
      const annualVol = Math.sqrt(variance) * Math.sqrt(252) * 100;
      let peak = closes[0]; let maxDd = 0;
      for (const c of closes) { if (c > peak) peak = c; const dd = ((peak - c) / peak) * 100; if (dd > maxDd) maxDd = dd; }
      let riskLevel = 'Высокий';
      if (annualVol < 25 && maxDd < 20) riskLevel = 'Низкий';
      else if (annualVol < 45 && maxDd < 35) riskLevel = 'Умеренный';
      return { riskLevel, volatility: Number(annualVol.toFixed(1)), maxDrawdown: Number(maxDd.toFixed(1)), riskNote: 'Расчётная оценка по истории за 90 дней. Не является ИИР.' };
    } catch (e) {
      return { riskLevel: null, volatility: null, maxDrawdown: null, riskNote: `оценка недоступна: ${e.message}` };
    }
  }

  async function getRisk(ticker, { source = 'sandbox' } = {}) {
    const key = ticker.toUpperCase();
    const cacheId = cacheKey(source, key);
    const cached = riskCache.get(cacheId);
    if (cached && Date.now() - cached.at < RISK_TTL_MS) return cached.data;
    const instrument = await getMarketInstrument(key, { source });
    const data = await computeRisk(instrument.uid || instrument.figi, { source });
    riskCache.set(cacheId, { at: Date.now(), data });
    return data;
  }

  /**
   * Статус торгов MOEX. Сначала спрашиваем расписание у T-Invest; при любой
   * ошибке отдаём ориентировочный статус (source='fallback'), а не «Онлайн».
   */
  async function getMarketStatus({ source = 'sandbox' } = {}) {
    const target = resolveMarket(source);
    const cached = marketStatusCache.get(target.key);
    if (cached?.data && Date.now() - cached.at < MARKET_STATUS_TTL_MS) {
      return cached.data;
    }
    const now = new Date();
    try {
      // T-Invest: метод называется TradingSchedules (без Get), а from не может
      // быть раньше текущей даты. Берём сегодня и неделю вперёд.
      const to = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000);
      const schedule = await marketCall('InstrumentsService/TradingSchedules', {
        exchange: 'MOEX', from: now.toISOString(), to: to.toISOString(),
      }, target.key);
      const data = deriveScheduleStatus(schedule, now);
      if (data) {
        marketStatusCache.set(target.key, { at: Date.now(), data });
        return data;
      }
    } catch { /* ниже — честный fallback */ }
    const data = fallbackMarketStatus(now);
    marketStatusCache.set(target.key, { at: Date.now(), data });
    return data;
  }

  async function getQuote(ticker, { source = 'sandbox' } = {}) {
    const key = ticker.toUpperCase();
    const target = resolveMarket(source);
    const cacheId = cacheKey(target.key, key);
    const cached = quotesCache.get(cacheId);
    if (cached && Date.now() - cached.at < 15000) return cached.data;
    const instrument = await getMarketInstrument(key, { source: target.key });
    const instrumentId = instrument.uid || instrument.figi;
    let price = null;
    try { price = await getLastPrice(instrumentId, { source: target.key }); } catch { price = null; }
    let change = null;
    try {
      const now = new Date(); const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
      const d = await marketCall('MarketDataService/GetCandles', { instrumentId, from: startOfDay.toISOString(), to: now.toISOString(), interval: 'CANDLE_INTERVAL_DAY' }, target.key);
      const open = d?.candles?.[0] ? fromQ(d.candles[0].open) : null;
      if (price != null && open) change = Number((((price - open) / open) * 100).toFixed(2));
    } catch { change = null; }
    // Риск НЕ считаем синхронно с ценой: он догружается отдельной ручкой и
    // кэшируется на 6 часов. Если оценки ещё нет — честный null, не «Умеренный».
    const riskCached = riskCache.get(cacheId);
    const risk = riskCached && Date.now() - riskCached.at < RISK_TTL_MS
      ? riskCached.data
      : { riskLevel: null, volatility: null, maxDrawdown: null, riskNote: null };
    const quote = {
      ticker: instrument.ticker, name: instrument.name,
      price: price != null ? Math.round(price) : null, priceExact: price,
      change, lot: instrument.lot, instrumentType: instrument.instrumentType,
      marketSource: target.source, ...risk,
    };
    quotesCache.set(cacheId, { at: Date.now(), data: quote });
    return quote;
  }

  async function listSandboxAccounts() {
    const data = await investCall('SandboxService/GetSandboxAccounts', {});
    return (data?.accounts || []).filter(a => a.status === 'ACCOUNT_STATUS_OPEN');
  }

  async function getRubBalance(accountId) {
    try {
      const data = await investCall('SandboxService/GetSandboxWithdrawLimits', { accountId });
      const rub = (data?.money || []).find(m => m.currency === 'rub');
      return rub ? fromQ(rub) : 0;
    } catch { return 0; }
  }

  // Разовое пополнение при СОЗДАНИИ счёта. Дальше деньги приходят только через
  // /api/deposit (единый журнал + дневной лимит). Автопополнения нет ни для
  // персонального, ни для фиксированного счёта: иначе баланс можно наращивать
  // бесконечно, просто обнуляя его.
  const OPEN_GRANT_RUB = Number(config.SANDBOX_OPEN_GRANT_RUB ?? config.ENV.SANDBOX_OPEN_GRANT_RUB ?? 100000);

    // Открывает (или возвращает уже открытый) ПЕРСОНАЛЬНЫЙ счёт песочницы для userKey.
  // Ключ userKey = id пользователя (или стабильный clientId для анонимов).
  // existingAccountId — счёт, уже сохранённый в user_state/sandbox_accounts:
  // после cold start его нельзя терять и создавать новый с грантом.
  async function openSandbox(userKey = 'anon', existingAccountId = null, { allowFixed = true } = {}) {
    if (existingAccountId) {
      accountByUser.set(userKey, existingAccountId);
      return existingAccountId;
    }
    // Если в env зафиксирован один счёт — используем его (демо-режим).
    // Пополнения здесь больше нет: фиксированный счёт тоже не «печатает» деньги.
    // allowFixed=false — запасной путь, когда общий счёт уже занят другим ключом.
    if (allowFixed && FIXED_ACCOUNT_ID) {
      accountByUser.set(userKey, FIXED_ACCOUNT_ID);
      return FIXED_ACCOUNT_ID;
    }
    const cached = accountByUser.get(userKey);
    if (cached && (allowFixed || cached !== FIXED_ACCOUNT_ID)) return cached;
    // Новый пользователь → свой собственный счёт песочницы + разовый стартовый грант.
    const data = await investCall('SandboxService/OpenSandboxAccount', {});
    const accountId = data?.accountId;
    if (!accountId) throw new Error('SANDBOX_ACCOUNT_NOT_CREATED');
    accountByUser.set(userKey, accountId);
    if (OPEN_GRANT_RUB > 0) {
      try {
        await investCall('SandboxService/SandboxPayIn', { accountId, amount: { currency: 'rub', units: String(Math.round(OPEN_GRANT_RUB)), nano: 0 } });
      } catch (e) {
        console.warn('[invest] open grant failed:', e.message);
      }
    }
    return accountId;
  }

  async function sandboxPayIn(accountId, rub) {
    const amount = Number(rub) || 0;
    if (amount <= 0) throw new Error('BAD_AMOUNT');
    await investCall('SandboxService/SandboxPayIn', { accountId, amount: toQ(amount) });
    return { ok: true };
  }

  async function getPortfolio(accountId) {
    const p = await investCall('SandboxService/GetSandboxPortfolio', { accountId, currency: 'rub' });
    return {
      accountId,
      totalAmountShares: fromQ(p?.totalAmountShares),
      positions: (p?.positions || []).map(pos => ({
        instrumentUid: pos.instrumentUid, figi: pos.figi,
        quantity: Number(pos.quantity?.units || 0),
        currentPrice: fromQ(pos.currentPrice),
      })),
    };
  }

  async function resolveTradeableShare(ticker) {
    const clean = ticker.toUpperCase();
    const all = await getAllShares();
    const found = all.find(s => s.ticker === clean);
    // Не торгуемая через API бумага не должна уходить в песочницу: брокер
    // отклонит заявку уже после списания игровых денег.
    if (!found || found.apiTradeAvailableFlag === false) throw new Error('TICKER_NOT_ALLOWED');
    return found;
  }

  /**
   * Свечи по тикеру или напрямую по UID/FIGI.
   * instrumentId приходит из реального портфеля: для ETF/фондов это надёжнее
   * тикера, а также исключает лишний запрос справочника.
   */
  async function getCandles(ticker, from, to, interval = 'CANDLE_INTERVAL_DAY', instrumentId = null, { source = 'sandbox' } = {}) {
    const target = resolveMarket(source);
    let id = instrumentId ? String(instrumentId).trim() : null;
    if (!id) {
      const instrument = await getMarketInstrument(ticker, { source: target.key });
      id = instrument.uid || instrument.figi;
    }
    if (!id) throw new Error('INSTRUMENT_NOT_FOUND');
    const fromDate = from ? new Date(from) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const toDate = to ? new Date(to) : new Date();
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || fromDate >= toDate) {
      throw new Error('BAD_CANDLE_PERIOD');
    }
    const safeInterval = CANDLE_INTERVALS.has(interval) ? interval : 'CANDLE_INTERVAL_DAY';
    const data = await marketCall('MarketDataService/GetCandles', {
      instrumentId: id,
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      interval: safeInterval,
    }, target.key);
    return (data?.candles || []).map(c => ({
      time: c.time,
      open: fromQ(c.open),
      high: fromQ(c.high),
      low: fromQ(c.low),
      close: fromQ(c.close),
    }));
  }

  async function getBrand(ticker, { source = 'sandbox' } = {}) {
    const target = resolveMarket(source);
    const instrument = await getMarketInstrument(ticker, { source: target.key });
    const brandUid = instrument.brand?.uid;
    if (!brandUid) return null;
    const data = await marketCall('InstrumentsService/GetBrandBy', { id: brandUid }, target.key);
    return data?.brand || null;
  }

  // Фильтруем акции, у которых нет цены или торговля недоступна
  async function getTradableShares({ source = 'sandbox' } = {}) {
    const all = await getAllShares({ source });
    // В T-Invest API есть флаг apiTradeAvailableFlag
    return all.filter(s => s.apiTradeAvailableFlag !== false);
  }

  return {
    investCall, marketCall, getAllShares, getAllEtfs, getShare, getMarketInstrument,
    getLastPrice, computeRisk, getRisk, getQuote,
    getMarketStatus,
    listSandboxAccounts, getRubBalance, openSandbox,
    sandboxPayIn, getPortfolio, resolveTradeableShare, getCandles, getBrand,
    getTradableShares, fixedAccountId: FIXED_ACCOUNT_ID,
    marketSource, marketSourceFor, realMarketReady: REAL_MARKET_READY,
  };
}
