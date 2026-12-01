import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  getRealStatus,
  getRealAccounts,
  getRealPortfolio,
  getRealOperations,
} from '../api/realAccount';
import PortfolioModeSwitch from '../components/PortfolioModeSwitch';
import RealAccountBadge from '../components/real/RealAccountBadge';
import RealAccountNotice from '../components/real/RealAccountNotice';
import RealAccountSummary from '../components/real/RealAccountSummary';
import RealPositionsList from '../components/real/RealPositionsList';
import RealOperationsList from '../components/real/RealOperationsList';

// Вариант экрана «Портфель» для реального счёта. Он не читает и не меняет userData,
// не вызывает /api/trade и не пересекается с песочницей.
export default function RealAccount() {
  const navigate = useNavigate();
  const [status, setStatus] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState('');
  const [portfolio, setPortfolio] = useState(null);
  const [operations, setOperations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [accessError, setAccessError] = useState(false);
  // Защита от гонки: ответ на старый счёт не должен перетирать новый.
  const requestRef = useRef(0);

  const load = useCallback(async (preferredId = '') => {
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
      const nextId = list.some((a) => a.id === preferredId) ? preferredId : (list[0]?.id || '');
      setAccountId(nextId);
      if (!nextId) {
        setPortfolio(null);
        setOperations([]);
        return;
      }

      const [p, o] = await Promise.all([
        getRealPortfolio(nextId),
        getRealOperations(nextId),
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
  }, []);

  useEffect(() => {
    // Загрузка — внешний запрос; setState происходит уже в async-колбэке.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const onSelectAccount = (id) => {
    // Не показываем цифры прошлого счёта, пока грузится выбранный.
    setPortfolio(null);
    setOperations([]);
    setAccountId(id);
    load(id);
  };

  const selected = accounts.find((a) => a.id === accountId) || null;

  return (
    <div className="page-container page-container--wide">
      <header className="mb-6">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate(-1)}
            className="rounded-full p-2 text-gray-900 transition-colors hover:bg-gray-200 dark:text-white dark:hover:bg-gray-800"
            aria-label="Назад"
          >
            <ArrowLeft size={24} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white md:text-3xl">Портфель</h1>
              <RealAccountBadge />
            </div>
            <p className="mt-1 text-sm text-gray-500">
              Реальный счёт T-Invest. Только просмотр, без возможности совершать сделки.
            </p>
          </div>
          <button
            onClick={() => load(accountId)}
            disabled={loading}
            className="rounded-xl border border-gray-200 p-2.5 text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            aria-label="Обновить"
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        <div className="mt-4">
          <PortfolioModeSwitch active="real" />
        </div>
      </header>

      {error && !accessError && status && accounts.length > 0 ? (
        <div className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {loading && !status ? (
        <div className="flex justify-center py-20">
          <Loader2 size={34} className="animate-spin text-yellow-500" />
        </div>
      ) : !status && error ? (
        <RealAccountNotice
          variant="error"
          title="Не удалось проверить реальный счёт"
          description={error}
        />
      ) : !status?.enabled ? (
        <RealAccountNotice
          variant="setup"
          title="Реальный счёт не подключён на сервере"
          description="В Vercel должны быть заданы MCP_URL, MCP_TOKEN и MCP_READ_ONLY=1. После добавления переменных перезапустите deployment."
        />
      ) : status?.accountsEnabled === false ? (
        <RealAccountNotice
          variant="setup"
          title="Аккаунты на сервере выключены"
          description="Реальный счёт требует входа в профиль: задайте DATABASE_URL и JWT_SECRET. Без них контур закрыт fail-closed."
        />
      ) : status?.accessEnabled === false ? (
        <RealAccountNotice
          variant="setup"
          title="На сервере не настроен код доступа"
          description="Для реального счёта нужны MCP_ACCESS_CODE и JWT_SECRET — тот же код, что и в настройках MCP. Транспорт готов, но контур закрыт fail-closed."
        />
      ) : accessError ? (
        <RealAccountNotice
          variant="access"
          title="Нужен доступ к реальному счёту"
          description="Сначала подтвердите код доступа в настройках. Это отдельный контур: он не влияет на игровой портфель и песочницу."
        />
      ) : error && accounts.length === 0 ? (
        <RealAccountNotice
          variant="error"
          title="Не удалось загрузить реальный счёт"
          description={error}
        />
      ) : accounts.length === 0 ? (
        <RealAccountNotice
          variant="empty"
          title="Нет доступных реальных счетов"
          description="Токен действителен, но брокер не вернул ни одного счёта. Проверьте MCP_ACCOUNT_ID: если он задан, доступен только этот счёт."
        />
      ) : (
        <div className="space-y-4">
          {accounts.length > 1 ? (
            <label className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
              <span className="font-medium">Счёт:</span>
              <select
                value={accountId}
                onChange={(e) => onSelectAccount(e.target.value)}
                className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-[#1e1e1e] dark:text-white"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} · {a.id.slice(0, 6)}…</option>
                ))}
              </select>
            </label>
          ) : selected ? (
            <p className="text-sm text-gray-500">
              {selected.name} · {selected.type?.replace('ACCOUNT_TYPE_', '') || 'счёт'}
            </p>
          ) : null}

          {portfolio ? <RealAccountSummary portfolio={portfolio} /> : null}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <RealPositionsList
              positions={portfolio?.positions || []}
              portfolioTotal={portfolio?.totalValue}
            />
            <RealOperationsList operations={operations} />
          </div>

          <div className="rounded-2xl border border-gray-100 bg-gray-50 p-3 text-xs text-gray-500 dark:border-gray-800 dark:bg-[#1a1a1a]">
            Данные носят информационный характер и не являются инвестиционной рекомендацией.
            Реальный контур работает в режиме read-only: заявки, пополнения и выводы через T-Start недоступны.
          </div>
        </div>
      )}
    </div>
  );
}
