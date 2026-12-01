import { History } from 'lucide-react';
import { fmtMoney } from './format';

const OP_LABELS = {
  OPERATION_TYPE_BUY: 'Покупка',
  OPERATION_TYPE_SELL: 'Продажа',
  OPERATION_TYPE_BROKER_FEE: 'Комиссия брокера',
  OPERATION_TYPE_DIVIDEND: 'Дивиденды',
  OPERATION_TYPE_COUPON: 'Купон',
  OPERATION_TYPE_TAX: 'Налог',
  OPERATION_TYPE_INPUT: 'Пополнение',
  OPERATION_TYPE_OUTPUT: 'Вывод',
  OPERATION_TYPE_OVERNIGHT: 'Овернайт',
  OPERATION_TYPE_INTEREST: 'Проценты',
};

function opLabel(type) {
  return OP_LABELS[type] || (type ? String(type).replace(/^OPERATION_TYPE_/, '').toLowerCase() : 'Операция');
}

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

// История реальных операций. Показываем последние 50, без кнопок действий.
export default function RealOperationsList({ operations = [] }) {
  return (
    <section className="rounded-3xl border border-gray-100 bg-white p-5 dark:border-gray-800 dark:bg-[#1e1e1e]">
      <div className="mb-4 flex items-center gap-2">
        <History size={18} className="text-yellow-500" />
        <h2 className="font-bold text-gray-900 dark:text-white">Операции</h2>
        <span className="text-xs text-gray-500">за 30 дней</span>
      </div>

      {operations.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">Операций за период нет.</p>
      ) : (
        <div className="divide-y divide-gray-100 dark:divide-gray-800">
          {operations.slice(0, 50).map((op) => {
            const payment = Number(op.payment);
            const hasPayment = op.payment != null && Number.isFinite(payment);
            const isIncome = hasPayment && payment >= 0;
            const paymentClass = !hasPayment
              ? 'text-gray-400'
              : isIncome ? 'text-green-500' : 'text-gray-900 dark:text-white';
            return (
              <div key={op.id || `${op.date}-${op.type}-${op.ticker}`} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">
                    {opLabel(op.type)}
                    {op.ticker ? <span className="ml-2 text-yellow-600 dark:text-yellow-400">{op.ticker}</span> : null}
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {fmtDate(op.date)}
                    {op.quantity ? ` · ${op.quantity} шт` : ''}
                    {op.price != null ? ` · ${fmtMoney(op.price, op.currency)}` : ''}
                  </p>
                  {op.description ? <p className="mt-0.5 truncate text-[11px] text-gray-400">{op.description}</p> : null}
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-sm font-bold tabular-nums ${paymentClass}`}>
                    {hasPayment ? `${isIncome ? '+' : '−'}${fmtMoney(Math.abs(payment), op.currency)}` : '—'}
                  </p>
                  {Number(op.commission) ? (
                    <p className="text-[11px] text-gray-400">комиссия {fmtMoney(Math.abs(Number(op.commission)), op.currency)}</p>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
