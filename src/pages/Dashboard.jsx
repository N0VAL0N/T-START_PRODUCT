import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, TrendingUp, TrendingDown, Flame, Loader2, Pencil, ArrowRight, History } from 'lucide-react';
import Mascot from '../components/Mascot';
import { useQuotes } from '../hooks/useQuotes';
import DepositModal from '../components/DepositModal';
import GoalModal from '../components/GoalModal';
import TradeHistory from '../components/profile/TradeHistory';
import RealDashboard from './RealDashboard';
import { useUserStore } from '../store/userStore';
import { aggregateHoldings } from '../utils/portfolio';
import { fmtPrice } from '../utils/format';

// Главная в реальном режиме — отдельный read-only экран брокерского счёта.
// Игровой дашборд остаётся в песочнице без изменений.
export default function Dashboard(props) {
  const isReal = useUserStore((s) => s.accountMode === 'real');
  return isReal ? <RealDashboard /> : <SandboxDashboard {...props} />;
}

function SandboxDashboard({ userData, onOpenChat, trackEvent }) {
  const navigate = useNavigate();
  const [depositOpen, setDepositOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const setBalance = useUserStore((s) => s.setBalance);
  const applyEconomy = useUserStore((s) => s.applyEconomy);
  const setGoal = useUserStore((s) => s.setGoal);

  const holdings = useMemo(() => aggregateHoldings(userData.portfolioStocks), [userData.portfolioStocks]);
  // На главной — только три бумаги, остальное уходит в портфель по кнопке «Ещё».
  const visibleHoldings = holdings.slice(0, 3);

  // Тикеры для котировок — ТОЛЬКО бумаги из портфеля пользователя.
  const tickers = useMemo(() => holdings.map((h) => h.ticker), [holdings]);

  const { byTicker, loading } = useQuotes(tickers);

  // Текущая стоимость портфеля: кол-во × реальная цена (fallback — средняя покупки).
  const { portfolioValue, portfolioReturn } = useMemo(() => {
    if (!holdings.length) {
      return { portfolioValue: Number(userData.portfolio) || 0, portfolioReturn: 0 };
    }
    let value = 0;
    let weightedChange = 0;
    let weightSum = 0;
    for (const h of holdings) {
      const q = byTicker[h.ticker];
      const price = Number(q?.priceExact ?? h.avgPrice) || 0;
      value += price * h.qty;
      const ch = q?.change;
      if (ch != null) {
        weightedChange += ch * (h.invested || price || 1);
        weightSum += (h.invested || price || 1);
      }
    }
    return {
      portfolioValue: Math.round(value),
      portfolioReturn: weightSum > 0 ? Number((weightedChange / weightSum).toFixed(2)) : 0,
    };
  }, [holdings, byTicker, userData.portfolio]);

  const goalAmount = Number(userData.goalSum) || 5000;
  const goalProgress = Math.min(Math.round((portfolioValue / goalAmount) * 100), 100);

  return (
    <div className="page-container page-container--wide">
      <header className="flex justify-between items-center mb-6">
        <h1 className="text-2xl md:text-3xl font-bold text-gray-900 dark:text-white">T-Start</h1>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => { trackEvent?.('Открыта история сделок'); setHistoryOpen(true); }}
            className="p-2.5 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 text-gray-500 hover:text-yellow-600 dark:hover:text-yellow-500 transition-colors"
            aria-label="История сделок"
            title="История сделок"
          >
            <History size={18} />
          </button>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-900/40">
            <Flame size={18} className="text-orange-500" />
            <span className="font-bold text-sm text-gray-900 dark:text-white">{userData.daysStreak || 0}</span>
            <span className="text-[10px] text-gray-500 hidden sm:inline">дн. подряд</span>
          </div>
          {loading && <Loader2 size={16} className="animate-spin text-yellow-500" />}
        </div>
      </header>

      <div className="grid grid-cols-1  gap-4 mb-6">
        <div className="md:col-span-2 p-6 rounded-3xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800">
          <div className="flex justify-between border-b border-gray-100 dark:border-gray-800 pb-4 mb-4">
            <div>
              <p className="text-sm text-gray-500 dark:text-gray-400">Свободные средства</p>
              <p className="text-3xl font-bold mt-1 text-gray-900 dark:text-white">{userData.balance} ₽</p>
            </div>
            <div className="text-right cursor-pointer group" onClick={() => { trackEvent?.('Открыт портфель'); navigate('/portfolio'); }} title="Открыть портфель">
              <p className="text-sm text-gray-500 dark:text-gray-400 group-hover:text-yellow-500 transition-colors">Общий портфель →</p>
              <p className="text-3xl font-bold text-yellow-500 mt-1">{portfolioValue} ₽</p>
              <p className={`text-xs font-medium flex items-center justify-end gap-1 ${portfolioReturn >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                {portfolioReturn >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {portfolioReturn >= 0 ? '+' : ''}{portfolioReturn}% за день
              </p>
            </div>
          </div>

          <div className="mb-6">
            <div className="flex justify-between items-center text-sm mb-1 text-gray-900 dark:text-white">
              <span className="flex items-center gap-1.5">
                Цель: {userData.goal} ({goalAmount} ₽)
                <button
                  type="button"
                  onClick={() => setGoalOpen(true)}
                  className="p-1 rounded-md hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-400 hover:text-yellow-500 transition-colors"
                  title="Изменить цель"
                >
                  <Pencil size={14} />
                </button>
              </span>
              <span>{goalProgress}%</span>
            </div>
            <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
              <div className="bg-yellow-400 h-2 rounded-full transition-all" style={{ width: `${goalProgress}%` }}></div>
            </div>
          </div>

          <div className="mb-4">
            <p className="text-xs text-gray-500 mb-2">В портфеле:</p>
            <div className="space-y-1">
              {holdings.length > 0 ? (
                visibleHoldings.map((h) => {
                  const q = byTicker[h.ticker];
                  const unitPrice = q?.priceExact ?? h.avgPrice;
                  // Показываем стоимость всей позиции, а не цену одной бумаги.
                  const total = unitPrice != null ? unitPrice * h.qty : null;
                  const change = q?.change;
                  return (
                    <button
                      key={h.ticker}
                      type="button"
                      onClick={() => {
                        trackEvent?.(`Открыт актив ${h.ticker}`);
                        navigate(`/asset/${h.ticker}`);
                      }}
                      title={`Открыть ${h.ticker}: ${h.qty} × ${fmtPrice(unitPrice)}`}
                      className="w-full flex justify-between text-xs text-gray-700 dark:text-gray-300 rounded-lg px-1 py-1 -mx-1 text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                    >
                      <span>{h.ticker} <span className="text-gray-400">{h.name}</span> <span className="text-gray-400">×{h.qty}</span></span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="font-medium text-gray-900 dark:text-white">{fmtPrice(total)}</span>
                        {change != null && (
                          <span className={change >= 0 ? 'text-green-500' : 'text-red-500'}>
                            {change >= 0 ? '+' : ''}{change}%
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })
              ) : (
                <p className="text-xs text-gray-400">Пока пусто. Купи акции через ИИ.</p>
              )}
              {holdings.length > visibleHoldings.length && (
                <button
                  type="button"
                  onClick={() => {
                    trackEvent?.('Открыт портфель');
                    navigate('/portfolio');
                  }}
                  className="w-full flex items-center justify-between text-xs font-bold text-yellow-600 dark:text-yellow-500 rounded-lg px-1 py-1.5 -mx-1 hover:bg-yellow-50 dark:hover:bg-[#2a2416] transition-colors"
                >
                  <span>Ещё {holdings.length - visibleHoldings.length} шт. в портфеле</span>
                  <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>

          <button
            onClick={() => { trackEvent('Кнопка Пополнить'); setDepositOpen(true); }}
            className="w-full bg-yellow-400 text-black font-bold py-3 rounded-2xl hover:bg-yellow-500 transition-colors flex items-center justify-center gap-2"
          >
            <Plus size={20} /> Пополнить
          </button>
        </div>

      </div>


      {/* Маскот: клик открывает чат, без «прыжков» */}
      <div
        onClick={() => { trackEvent('Открыт чат ассистента'); onOpenChat?.(); }}
        className="flex flex-col items-center justify-center mt-12 mb-8 cursor-pointer hover:scale-105 transition-transform"
      >
        <Mascot outfitId={userData.activeOutfit} size={160} />
        <p className="text-yellow-600 dark:text-yellow-500 font-medium mt-4 text-sm md:text-base text-center">
          Привет, {userData.name || 'друг'}! Чем могу помочь?
        </p>
      </div>

      <GoalModal
        open={goalOpen}
        goal={userData.goal}
        goalSum={userData.goalSum}
        onSave={(g, v) => setGoal(g, v)}
        onClose={() => setGoalOpen(false)}
      />
      {historyOpen && <TradeHistory onClose={() => setHistoryOpen(false)} />}
      <DepositModal
        open={depositOpen}
        onClose={() => setDepositOpen(false)}
        userData={userData}
        onDeposit={(amount, res) => {
          // Сервер вернул новую экономику — берём её (не прибавляем дважды).
          if (res?.economy) applyEconomy(res.economy);
          else setBalance((Number(userData.balance) || 0) + amount);
        }}
      />
    </div>
  );
}
