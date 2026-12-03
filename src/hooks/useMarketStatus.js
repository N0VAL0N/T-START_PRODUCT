import { useEffect, useState } from 'react';
import { fetchMarketStatus } from '../api/marketStatus';
import { useUserStore } from '../store/userStore';

// Статус биржи общий для всех страниц. Опрашиваем раз в минуту, а при
// возврате на вкладку — сразу, чтобы закрытие/открытие сессии не «залипало».
export function useMarketStatus(refreshMs = 60_000) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const accountMode = useUserStore((s) => s.accountMode);
  const market = accountMode === 'real' ? 'real' : 'sandbox';

  useEffect(() => {
    let alive = true;
    let timer = null;

    const load = async () => {
      try {
        const next = await fetchMarketStatus(market);
        if (!alive) return;
        setStatus(next);
        setError('');
      } catch (e) {
        if (alive) setError(e.message || 'Статус биржи недоступен');
      }
    };

    const start = () => {
      clearInterval(timer);
      load();
      timer = setInterval(load, refreshMs);
    };

    start();
    const onVisibility = () => {
      if (document.hidden) clearInterval(timer);
      else start();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshMs, market]);

  return { status, error };
}
