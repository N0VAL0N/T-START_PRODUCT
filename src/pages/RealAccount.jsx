import { useNavigate } from 'react-router-dom';
import { ArrowLeft, RefreshCw, ShieldAlert } from 'lucide-react';
import { useRealAccount } from '../hooks/useRealAccount';
import PortfolioModeSwitch from '../components/PortfolioModeSwitch';
import RealAccountBadge from '../components/real/RealAccountBadge';
import RealAccountGate from '../components/real/RealAccountGate';
import RealAccountSummary from '../components/real/RealAccountSummary';
import RealPositionsList from '../components/real/RealPositionsList';
import RealOperationsList from '../components/real/RealOperationsList';

// Вариант экрана «Портфель» для реального счёта. Он не читает и не меняет userData,
// не вызывает /api/trade и не пересекается с песочницей.
export default function RealAccount() {
  const navigate = useNavigate();
  const {
    status,
    accounts,
    accountId,
    portfolio,
    operations,
    loading,
    error,
    accessError,
    selectAccount,
    reload,
  } = useRealAccount({ includeOperations: true });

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
            onClick={reload}
            disabled={loading}
            className="rounded-xl border border-gray-200 p-2.5 text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            aria-label="Обновить"
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        <div className="mt-4">
          <PortfolioModeSwitch value="real" />
        </div>
      </header>

      {error && !accessError && status && accounts.length > 0 ? (
        <div className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <RealAccountGate state={{ status, accounts, loading, error, accessError }}>
        <div className="space-y-4">
          {accounts.length > 1 ? (
            <label className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
              <span className="font-medium">Счёт:</span>
              <select
                value={accountId}
                onChange={(e) => selectAccount(e.target.value)}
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
      </RealAccountGate>
    </div>
  );
}
