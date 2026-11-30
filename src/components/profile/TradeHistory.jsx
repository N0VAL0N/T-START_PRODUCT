import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, ArrowDownLeft, ArrowUpRight, History, RefreshCw, Loader2,
} from 'lucide-react';
import { getTrades } from '../../api/auth';
import { fmtPrice } from '../../utils/format';

const PAGE_SIZE = 30;

function dayKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  // sv-SE даёт локальную дату в формате YYYY-MM-DD без возни с часовыми поясами.
  return d.toLocaleDateString('sv-SE');
}

function dayLabel(key) {
  if (key === 'unknown') return 'Дата неизвестна';
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86400000);
  if (key === today.toLocaleDateString('sv-SE')) return 'Сегодня';
  if (key === yesterday.toLocaleDateString('sv-SE')) return 'Вчера';
  const d = new Date(`${key}T12:00:00`);
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function timeLabel(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function groupByDay(trades) {
  const groups = [];
  for (const t of trades) {
    const key = dayKey(t.createdAt);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, items: [] };
      groups.push(group);
    }
    group.items.push(t);
  }
  return groups;
}

function errorMessage(e) {
  if (e?.status === 401) return 'Войди в профиль, чтобы увидеть историю сделок.';
  if (e?.code === 'ACCOUNTS_DISABLED' || e?.status === 503) {
    return 'История доступна в облачном режиме. Сейчас приложение работает локально.';
  }
  return e?.message || 'Не удалось загрузить историю.';
}

/**
 * История сделок. Цена исполнения уже включает расходы — отдельной строки
 * «комиссия» в интерфейсе нет.
 * inline=true — встроенная вкладка профиля; иначе полноэкранная модалка.
 */
