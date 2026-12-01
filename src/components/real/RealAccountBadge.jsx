import { ShieldCheck } from 'lucide-react';

// Явная маркировка: это не игровой портфель и не песочница, а реальный счёт.
// Плашка нужна и в шапке страницы, и в карточках, чтобы демо не путали контуры.
export default function RealAccountBadge({ className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400 ${className}`}
      title="Реальный счёт брокера. Доступ только на чтение."
    >
      <ShieldCheck size={13} />
      Real · read-only
    </span>
  );
}
