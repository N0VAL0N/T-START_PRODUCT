import { AlertTriangle, Clock } from 'lucide-react';
import { useMarketStatus } from '../hooks/useMarketStatus';

function formatNextOpen(value) {
  if (!value) return '';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

/**
 * Глобальная плашка «биржа закрыта». Живёт в Layout, поэтому видна на всех
 * страницах, а не только на «Рынке». Когда сессия открыта — не занимает место.
 */
export default function MarketStatusBanner() {
  const { status } = useMarketStatus();
  if (!status || status.open) return null;

  const next = formatNextOpen(status.nextOpen);
  const approximate = status.source === 'fallback';
  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-4 flex items-start gap-2.5 rounded-2xl border border-amber-300/60 bg-amber-50 px-3.5 py-3 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
    >
      <AlertTriangle size={17} className="mt-0.5 shrink-0" />
      <div className="min-w-0 text-xs leading-relaxed">
        <p className="font-bold">{status.label}</p>
        <p className="opacity-80">
          {status.detail}
          {approximate ? ' Статус ориентировочный: расписание T-Invest недоступно.' : ''}
        </p>
        {next && (
          <p className="mt-1 inline-flex items-center gap-1 font-semibold opacity-90">
            <Clock size={12} /> Следующее открытие: {next} МСК
          </p>
        )}
      </div>
    </div>
  );
}
