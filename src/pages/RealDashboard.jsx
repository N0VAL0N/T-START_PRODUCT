import { useNavigate } from 'react-router-dom';
import { ArrowRight, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useRealAccount } from '../hooks/useRealAccount';
import PortfolioModeSwitch from '../components/PortfolioModeSwitch';
import RealAccountBadge from '../components/real/RealAccountBadge';
import RealAccountGate from '../components/real/RealAccountGate';
import RealAccountSummary from '../components/real/RealAccountSummary';
import RealPositionsList from '../components/real/RealPositionsList';
import RealOperationsList from '../components/real/RealOperationsList';

// Главная в режиме реального счёта: только чтение. Никаких пополнений,
// целей, нарядов и кнопок сделок — они остаются в виртуальном контуре.
export default function RealDashboard() {
  const navigate = useNavigate();
  const {
    status,
    accounts,
    portfolio,
    operations,
    loading,
    error,
    accessError,
    reload,
  } = useRealAccount({ includeOperations: true });

  return (
    <div className="page-container page-container--wide">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white md:text-3xl">T-Start</h1>
            <RealAccountBadge />
          </div>
          <p className="mt-1 text-sm text-gray-500">Реальный счёт брокера. Только просмотр.</p>
        </div>
        <div className="flex items-center gap-2">
          <PortfolioModeSwitch navigateOnChange={false} />
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="rounded-xl border border-gray-200 p-2.5 text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            aria-label="Обновить реальный счёт"
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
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
          {portfolio ? <RealAccountSummary portfolio={portfolio} /> : null}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck size={15} /> Реальный счёт не связан с игровым балансом и песочницей.
            </span>
            <span>Пополнения и сделки через T-Start отключены.</span>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <RealPositionsList
              positions={(portfolio?.positions || []).slice(0, 5)}
              portfolioTotal={portfolio?.totalValue}
            />
            <RealOperationsList operations={operations.slice(0, 5)} />
          </div>

          <button
            type="button"
            onClick={() => navigate('/portfolio')}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-yellow-400 py-3 text-sm font-bold text-black transition-colors hover:bg-yellow-500"
          >
            Открыть реальный портфель <ArrowRight size={16} />
          </button>
        </div>
      </RealAccountGate>
    </div>
  );
}
