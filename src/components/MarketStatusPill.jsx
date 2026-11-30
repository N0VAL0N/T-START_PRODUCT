import { useMarketStatus } from '../hooks/useMarketStatus';

/**
 * Компактный статус для экранов, которые перекрывают Layout (например,
 * полноэкранная карточка бумаги). Глобальная плашка там не видна.
 */
export default function MarketStatusPill({ className = '' }) {
  const { status } = useMarketStatus();
  if (!status) return null;
  const closed = status.open === false;
  return (
    <span
      title={status.detail || status.label}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
        closed
          ? 'bg-amber-50 text-amber-800 border-amber-300/60 dark:bg-amber-500/10 dark:text-amber-200 dark:border-amber-500/30'
          : 'bg-green-50 text-green-700 border-green-200 dark:bg-green-500/10 dark:text-green-300 dark:border-green-500/30'
      } ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${closed ? 'bg-amber-500' : 'bg-green-500'}`} />
      {closed ? 'Биржа закрыта' : 'Биржа открыта'}
    </span>
  );
}
