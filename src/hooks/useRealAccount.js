import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRealStatus,
  getRealAccounts,
  getRealPortfolio,
  getRealOperations,
} from '../api/realAccount';

/**
 * Загрузка реального счёта (read-only). Один и тот же хук используют портфель,
 * дашборд, рынок и турнир, чтобы не дублировать состояния доступа и ошибок.
 *
 * @param {{ enabled?: boolean, includeOperations?: boolean, preferredAccountId?: string }} options
 */
export function useRealAccount({
  enabled = true,
  includeOperations = true,
  preferredAccountId = '',
} = {}) {
  const [status, setStatus] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState(preferredAccountId || '');
  const [portfolio, setPortfolio] = useState(null);
  const [operations, setOperations] = useState([]);
  const [loading, setLoading] = useState(Boolean(enabled));
  const [error, setError] = useState('');
  const [accessError, setAccessError] = useState(false);
  // Защита от гонки: ответ по старому счёту не должен перетирать новый.
  const requestRef = useRef(0);

  const load = useCallback(async (requestedId = '') => {
    if (!enabled) {
      requestRef.current += 1;
      setStatus(null);
      setAccounts([]);
      setAccountId('');
      setPortfolio(null);
      setOperations([]);
      setError('');
      setAccessError(false);
      setLoading(false);
      return;
    }

    const requestId = ++requestRef.current;
    setLoading(true);
    setError('');
    setAccessError(false);
    try {
      const s = await getRealStatus();
      if (requestId !== requestRef.current) return;
      setStatus(s);
      // accessEnabled === false: сервер знает URL/токен, но код доступа ещё не
      // настроен. Не дёргаем /api/real/accounts — покажем понятную подсказку.
      if (!s.enabled || s.accessEnabled === false || s.accountsEnabled === false) {
        setAccounts([]);
        setPortfolio(null);
        setOperations([]);
        return;
      }

      const a = await getRealAccounts();
      if (requestId !== requestRef.current) return;
      const list = a.accounts || [];
      setAccounts(list);
      const nextId = list.some((item) => item.id === requestedId)
        ? requestedId
        : (list[0]?.id || '');
      setAccountId(nextId);
      if (!nextId) {
        setPortfolio(null);
        setOperations([]);
        return;
      }

      const [p, o] = await Promise.all([
        getRealPortfolio(nextId),
        includeOperations ? getRealOperations(nextId) : Promise.resolve({ operations: [] }),
      ]);
      if (requestId !== requestRef.current) return;
      setPortfolio(p);
      setOperations(o.operations || []);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      // «Нужен доступ» — только про код/сессию. Ошибки брокера (401/403 от
      // T-Invest, allowlist) показываем как ошибку, а не предлагаем ввести код.
      if (e.code === 'MCP_ACCESS_REQUIRED' || e.code === 'AUTH_REQUIRED') {
        setAccessError(true);
      }
      setError(e.message || 'Не удалось загрузить реальный счёт.');
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [enabled, includeOperations]);

  useEffect(() => {
    // Загрузка — внешний запрос; setState происходит уже в async-колбэке.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(preferredAccountId);
    // Инвалидируем ответы при размонтировании, чтобы не обновлять чужой экран.
    return () => { requestRef.current += 1; };
  }, [load, preferredAccountId]);

  const selectAccount = useCallback((id) => {
    // Не показываем цифры прошлого счёта, пока грузится выбранный.
    setPortfolio(null);
    setOperations([]);
    setAccountId(id);
    load(id);
  }, [load]);

  const reload = useCallback(() => load(accountId), [load, accountId]);

  const positions = useMemo(
    () => (Array.isArray(portfolio?.positions) ? portfolio.positions : []),
    [portfolio],
  );

  // Плоский вид для фильтров «Мои активы» и турнира: цена покупки и количество.
  const stocks = useMemo(() => positions
    .filter((p) => p?.ticker)
    .map((p) => ({
      ticker: String(p.ticker).toUpperCase(),
      name: p.name || p.ticker,
      price: Number(p.averagePrice) || Number(p.currentPrice) || 0,
      qty: Math.max(1, Math.floor(Number(p.quantity) || 1)),
      currentPrice: Number(p.currentPrice) || 0,
      value: Number(p.value) || 0,
      currency: p.currency || 'rub',
    })), [positions]);

  return {
    status,
    accounts,
    accountId,
    portfolio,
    operations,
    positions,
    stocks,
    loading,
    error,
    accessError,
    selectAccount,
    reload,
  };
}