function TradeHistoryView({ onClose = null, inline = false }) {
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);

  // Повторная загрузка/догрузка — из обработчика, поэтому setState здесь допустим.
  const load = async ({ before = null, append = false } = {}) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await getTrades({ limit: PAGE_SIZE, beforeId: before });
      const next = Array.isArray(data?.trades) ? data.trades : [];
      setItems((prev) => {
        if (!append) return next;
        const seen = new Set(prev.map((t) => t.id));
        return [...prev, ...next.filter((t) => !seen.has(t.id))];
      });
      setSummary(data?.summary || null);
      setCursor(data?.nextCursor || null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  // Первая страница: состояние меняем только в промисах, не синхронно в эффекте.
  useEffect(() => {
    let alive = true;
    getTrades({ limit: PAGE_SIZE })
      .then((data) => {
        if (!alive) return;
        setItems(Array.isArray(data?.trades) ? data.trades : []);
        setSummary(data?.summary || null);
        setCursor(data?.nextCursor || null);
      })
      .catch((e) => { if (alive) setError(errorMessage(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (inline || !onClose) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, inline]);

  const groups = useMemo(() => groupByDay(items), [items]);

  return (
    <div
      className={inline
        ? 'rounded-3xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 overflow-hidden'
        : 'w-full sm:max-w-2xl h-[92vh] sm:h-[86vh] rounded-t-3xl sm:rounded-3xl bg-gray-50 dark:bg-[#121212] border border-gray-100 dark:border-gray-800 flex flex-col overflow-hidden'}
      role={inline ? undefined : 'dialog'}
      aria-modal={inline ? undefined : 'true'}
      aria-label="История сделок"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-800 bg-white dark:bg-[#1e1e1e] shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 flex items-center justify-center">
            <History size={19} />
          </div>
          <div>
            <h2 className="font-extrabold text-gray-900 dark:text-white leading-tight">История</h2>
            <p className="text-xs text-gray-500">Все сделки в одном месте</p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-2 -mr-1 rounded-xl text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            aria-label="Закрыть"
          >
            <X size={22} />
          </button>
        )}
      </div>

      <div className={`px-4 sm:px-5 py-4 flex flex-col ${inline ? 'min-h-[360px]' : 'flex-1 overflow-y-auto bg-gray-50 dark:bg-[#121212]'}`}>
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-gray-500">
              <Loader2 size={28} className="animate-spin text-yellow-500" />
              <p className="text-sm">Загружаем сделки…</p>
            </div>
          ) : error ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 px-6">
              <div className="w-12 h-12 rounded-2xl bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-gray-400">
                <History size={24} />
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-300 max-w-sm">{error}</p>
              {!error.startsWith('Войди') && (
                <button
                  type="button"
                  onClick={() => load()}
                  className="mt-1 flex items-center gap-2 px-4 py-2 rounded-xl bg-yellow-400 text-black text-sm font-bold hover:bg-yellow-300 transition-colors"
                >
                  <RefreshCw size={16} /> Повторить
                </button>
              )}
            </div>
          ) : items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 px-6">
              <div className="w-14 h-14 rounded-2xl bg-yellow-400/15 text-yellow-500 flex items-center justify-center">
                <History size={26} />
              </div>
              <h3 className="font-bold text-gray-900 dark:text-white">Пока ни одной сделки</h3>
              <p className="text-sm text-gray-500 max-w-xs">
                Купи первую бумагу — операция сразу появится здесь с ценой исполнения и суммой.
              </p>
            </div>
          ) : (
            <>
              {summary && (
                <div className="grid grid-cols-3 gap-2 mb-5">
                  <div className="rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 p-3">
                    <p className="text-[10px] font-bold text-gray-400 uppercase">Сделок</p>
                    <p className="text-lg font-extrabold text-gray-900 dark:text-white mt-0.5">{summary.count}</p>
                  </div>
                  <div className="rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 p-3">
                    <p className="text-[10px] font-bold text-gray-400 uppercase">Покупки</p>
                    <p className="text-lg font-extrabold text-gray-900 dark:text-white mt-0.5">{summary.buys}</p>
                  </div>
                  <div className="rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 p-3">
                    <p className="text-[10px] font-bold text-gray-400 uppercase">Оборот</p>
                    <p className="text-sm font-extrabold text-gray-900 dark:text-white mt-1 truncate" title={fmtPrice(summary.turnover)}>
                      {fmtPrice(summary.turnover)}
                    </p>
                  </div>
                </div>
              )}

              {groups.map((group) => (
                <div key={group.key} className="mb-5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400 px-1 mb-2">
                    {dayLabel(group.key)}
                  </p>
                  <div className="rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 overflow-hidden">
                    {group.items.map((t, i) => {
                      const isBuy = t.side === 'buy';
                      return (
                        <div
                          key={t.id}
                          className={`flex items-center gap-3 p-3.5 ${i > 0 ? 'border-t border-gray-100 dark:border-gray-800' : ''}`}
                        >
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            isBuy
                              ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400'
                              : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          }`}>
                            {isBuy ? <ArrowDownLeft size={19} /> : <ArrowUpRight size={19} />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="font-bold text-sm text-gray-900 dark:text-white truncate">{t.name}</p>
                              <span className="text-[10px] font-bold text-gray-400 bg-gray-100 dark:bg-gray-800 rounded px-1.5 py-0.5 shrink-0">
                                {t.ticker}
                              </span>
                            </div>
                            <p className="text-xs text-gray-500 mt-0.5">
                              {isBuy ? 'Покупка' : 'Продажа'} · {t.qty} шт. · {timeLabel(t.createdAt)}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className={`text-sm font-extrabold ${isBuy ? 'text-gray-900 dark:text-white' : 'text-emerald-600 dark:text-emerald-400'}`}>
                              {isBuy ? '−' : '+'}{fmtPrice(t.total)}
                            </p>
                            <p className="text-[11px] text-gray-400 mt-0.5">{fmtPrice(t.price)} / шт.</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {cursor && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => load({ before: cursor, append: true })}
                  className="w-full mb-4 py-3 rounded-2xl border border-gray-200 dark:border-gray-700 text-sm font-bold text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-[#1e1e1e] disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {loadingMore && <Loader2 size={16} className="animate-spin" />}
                  {loadingMore ? 'Загружаем…' : 'Показать ещё'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
  );
}

/** Полноэкранная версия (быстрый доступ с главной). */
export default function TradeHistory({ onClose }) {
  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <TradeHistoryView onClose={onClose} />
    </div>,
    document.body,
  );
}

/** Встроенная вкладка «История» на странице профиля. */
export function TradeHistoryPage() {
  return <TradeHistoryView inline />;
}


