// ===== useMarket: загрузка рынка + фильтры + ленивая подгрузка =====
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchQuotes, fetchShares, fetchRisk } from '../services/invest';
import { useUserStore } from '../store/userStore';
import { FIRST_TIME, BLUECHIP, DIVIDEND, RU_TICKERS, sectorById } from '../data/marketFilters';

const CHUNK = 6;
const MAX_PARALLEL = 3;
const INITIAL_LIMIT = 30;
const LOAD_STEP = 10;

export function useMarket({ userData, myTickers = null } = {}) {
  const [activeFilter, setActiveFilter] = useState('all');
  const [query, setQuery] = useState('');

  const [preset, setPreset] = useState(null);
  const [priceMax, setPriceMax] = useState(null);
  const [onlyRu, setOnlyRu] = useState(true);
  const [sector, setSector] = useState(null);

  const [allTickers, setAllTickers] = useState([]);
  const [risksMap, setRisksMap] = useState({});
  const riskRequestedRef = useRef(new Set());
  const accountMode = useUserStore((s) => s.accountMode);
  const market = accountMode === 'real' ? 'real' : 'sandbox';
  const marketRef = useRef(market);
  const cachedQuotes = useUserStore((s) => s.quotes);
  const setStoreQuotes = useUserStore((s) => s.setQuotes);
  const [pricesMap, setPricesMap] = useState(() => (cachedQuotes && typeof cachedQuotes === 'object' ? cachedQuotes : {}));
  const [visibleCount, setVisibleCount] = useState(INITIAL_LIMIT);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pricesSettled, setPricesSettled] = useState(false);
  const [error, setError] = useState(null);

  const observerTarget = useRef(null);
  const isLoadingRef = useRef(false);
  const noPriceRef = useRef(new Set());
  // pricesMap в ref: loadPrices должен быть стабильным (useCallback), чтобы эффекты
  // не пересоздавались на каждую пачку цен.
  const pricesRef = useRef(pricesMap);
  useEffect(() => { pricesRef.current = pricesMap; }, [pricesMap]);

  // Смена контура (песочница ↔ реальный счёт): цены, риск и «нет данных»
  // относятся к конкретному API. Старые значения не переносим.
  useEffect(() => {
    if (marketRef.current === market) return;
    marketRef.current = market;
    riskRequestedRef.current.clear();
    noPriceRef.current.clear();
    setAllTickers([]);
    setRisksMap({});
    setPricesMap({});
    setPricesSettled(false);
    setLoading(true);
  }, [market]);

  const loadPrices = useCallback(async (tickersToLoad) => {
    const toLoad = tickersToLoad.filter((t) => !noPriceRef.current.has(t) && !pricesRef.current[t]);
    if (isLoadingRef.current || !toLoad.length) return;
    isLoadingRef.current = true;
    setRefreshing(true);
    try {
      const chunks = [];
      for (let i = 0; i < toLoad.length; i += CHUNK) chunks.push(toLoad.slice(i, i + CHUNK));
      for (let i = 0; i < chunks.length; i += MAX_PARALLEL) {
        const group = chunks.slice(i, i + MAX_PARALLEL);
        const results = await Promise.all(group.map((chunk) => fetchQuotes(chunk, market)));
        setPricesMap((prev) => {
          const next = { ...prev };
          results.flat().forEach((q) => {
            next[q.ticker] = q;
            if (q.price == null) noPriceRef.current.add(q.ticker);
          });
          // Сохраняем в общий кэш (persist между сессиями).
          setStoreQuotes({ ...useUserStore.getState().quotes, ...next }, market);
          return next;
        });
      }
    } catch (e) {
      console.error('Failed to load prices', e);
    } finally {
      isLoadingRef.current = false;
      setRefreshing(false);
      setPricesSettled(true);
    }
  }, [market, setStoreQuotes]);

  useEffect(() => {
    let isCancelled = false;
    const loadShares = async () => {
      setLoading(true);
      setError(null);
      try {
        const shares = await fetchShares(market);
        if (isCancelled) return;
        const validShares = shares.filter((s) => s.ticker.length <= 5 && s.name.length > 2);
        setAllTickers(validShares);
        setLoading(false);
        loadPrices(validShares.slice(0, INITIAL_LIMIT).map((s) => s.ticker));
      } catch (e) {
        if (!isCancelled) { setError(e.message); setLoading(false); }
      }
    };
    loadShares();
    return () => { isCancelled = true; };
  }, [loadPrices, market]);

  useEffect(() => {
    // Риск грузим только для видимых бумаг и только один раз на тикер.
    // 90 дней свечей * 30 тикеров в одном запросе не успевали на Vercel.
    if (!pricesSettled || !allTickers.length) return undefined;
    let cancelled = false;
    const need = allTickers
      .slice(0, visibleCount)
      .map((s) => s.ticker)
      .filter((t) => !riskRequestedRef.current.has(t));
    if (!need.length) return undefined;
    need.forEach((t) => riskRequestedRef.current.add(t));
    (async () => {
      for (let i = 0; i < need.length; i += 3) {
        const chunk = need.slice(i, i + 3);
        try {
          const risks = await fetchRisk(chunk, market);
          if (cancelled || !risks.length) continue;
          setRisksMap((prev) => {
            const next = { ...prev };
            risks.forEach((r) => { if (r?.ticker) next[r.ticker] = r; });
            return next;
          });
        } catch {
          // Не смогли — оставляем «риск н/д», не выдумываем «Умеренный».
          chunk.forEach((t) => riskRequestedRef.current.delete(t));
        }
      }
    })();
    return () => { cancelled = true; };
  }, [pricesSettled, allTickers, visibleCount, market]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !isLoadingRef.current) {
          const nextVisible = visibleCount + LOAD_STEP;
          setVisibleCount(nextVisible);
          const currentVisibleTickers = allTickers.slice(0, nextVisible);
          const missingTickers = currentVisibleTickers
            .filter((s) => !pricesMap[s.ticker] && !noPriceRef.current.has(s.ticker))
            .map((s) => s.ticker);
          if (missingTickers.length > 0) loadPrices(missingTickers);
        }
      },
      { threshold: 0.1 }
    );
    const target = observerTarget.current;
    if (target) observer.observe(target);
    return () => { if (target) observer.unobserve(target); };
  }, [visibleCount, allTickers, pricesMap, loadPrices]);

  const myTickerSet = useMemo(() => {
    if (myTickers != null) {
      return new Set((Array.isArray(myTickers) ? myTickers : []).map((t) => String(t).toUpperCase()));
    }
    return new Set((userData?.portfolioStocks || []).map((p) => String(p?.ticker || '').toUpperCase()));
  }, [myTickers, userData?.portfolioStocks]);

  const displayStocks = useMemo(() => {
    let list = allTickers.map((t) => {
      const priceData = pricesMap[t.ticker];
      const riskData = risksMap[t.ticker];
      return {
        ...t,
        ...priceData,
        price: priceData?.price ?? null,
        change: priceData?.change ?? null,
        // Нет оценки — null («риск н/д»), а не выдуманный «Умеренный».
        riskLevel: riskData?.riskLevel ?? null,
        riskNote: riskData?.riskNote ?? null,
      };
    });

    if (pricesSettled) list = list.filter((s) => s.price != null);
    if (onlyRu) list = list.filter((s) => RU_TICKERS.has(s.ticker));
    if (priceMax != null) list = list.filter((s) => s.price != null && s.price <= priceMax);

    if (preset === 'first_time') list = list.filter((s) => FIRST_TIME.includes(s.ticker));
    if (preset === 'bluechip') list = list.filter((s) => BLUECHIP.includes(s.ticker));
    if (preset === 'dividend') list = list.filter((s) => DIVIDEND.includes(s.ticker));
    if (preset === 'my') list = list.filter((s) => myTickerSet.has(s.ticker));

    if (sector) {
      const sec = sectorById(sector);
      if (sec) list = list.filter((s) => sec.tickers.includes(s.ticker));
    }

    if (activeFilter === 'safe') list = list.filter((s) => s.riskLevel === 'Низкий');
    if (activeFilter === 'growth') list = list.filter((s) => s.change > 0);
    if (activeFilter === 'my') list = list.filter((s) => myTickerSet.has(s.ticker));

    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter((s) => s.ticker.toLowerCase().includes(q) || (s.name || '').toLowerCase().includes(q));
    }

    if (preset === 'first_time') list = [...list].sort((a, b) => FIRST_TIME.indexOf(a.ticker) - FIRST_TIME.indexOf(b.ticker));

    return list.slice(0, visibleCount);
  }, [allTickers, pricesMap, risksMap, pricesSettled, onlyRu, priceMax, preset, sector, activeFilter, query, visibleCount, myTickerSet]);

  const busy = loading || refreshing;

  return {
    activeFilter, setActiveFilter, query, setQuery,
    preset, setPreset, priceMax, setPriceMax, onlyRu, setOnlyRu, sector, setSector,
    allTickers, pricesMap, visibleCount, displayStocks,
    loading, refreshing, busy, error, pricesSettled,
    observerTarget,
  };
}
