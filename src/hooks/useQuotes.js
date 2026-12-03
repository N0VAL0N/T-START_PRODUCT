// ===== Хук живых котировок =====
// Тянет реальные цены/риск из /api/quotes (T-Invest). Никаких моков.
// Кэширует последние успешные значения в Zustand (только сессия),
// чтобы UI не «мигал» между обновлениями и переживал ре-рендеры.
//
// Использование:
//   const { quotes, byTicker, loading, error, refresh } = useQuotes(['SBER','GAZP']);

import { useEffect, useMemo, useCallback } from 'react';
import { useUserStore } from '../store/userStore';
import { fetchQuotes } from '../services/invest';

const DEFAULT_REFRESH_MS = 60_000; // рынок не дёргаем чаще раза в минуту
const CACHE_TTL_MS = 5 * 60_000;   // кэш между сессиями считаем свежим 5 минут

export function useQuotes(tickers, { refreshMs = DEFAULT_REFRESH_MS } = {}) {
  const quotesMap = useUserStore((s) => s.quotes);
  const setQuotes = useUserStore((s) => s.setQuotes);
  const setQuotesStatus = useUserStore((s) => s.setQuotesStatus);
  const loading = useUserStore((s) => s.quotesLoading);
  const error = useUserStore((s) => s.quotesError);
  const accountMode = useUserStore((s) => s.accountMode);
  const market = accountMode === 'real' ? 'real' : 'sandbox';

  // Стабильный ключ из тикеров — чтобы не перезапускать эффект на новый массив.
  const key = (tickers || []).map((t) => String(t).toUpperCase()).sort().join(',');

  const load = useCallback(async () => {
    const list = key ? key.split(',') : [];
    // Если по всем нужным тикерам есть свежий кэш ИЗ ЭТОГО ЖЕ контура — не
    // дёргаем API. Кэш песочницы нельзя показывать в реальном режиме.
    const state = useUserStore.getState();
    const fresh = state.quotesMode === market && Date.now() - (state.quotesAt || 0) < CACHE_TTL_MS;
    const allCached = list.length > 0 && list.every((t) => state.quotes?.[t] && state.quotes[t].price != null);
    if (fresh && allCached) {
      setQuotesStatus(false, null);
      return;
    }

    setQuotesStatus(true, null);
    try {
      const arr = await fetchQuotes(list, market);
      const next = { ...useUserStore.getState().quotes };
      for (const q of arr) next[q.ticker] = q;
      setQuotes(next, market);
      setQuotesStatus(false, null);
    } catch (e) {
      // Оставляем последние известные значения (не обнуляем), но фиксируем ошибку.
      setQuotesStatus(false, e.message);
    }

  }, [key, market, setQuotes, setQuotesStatus]);

  useEffect(() => {
    if (!key) return undefined;
    load();
    const id = setInterval(load, refreshMs);

    // Не опрашиваем котировки, пока вкладка скрыта (экономим API-запросы).
    // При возврате на вкладку — сразу обновляем и возобновляем интервал.
    let intervalId = id;
    const onVisibility = () => {
      if (document.hidden) {
        clearInterval(intervalId);
      } else {
        load();
        intervalId = setInterval(load, refreshMs);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [key, market, refreshMs, load]);

  const byTicker = useMemo(() => {
    const out = {};
    for (const t of (tickers || [])) out[String(t).toUpperCase()] = quotesMap[String(t).toUpperCase()] || null;
    return out;
  }, [tickers, quotesMap]);

  return { quotes: quotesMap, byTicker, loading, error, refresh: load };
}
