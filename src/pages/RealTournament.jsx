import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Trophy, TrendingUp, TrendingDown, ShieldCheck, Gamepad2 } from 'lucide-react';
import { useRealAccount } from '../hooks/useRealAccount';
import { useQuotes } from '../hooks/useQuotes';
import RealAccountBadge from '../components/real/RealAccountBadge';
import RealAccountGate from '../components/real/RealAccountGate';
import RealAccountSummary from '../components/real/RealAccountSummary';
import { fmtMoney, fmtPercent } from '../components/real/format';

// Турнир в реальном режиме — отдельный экран. Мы не смешиваем реальные деньги
// с игровым рейтингом и не показываем чужие брокерские счета: доступна только
// дневная доходность собственного реального портфеля.
export default function RealTournament() {
  const navigate = useNavigate();
  const real = useRealAccount({ includeOperations: false });
  const tickers = useMemo(() => real.stocks.map((s) => s.ticker), [real.stocks]);
  const { byTicker } = useQuotes(tickers);

  const daily = useMemo(() => {
    let weighted = 0;
    let weight = 0;
    for (const s of real.stocks) {
      const ch = byTicker[s.ticker]?.change;
      if (ch == null) continue;
      const w = (Number(s.price) || Number(s.currentPrice) || 1) * (Number(s.qty) || 1);
      weighted += ch * w;
      weight += w;
    }
    return weight > 0 ? Number((weighted / weight).toFixed(2)) : null;
  }, [real.stocks, byTicker]);

  return (
    <div className="page-container page-container--narrow">
      <header className="mb-6 flex items-center gap-4">
        <button onClick={() => navigate(-1)} className="rounded-full p-2 text-gray-900 transition-colors hover:bg-gray-200 dark:text-white dark:hover:bg-gray-800">
          <ArrowLeft size={24} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white md:text-3xl">Дружеский вызов</h1>
            <RealAccountBadge />
          </div>
          <p className="mt-0.5 text-xs text-gray-500">Реальный счёт: только просмотр</p>
        </div>
      </header>

      <RealAccountGate state={real}>
        <div className="space-y-4">
          {real.portfolio ? <RealAccountSummary portfolio={real.portfolio} /> : null}

          <div className="rounded-3xl border border-gray-100 bg-white p-6 dark:border-gray-800 dark:bg-[#1e1e1e]">
            <div className="flex items-center gap-2">
              <Trophy size={20} className="text-yellow-500" />
              <h2 className="font-bold text-gray-900 dark:text-white">Дневная доходность реального портфеля</h2>
            </div>
            <div className="mt-3 flex items-end gap-2">
              <p className={`text-4xl font-bold ${
                daily == null ? 'text-gray-400' : daily >= 0 ? 'text-green-500' : 'text-red-500'
              }`}>
                {daily == null ? '—' : `${daily >= 0 ? '+' : '−'}${Math.abs(daily).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`}
              </p>
              {daily != null ? (
                daily >= 0 ? <TrendingUp size={20} className="mb-1 text-green-500" /> : <TrendingDown size={20} className="mb-1 text-red-500" />
              ) : null}
            </div>
            <p className="mt-2 text-xs text-gray-500">
              Считается по текущим позициям и реальным котировкам T-Invest. Это не турнирная таблица:
              другие счета брокера недоступны.
            </p>
          </div>

          <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            <div className="flex items-start gap-2">
              <Gamepad2 size={19} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-bold">Дружеский турнир доступен в песочнице</p>
                <p className="mt-1 text-xs opacity-90">
                  Мы не смешиваем реальные деньги с игровым рейтингом и не показываем чужие брокерские счета.
                  Переключись в песочницу, чтобы добавить друзей по логину и соревноваться виртуальными портфелями.
                </p>
                <div className="mt-3">
                  <Link
                    to="/settings"
                    className="inline-flex items-center rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-amber-600"
                  >
                    Переключить режим в настройках
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {real.stocks.length > 0 ? (
            <div className="rounded-3xl border border-gray-100 bg-white p-5 dark:border-gray-800 dark:bg-[#1e1e1e]">
              <h3 className="mb-3 flex items-center gap-1.5 font-bold text-gray-900 dark:text-white">
                <ShieldCheck size={17} className="text-emerald-500" /> Позиции для расчёта
              </h3>
              <div className="space-y-2">
                {real.stocks.slice(0, 8).map((s) => {
                  const ch = byTicker[s.ticker]?.change;
                  return (
                    <div key={s.ticker} className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate text-gray-700 dark:text-gray-300">
                        <span className="font-bold text-gray-900 dark:text-white">{s.ticker}</span>
                        <span className="ml-2 text-xs text-gray-500">{s.qty} шт · {fmtMoney(s.price, s.currency)}</span>
                      </span>
                      <span className={`shrink-0 font-bold ${ch == null ? 'text-gray-400' : ch >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                        {fmtPercent(ch, { signed: true })}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <p className="text-center text-[11px] text-gray-400">
            Реальный контур read-only. Турнирные заявки, пополнения и выводы через T-Start недоступны.
          </p>
        </div>
      </RealAccountGate>
    </div>
  );
}

