import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, TrendingUp, TrendingDown, Plus, Loader2, Briefcase } from 'lucide-react';
import { fmtPrice, fmtChange } from '../utils/format';
import RiskPill from '../components/ui/RiskPill';
import PortfolioModeSwitch from '../components/PortfolioModeSwitch';
import RealAccount from './RealAccount';
import { useUserStore } from '../store/userStore';
import { useQuotes } from '../hooks/useQuotes';
import { aggregateHoldings } from '../utils/portfolio';

// Страница портфеля: в песочнице — игровые бумаги, в реальном режиме —
// изолированный read-only экран брокерского счёта.
export default function Portfolio({ userData }) {
  const isReal = useUserStore((s) => s.accountMode === 'real');
  return isReal ? <RealAccount /> : <SandboxPortfolio userData={userData} />;
}

function SandboxPortfolio({ userData }) {
  const navigate = useNavigate();
  const stocks = useMemo(() => userData.portfolioStocks || [], [userData.portfolioStocks]);

  const tickers = useMemo(
    () => [...new Set(stocks.map((s) => s.ticker).filter(Boolean))],
    [stocks]
  );
  const { byTicker, loading } = useQuotes(tickers);

  // Агрегируем по тикеру: сервер хранит одну строку на бумагу с qty,
  // но старые данные (строка = 1 шт.) тоже поддерживаем.
  const rows = useMemo(() => aggregateHoldings(stocks), [stocks]);

  const { value, change } = useMemo(() => {
    let v = 0;
    let weighted = 0;
    let weight = 0;
    for (const r of rows) {
      const q = byTicker[r.ticker];
      const price = q?.priceExact ?? r.avgPrice;
      v += (Number(price) || 0) * r.qty;
      if (q?.change != null) {
        weighted += q.change * (Number(price) || 1) * r.qty;
        weight += (Number(price) || 1) * r.qty;
      }
    }
    return { value: Math.round(v), change: weight > 0 ? Number((weighted / weight).toFixed(2)) : 0 };
  }, [rows, byTicker]);

  return (
    <div className="page-container page-container--wide">
      <header className="mb-6">
        <div className="flex items-center gap-4">
          <button onClick={() => navigate(-1)} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-800 rounded-full transition-colors text-gray-900 dark:text-white">
            <ArrowLeft size={24} />
          </button>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 dark:text-white">Портфель</h1>
          {loading && <Loader2 size={16} className="animate-spin text-yellow-500" />}
        </div>
        <div className="mt-4">
          <PortfolioModeSwitch />
        </div>
      </header>

      {/* Сводка */}
      <div className="p-6 rounded-3xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 mb-6">
        <p className="text-sm text-gray-500 dark:text-gray-400">Стоимость портфеля</p>
        <div className="flex items-end gap-3 mt-1">
          <p className="text-3xl font-bold text-yellow-500">{fmtPrice(value)}</p>
          {change != null && (
            <p className={`text-sm font-medium flex items-center gap-1 mb-1 ${change >= 0 ? 'text-green-500' : 'text-red-500'}`}>
              {change >= 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
              {fmtChange(change)} за день
            </p>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="text-center py-16">
          <Briefcase size={48} className="mx-auto text-gray-300 dark:text-gray-700 mb-4" />
          <p className="text-gray-500 mb-4">В портфеле пока пусто.</p>
          <button
            onClick={() => navigate('/market')}
            className="px-6 py-3 rounded-2xl bg-yellow-400 text-black font-bold hover:bg-yellow-500 transition-colors inline-flex items-center gap-2"
          >
            <Plus size={18} /> Перейти к рынку
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {rows.map((r) => {
            const q = byTicker[r.ticker];
            const price = q?.priceExact ?? r.avgPrice;
            const ch = q?.change;
            const total = (Number(price) || 0) * r.qty;
            return (
              <div key={r.ticker} className="p-4 rounded-2xl bg-white dark:bg-[#1a1a1a] border border-gray-100 dark:border-gray-800">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center font-bold text-sm bg-gradient-to-br from-yellow-300 to-yellow-500 text-black shrink-0">
                      {r.ticker?.[0]}
                    </div>
                    <div className="min-w-0">
                      <p className="font-bold text-gray-900 dark:text-white truncate">
                        {r.ticker}
                        <span className="ml-2 text-xs font-normal text-gray-500 truncate">{r.name}</span>
                      </p>
                      <p className="text-xs text-gray-500">{r.qty} шт · ср. {fmtPrice(r.avgPrice)}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-bold text-gray-900 dark:text-white tabular-nums">{fmtPrice(total)}</p>
                    {ch != null && (
                      <p className={`text-xs font-semibold ${ch >= 0 ? 'text-green-500' : 'text-red-500'}`}>{fmtChange(ch)}</p>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <RiskPill level={q?.riskLevel || r.riskLevel} variant="dot" />
                  <div className="flex gap-2">
                    <button
                      onClick={() => navigate(`/buy/${r.ticker}`)}
                      className="px-3 py-1.5 rounded-lg bg-yellow-400 text-black text-xs font-bold hover:bg-yellow-500 transition-colors"
                    >Купить</button>
                    <button
                      onClick={() => navigate(`/sell/${r.ticker}`)}
                      className="px-3 py-1.5 rounded-lg bg-red-500 text-white text-xs font-bold hover:bg-red-600 transition-colors"
                    >Продать</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
