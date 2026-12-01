import { Briefcase } from 'lucide-react';
import { fmtMoney } from './format';

// Позиции реального счёта. Отдельный компонент, чтобы страницу можно было
// развивать, не трогая игровой Portfolio.jsx.
export default function RealPositionsList({ positions = [], portfolioTotal = null }) {
  const positionsTotal = positions.reduce((sum, p) => sum + (Number(p.value) || 0), 0);
  // Доля считается от всего портфеля (с деньгами), а не только от бумаг.
  const brokerTotal = Number(portfolioTotal);
  const total = Number.isFinite(brokerTotal) && brokerTotal > 0 ? brokerTotal : positionsTotal;

  return (
    <section className="rounded-3xl border border-gray-100 bg-white p-5 dark:border-gray-800 dark:bg-[#1e1e1e]">
      <div className="mb-4 flex items-center gap-2">
        <Briefcase size={18} className="text-yellow-500" />
        <h2 className="font-bold text-gray-900 dark:text-white">Позиции</h2>
        <span className="text-xs text-gray-500">{positions.length}</span>
      </div>

      {positions.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">На реальном счёте пока нет бумаг.</p>
      ) : (
        <div className="space-y-2.5">
          {positions.map((p) => {
            const share = total > 0 ? Math.round(((Number(p.value) || 0) / total) * 100) : 0;
            return (
              <div
                key={p.instrumentUid || p.figi || p.ticker || p.name}
                className="rounded-2xl border border-gray-100 p-3.5 dark:border-gray-800"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-yellow-300 to-yellow-500 text-sm font-bold text-black">
                      {(p.ticker || p.name || '?')[0]}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-bold text-gray-900 dark:text-white">
                        {p.ticker || '—'}
                        <span className="ml-2 text-xs font-normal text-gray-500">{p.name || ''}</span>
                      </p>
                      <p className="text-xs text-gray-500">
                        {p.quantity} шт · ср. {fmtMoney(p.averagePrice, p.currency)}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-bold tabular-nums text-gray-900 dark:text-white">{fmtMoney(p.value, p.currency)}</p>
                    <p className="text-xs text-gray-500">{share}% портфеля</p>
                  </div>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                  <div className="h-full rounded-full bg-yellow-400" style={{ width: `${Math.min(Math.max(share, 0), 100)}%` }} />
                </div>
                <p className="mt-1.5 text-[11px] text-gray-400">
                  Текущая цена: {fmtMoney(p.currentPrice, p.currency)} · лот {p.lot || 1}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
