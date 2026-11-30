import { toQ, fromQ } from './utils.mjs';
import { deriveScheduleStatus, fallbackMarketStatus } from './market.mjs';

export function createInvest({ httpsJson, config }) {
  const INVEST_URL = config.INVEST_URL;
  const INVEST_TOKEN = config.INVEST_TOKEN;
  const APP_NAME = config.APP_NAME;
  const CONTRACT = config.CONTRACT;

  const investCall = (method, body = {}) =>
    httpsJson(`${INVEST_URL}/${CONTRACT}.${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${INVEST_TOKEN}`, 'x-app-name': APP_NAME },
      body,
    });

    const sharesCache = new Map();
  const quotesCache = new Map();
  // Риск считаем отдельно от цены: 90 дней свечей на каждый тикер в одном
  // запросе каталога не помещаются в лимит Vercel. Кэш — 6 часов.
  const riskCache = new Map();
  let allSharesCache = { at: 0, list: [] };
  const SHARE_TTL_MS = 6 * 60 * 60 * 1000;
  const RISK_TTL_MS = 6 * 60 * 60 * 1000;
  // Статус MOEX нужен всем экранам. Кэшируем на 2 минуты, чтобы Layout и
  // «Рынок» не дёргали расписание на каждый переход.
  let marketStatusCache = { at: 0, data: null };
  const MARKET_STATUS_TTL_MS = 2 * 60 * 1000;
  // accountId персональной песочницы на каждого пользователя (ключ — userKey).
  // Раньше была ОДНА глобальная переменная → все юзеры делили один счёт. Теперь — у каждого свой.
  const accountByUser = new Map();
  const FIXED_ACCOUNT_ID = config.ENV.TINVEST_SANDBOX_ACCOUNT_ID || null;

  async function getAllShares() {
    if (allSharesCache.list.length && Date.now() - allSharesCache.at < 6 * 60 * 60 * 1000) {
      return allSharesCache.list;
    }
    const data = await investCall('InstrumentsService/Shares', { instrumentStatus: 'INSTRUMENT_STATUS_BASE' });
    const raw = data?.instruments || [];
    const byTicker = new Map();
    for (const i of raw) {
      if (!i.ticker) continue;
      if (i.apiTradeAvailableFlag === false) continue;
      const key = i.ticker.toUpperCase();
            const item = {
        ticker: key, name: i.name || key, uid: i.uid, figi: i.figi,
        lot: Number(i.lot || 1), classCode: i.classCode || null, currency: i.currency || 'rub',
        // brand нужен блоку «О компании»: без него GetBrandBy вызывать нечем.
        brand: i.brand || null,
        apiTradeAvailableFlag: i.apiTradeAvailableFlag !== false,
      };
      const prev = byTicker.get(key);
      if (!prev || (item.classCode === 'TQBR' && prev.classCode !== 'TQBR')) byTicker.set(key, item);
    }
    const list = [...byTicker.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
    allSharesCache = { at: Date.now(), list };
    return list;
  }

  async function getShare(ticker) {
    const key = ticker.toUpperCase();
    const cached = sharesCache.get(key);
    if (cached && Date.now() - cached.at < SHARE_TTL_MS) return cached.share;
    try {
      const all = await getAllShares();
      const found = all.find(s => s.ticker === key);
      if (found) {
        sharesCache.set(key, { at: Date.now(), share: found });
        return found;
      }
    } catch {}
    const data = await investCall('InstrumentsService/ShareBy', { idType: 'INSTRUMENT_ID_TYPE_TICKER', classCode: 'TQBR', id: key });
    const inst = data?.instrument;
    if (!inst) throw new Error(`INSTRUMENT_NOT_FOUND: ${key}`);
    const share = {
      ticker: inst.ticker || key, uid: inst.uid, figi: inst.figi,
      lot: Number(inst.lot || 1), name: inst.name || key, classCode: inst.classCode || 'TQBR',
      brand: inst.brand || null,
    };
    sharesCache.set(key, { at: Date.now(), share });
    return share;
  }

  async function getLastPrice(instrumentId) {
    const data = await investCall('MarketDataService/GetLastPrices', { instrumentId: [instrumentId] });
    return fromQ(data?.lastPrices?.[0]?.price);
  }

  async function computeRisk(instrumentId) {
    try {
      const to = new Date();
      const from = new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
      const data = await investCall('MarketDataService/GetCandles', { instrumentId, from: from.toISOString(), to: to.toISOString(), interval: 'CANDLE_INTERVAL_DAY' });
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

  async function getRisk(ticker) {
    const key = ticker.toUpperCase();
    const cached = riskCache.get(key);
    if (cached && Date.now() - cached.at < RISK_TTL_MS) return cached.data;
    const share = await getShare(key);
    const data = await computeRisk(share.uid || share.figi);
    riskCache.set(key, { at: Date.now(), data });
    return data;
  }

  /**
   * Статус торгов MOEX. Сначала спрашиваем расписание у T-Invest; при любой
   * ошибке отдаём ориентировочный статус (source='fallback'), а не «Онлайн».
   */
  async function getMarketStatus() {
    if (marketStatusCache.data && Date.now() - marketStatusCache.at < MARKET_STATUS_TTL_MS) {
      return marketStatusCache.data;
    }
    const now = new Date();
    try {
      // T-Invest: метод называется TradingSchedules (без Get), а from не может
      // быть раньше текущей даты. Берём сегодня и неделю вперёд.
      const to = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000);
      const schedule = await investCall('InstrumentsService/TradingSchedules', {
        exchange: 'MOEX', from: now.toISOString(), to: to.toISOString(),
      });
      const data = deriveScheduleStatus(schedule, now);
      if (data) {
        marketStatusCache = { at: Date.now(), data };
        return data;
      }
    } catch { /* ниже — честный fallback */ }
    const data = fallbackMarketStatus(now);
    marketStatusCache = { at: Date.now(), data };
    return data;
  }

  async function getQuote(ticker) {
    const key = ticker.toUpperCase();
    const cached = quotesCache.get(key);
    if (cached && Date.now() - cached.at < 15000) return cached.data;
    const share = await getShare(key);
    const instrumentId = share.uid || share.figi;
    let price = null;
    try { price = await getLastPrice(instrumentId); } catch { price = null; }
    let change = null;
    try {
      const now = new Date(); const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
      const d = await investCall('MarketDataService/GetCandles', { instrumentId, from: startOfDay.toISOString(), to: now.toISOString(), interval: 'CANDLE_INTERVAL_DAY' });
      const open = d?.candles?.[0] ? fromQ(d.candles[0].open) : null;
      if (price != null && open) change = Number((((price - open) / open) * 100).toFixed(2));
    } catch { change = null; }
    // Риск НЕ считаем синхронно с ценой: он догружается отдельной ручкой и
    // кэшируется на 6 часов. Если оценки ещё нет — честный null, не «Умеренный».
    const riskCached = riskCache.get(key);
    const risk = riskCached && Date.now() - riskCached.at < RISK_TTL_MS
      ? riskCached.data
      : { riskLevel: null, volatility: null, maxDrawdown: null, riskNote: null };
    const quote = {
      ticker: share.ticker, name: share.name,
      price: price != null ? Math.round(price) : null, priceExact: price,
      change, lot: share.lot, ...risk,
    };
    quotesCache.set(key, { at: Date.now(), data: quote });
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
    if (!found) throw new Error('TICKER_NOT_ALLOWED');
    return found;
  }

  async function getCandles(ticker, from, to, interval = 'CANDLE_INTERVAL_DAY') {
    const share = await getShare(ticker);
    const instrumentId = share.uid || share.figi;
    const data = await investCall('MarketDataService/GetCandles', {
      instrumentId,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      interval,
    });
    return (data?.candles || []).map(c => ({
      time: c.time,
      open: fromQ(c.open),
      high: fromQ(c.high),
      low: fromQ(c.low),
      close: fromQ(c.close),
    }));
  }

  async function getBrand(ticker) {
    const share = await getShare(ticker);
    const brandUid = share.brand?.uid;
    if (!brandUid) return null;
    const data = await investCall('InstrumentsService/GetBrandBy', { id: brandUid });
    return data?.brand || null;
  }

  // Фильтруем акции, у которых нет цены или торговля недоступна
  async function getTradableShares() {
    const all = await getAllShares();
    // В T-Invest API есть флаг apiTradeAvailableFlag
    return all.filter(s => s.apiTradeAvailableFlag !== false);
  }

  return {
    investCall, getAllShares, getShare, getLastPrice, computeRisk, getRisk, getQuote,
    getMarketStatus,
    listSandboxAccounts, getRubBalance, openSandbox,
    sandboxPayIn, getPortfolio, resolveTradeableShare, getCandles, getBrand,
    getTradableShares, fixedAccountId: FIXED_ACCOUNT_ID,
  };
}