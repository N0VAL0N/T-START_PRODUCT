import { Wallet, TrendingUp, TrendingDown } from 'lucide-react';
import { fmtMoney, fmtPercent } from './format';

// Сводка реального портфеля. Никаких кнопок «купить/продать» — только цифры.
export default function RealAccountSummary({ portfolio }) {
  if (!portfolio) return null;
  // expectedYield — относительная доходность в процентах (Quotation), не рубли.
  // Нет поля — честное «—», а не выдуманный нулевой результат.
  const hasYield = portfolio.expectedYield != null && Number.isFinite(Number(portfolio.expectedYield));
  const yieldValue = hasYield ? Number(portfolio.expectedYield) : null;
  const yieldPositive = hasYield && yieldValue >= 0;

  return (
    <section className="rounded-3xl border border-gray-100 bg-white p-6 dark:border-gray-800 dark:bg-[#1e1e1e]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-gray-500 dark:text-gray-400">Стоимость реального портфеля</p>
          <p className="mt-1 text-3xl font-bold text-gray-900 dark:text-white">
            {fmtMoney(portfolio.totalValue, portfolio.currency)}
          </p>
          <p className="mt-2 text-xs text-gray-500">
            Обновлено: {portfolio.asOf ? new Date(portfolio.asOf).toLocaleString('ru-RU') : '—'}
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-2xl bg-gray-50 px-4 py-3 dark:bg-[#252525]">
          <Wallet size={18} className="text-yellow-500" />
          <div>
            <p className="text-[11px] uppercase tracking-wide text-gray-500">Свободные деньги</p>
            <p className="font-bold text-gray-900 dark:text-white">{fmtMoney(portfolio.cash, portfolio.cashCurrency)}</p>
          </div>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-3">
        <div className="rounded-xl bg-gray-50 px-3 py-2 text-sm dark:bg-[#252525]">
          <span className="text-gray-500">Позиций: </span>
          <span className="font-semibold text-gray-900 dark:text-white">{portfolio.positions?.length || 0}</span>
        </div>
        <div className="rounded-xl bg-gray-50 px-3 py-2 text-sm dark:bg-[#252525]">
          <span className="text-gray-500">Доходность портфеля: </span>
          <span className={`inline-flex items-center gap-1 font-semibold ${
            !hasYield ? 'text-gray-400' : yieldPositive ? 'text-green-500' : 'text-red-500'
          }`}>
            {hasYield ? (yieldPositive ? <TrendingUp size={14} /> : <TrendingDown size={14} />) : null}
            {fmtPercent(yieldValue, { signed: true })}
          </span>
        </div>
      </div>
    </section>
  );
}
