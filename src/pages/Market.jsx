import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, AlertTriangle, Loader2, ArrowUpRight, ArrowDownRight, Minus, X, Filter, Lock, Sparkles, Landmark, ShieldCheck, CreditCard, ShoppingCart, Globe, Fuel } from 'lucide-react';
import { fmtPrice, fmtChange } from '../utils/format';
import Mascot from '../components/Mascot';
import RiskPill from '../components/ui/RiskPill';
import { useMarket } from '../hooks/useMarket';
import { useMarketStatus } from '../hooks/useMarketStatus';
import { useAccountMode } from '../hooks/useAccountMode';
import { useRealAccount } from '../hooks/useRealAccount';
import AssetDetail from './AssetDetail';
import { SECTORS, hintFor } from '../data/marketFilters';

// Иконки секторов: данные хранят строковый id, чтобы не тянуть React в data/*.
const SECTOR_ICONS = {
  card: CreditCard,
  cart: ShoppingCart,
  globe: Globe,
  fuel: Fuel,
};

const PRESETS = [
  { id: 'first_time', label: 'Для первого раза', hint: 'Самые понятные бумаги: бизнес, который ты видишь каждый день.' },
  { id: 'bluechip', label: 'Крупные и надёжные', hint: 'Большие компании, которые меньше скачут вверх-вниз.' },
  { id: 'dividend', label: 'С дивидендами', hint: 'Платят «бонусы» просто за то, что держишь акцию.' },
  { id: 'my', label: 'Мои активы', hint: 'Бумаги из твоего портфеля.' },
];

// «Обучающие» фильтры открываются по мере прохождения глав.
const EDU = [
  { id: 'dividend', label: 'Дивидендные', unlockChapter: 2, text: 'Хочешь «бонусы» за владение акцией? Эти компании платят дивиденды.' },
  { id: 'bluechip', label: 'Голубые фишки', unlockChapter: 3, text: 'Самые крупные компании. Акции меньше скачут вверх-вниз.' },
];

export default function Market({ onOpenChat, trackEvent, userData, activeOutfit }) {
  const { isReal } = useAccountMode();
  const real = useRealAccount({ enabled: isReal, includeOperations: false });
  const myTickers = useMemo(
    () => (isReal ? real.stocks.map((s) => s.ticker) : null),
    [isReal, real.stocks],
  );
  const {
    setPreset, preset, priceMax, setPriceMax, onlyRu, setOnlyRu, sector, setSector,
    query, setQuery,
    displayStocks, loading, refreshing, busy, error, allTickers,
    observerTarget,
  } = useMarket({ userData, myTickers });
  const { status: marketStatus } = useMarketStatus();

  const marketOpen = marketStatus?.open;
  const marketText = busy
    ? 'Обновление…'
    : marketOpen === true
      ? 'Биржа открыта'
      : marketOpen === false
        ? 'Биржа закрыта'
        : 'Статус биржи…';
  const marketDot = busy
    ? 'bg-yellow-500 animate-pulse'
    : marketOpen === false
      ? 'bg-amber-500'
      : 'bg-green-500';

  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [detailTicker, setDetailTicker] = useState(null);
  const done = new Set((userData?.chaptersDone || []).map(Number));
  const isUnlocked = (ch) => done.has(ch);

  const priceCaps = [null, 100, 300, 500, 1000, 3000, 10000];

  return (
    <div className="page-container page-container--wide">
      {/* Хедер */}
      <header className="relative overflow-hidden rounded-3xl mb-6 p-6 md:p-8 bg-gradient-to-br from-yellow-500/10 via-transparent to-transparent border border-yellow-500/20">
        <div className="absolute -top-16 -right-16 w-56 h-56 rounded-full bg-yellow-400/10 blur-3xl pointer-events-none" />
        <div className="relative flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl md:text-4xl font-serif font-bold text-gray-900 dark:text-white tracking-wide">Рынок</h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Реальные котировки и оценка риска.</p>
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-gray-500 dark:text-gray-400 bg-white/70 dark:bg-[#1a1a1a] border border-gray-100 dark:border-gray-800 px-3 py-1.5 rounded-full backdrop-blur">
            <span className={`w-2 h-2 rounded-full ${marketDot}`} />
            {marketText}
          </div>
        </div>
      </header>

      {/* Реальный режим: тот же рынок T-Invest, но торговля через T-Start выключена. */}
      {isReal && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
          <span className="inline-flex items-center gap-2">
            <Landmark size={16} className="shrink-0" />
            <span>
              <strong>Реальный режим.</strong> Котировки и рынок — настоящие, но покупка и продажа через T-Start недоступны.
              {real.portfolio ? ` В реальном портфеле: ${real.positions.length} поз.` : ''}
            </span>
          </span>
          <Link to="/portfolio" className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-700">
            <ShieldCheck size={14} /> Открыть реальный портфель
          </Link>
        </div>
      )}

      {/* Дисклеймер */}
      <div className="flex items-start gap-2 p-3 rounded-xl mb-6 bg-gray-50 dark:bg-[#1a1a1a] text-gray-500 text-[11px] border border-gray-100 dark:border-gray-800">
        <AlertTriangle size={14} className="shrink-0 mt-0.5 text-yellow-500" />
        <p>Не является индивидуальной инвестиционной рекомендацией. Данные API Т-Инвест.</p>
      </div>

      {error && allTickers.length === 0 && (
        <div className="flex items-start gap-2 p-3 rounded-xl mb-6 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-xs border border-red-200 dark:border-red-900/40">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <p>Не удалось загрузить список акций ({error}). Попробуй обновить страницу позже.</p>
        </div>
      )}

      {/* Поиск */}
      <div className="flex items-center gap-3 mb-4 mt-2">
        <div className="flex items-center gap-2 p-3 rounded-xl bg-white dark:bg-[#1a1a1a] border border-gray-100 dark:border-gray-800 focus-within:border-yellow-400 focus-within:ring-2 focus-within:ring-yellow-400/20 transition-all flex-1">
          <Search size={18} className="text-gray-400" />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Поиск по тикеру или названию" className="bg-transparent outline-none w-full text-sm text-gray-900 dark:text-white placeholder-gray-500" />
        </div>
        <button onClick={() => setIsFilterOpen(true)} className="flex items-center gap-2 px-4 py-3 rounded-xl bg-white dark:bg-[#1a1a1a] border border-gray-100 dark:border-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-[#222] transition-colors shrink-0">
          <Filter size={18} />
          <span className="hidden sm:inline text-sm font-medium">Все фильтры</span>
        </button>
      </div>

      {/* Базовые фильтры — чипы */}
      <div className="flex flex-wrap gap-2 mb-4">
        <button
          onClick={() => { setPreset(null); }}
          className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${!preset ? 'bg-yellow-400 text-black' : 'bg-white dark:bg-[#1a1a1a] text-gray-600 dark:text-gray-300 border border-gray-100 dark:border-gray-800'}`}
        >Все</button>
        <button
          onClick={() => { setPreset('first_time'); trackEvent?.('Фильтр Для первого раза'); }}
          className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all inline-flex items-center gap-1 ${preset === 'first_time' ? 'bg-yellow-400 text-black' : 'bg-white dark:bg-[#1a1a1a] text-gray-600 dark:text-gray-300 border border-gray-100 dark:border-gray-800'}`}
        ><Sparkles size={12} /> Для первого раза</button>
        <button
          onClick={() => { setPreset('my'); }}
          className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${preset === 'my' ? 'bg-yellow-400 text-black' : 'bg-white dark:bg-[#1a1a1a] text-gray-600 dark:text-gray-300 border border-gray-100 dark:border-gray-800'}`}
        >Мои активы</button>

        {/* Цена до X */}
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white dark:bg-[#1a1a1a] border border-gray-100 dark:border-gray-800">
          <span className="text-xs text-gray-500">Цена до</span>
          <select
            value={priceMax == null ? '' : String(priceMax)}
            onChange={(e) => setPriceMax(e.target.value === '' ? null : Number(e.target.value))}
            className="bg-transparent text-xs font-semibold text-gray-800 dark:text-gray-200 outline-none"
          >
            {priceCaps.map((c) => <option key={String(c)} value={c == null ? '' : c}>{c == null ? 'Любая' : `${c} ₽`}</option>)}
          </select>
        </div>

        {/* Россия / Мир */}
        <div className="flex items-center rounded-full overflow-hidden border border-gray-100 dark:border-gray-800">
          <button onClick={() => setOnlyRu(true)} className={`px-3 py-1.5 text-xs font-semibold ${onlyRu ? 'bg-yellow-400 text-black' : 'bg-white dark:bg-[#1a1a1a] text-gray-600 dark:text-gray-300'}`}>Россия</button>
          <button
            onClick={() => { setOnlyRu(false); trackEvent?.('Попытка Мир'); }}
            className={`px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 ${!onlyRu ? 'bg-yellow-400 text-black' : 'bg-white dark:bg-[#1a1a1a] text-gray-400'}`}
          >{!onlyRu && <Lock size={10} />} Мир</button>
        </div>
      </div>

      {/* Подсказка кубика для «Для первого раза» */}
      {preset === 'first_time' && (
        <div className="mb-4 p-3 rounded-2xl bg-[#fdf8eb] dark:bg-[#2a2416] border border-yellow-100 dark:border-yellow-900/30 flex items-center gap-3">
          <Mascot outfitId={activeOutfit} size={40} />
          <p className="text-xs text-gray-700 dark:text-gray-300">Это понятные бизнесы: банки, магазины, связь. Начни с них — и смотри на график!</p>
        </div>
      )}

      {/* Отраслевые фильтры (обучающие) */}
      <div className="flex flex-wrap gap-2 mb-6">
        {SECTORS.map((s) => {
          const unlocked = isUnlocked(1);
          const active = sector === s.id;
          const Icon = SECTOR_ICONS[s.icon];
          return (
            <button
              key={s.id}
              onClick={() => {
                if (!unlocked) { trackEvent?.(`Закрыт сектор ${s.label}`); return; }
                setSector(active ? null : s.id);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 transition-all ${active ? 'bg-yellow-400 text-black' : unlocked ? 'bg-white dark:bg-[#1a1a1a] text-gray-600 dark:text-gray-300 border border-gray-100 dark:border-gray-800' : 'bg-gray-100 dark:bg-[#151515] text-gray-400 cursor-not-allowed'}`}
            >
              {!unlocked && <Lock size={10} />}
              {Icon ? <Icon size={13} /> : null}
              {s.label}
            </button>
          );
        })}
      </div>

      {/* Модалка «Все фильтры» (обучающие с замками) */}
      {isFilterOpen && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 w-full max-w-md rounded-3xl p-6 shadow-2xl relative">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">Фильтры</h2>
              <button onClick={() => setIsFilterOpen(false)} className="p-2 text-gray-400 hover:text-gray-900 dark:hover:text-white bg-gray-100 dark:bg-gray-800 rounded-full transition-colors"><X size={20} /></button>
            </div>

            <p className="text-[11px] uppercase font-bold text-gray-400 mb-2">Базовые</p>
            <div className="flex flex-col gap-2 mb-5">
              {PRESETS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => { setPreset(f.id); setIsFilterOpen(false); trackEvent?.(`Фильтр ${f.label}`); }}
                  className={`w-full text-left px-4 py-3 rounded-xl transition-all ${preset === f.id ? 'bg-yellow-400 text-black' : 'bg-gray-50 dark:bg-[#121212] text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-[#2a2a2a]'}`}
                >
                  <span className="text-sm font-medium">{f.label}</span>
                  <span className="block text-[11px] opacity-70">{f.hint}</span>
                </button>
              ))}
            </div>

            <p className="text-[11px] uppercase font-bold text-gray-400 mb-2">Открываются по главам</p>
            <div className="flex flex-col gap-2">
              {EDU.map((f) => {
                const unlocked = isUnlocked(f.unlockChapter);
                const active = preset === f.id;
                return (
                  <button
                    key={f.id}
                    disabled={!unlocked}
                    onClick={() => { setPreset(active ? null : f.id); setIsFilterOpen(false); trackEvent?.(`Фильтр ${f.label}`); }}
                    className={`w-full text-left px-4 py-3 rounded-xl transition-all ${!unlocked ? 'bg-gray-100 dark:bg-[#151515] text-gray-400 cursor-not-allowed' : active ? 'bg-yellow-400 text-black' : 'bg-gray-50 dark:bg-[#121212] text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-[#2a2a2a]'}`}
                  >
                    <span className="text-sm font-medium inline-flex items-center gap-1">
                      {!unlocked && <Lock size={12} />} {f.label}
                    </span>
                    <span className="block text-[11px] opacity-70">{unlocked ? f.text : 'Откроется после соответствующей главы истории.'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Сетка карточек */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {loading && allTickers.length === 0 ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="p-4 rounded-2xl bg-white dark:bg-[#1a1a1a] border border-gray-100 dark:border-gray-800 h-24 skeleton" />
          ))
        ) : displayStocks.length === 0 ? (
          <div className="col-span-full text-center py-10 text-gray-400 text-sm">
            {busy ? 'Загружаем цены…' : 'Нет акций под выбранные фильтры.'}
          </div>
        ) : (
          displayStocks.map((stock) => (
            <button
              key={stock.ticker}

              onClick={() => { trackEvent?.(`Клик по ${stock.ticker}`); if (stock.price != null) setDetailTicker(stock.ticker); }}
              className="group relative overflow-hidden w-full text-left p-4 rounded-2xl bg-white dark:bg-[#1a1a1a] border border-gray-100 dark:border-gray-800 hover:border-yellow-400/80 dark:hover:border-yellow-500/60 transition-all shadow-sm"
            >
              <div className="relative flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl flex items-center justify-center font-bold text-sm bg-gradient-to-br from-yellow-300 to-yellow-500 text-black shrink-0 shadow-inner">
                    {stock.ticker?.[0]}
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-gray-900 dark:text-white truncate">
                      {stock.ticker}
                      <span className="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400 truncate">{stock.name}</span>
                    </p>
                    <div className="mt-1">
                      <RiskPill level={stock.riskLevel} variant="dot" />
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <p className="font-bold text-gray-900 dark:text-white tabular-nums">{fmtPrice(stock.price)}</p>
                  <div className={`mt-1 inline-flex items-center gap-0.5 text-xs font-semibold px-1.5 py-0.5 rounded-md ${
                    stock.change == null ? 'text-gray-400'
                      : stock.change >= 0 ? 'text-green-600 dark:text-green-400 bg-green-500/10'
                        : 'text-red-600 dark:text-red-400 bg-red-500/10'
                  }`}>
                    {stock.change == null ? <Minus size={12} />
                      : stock.change >= 0 ? <ArrowUpRight size={13} />
                        : <ArrowDownRight size={13} />}
                    {stock.change != null ? fmtChange(stock.change) : '—'}
                  </div>
                </div>
              </div>

              {/* Подсказка кубика для подборки «Для первого раза» */}
              {preset === 'first_time' && hintFor(stock.ticker) && (
                <p className="mt-2 text-[11px] leading-snug text-gray-500 dark:text-gray-400 border-t border-gray-100 dark:border-gray-800 pt-2">
                  {hintFor(stock.ticker)}
                </p>
              )}
            </button>
          ))
        )}
      </div>

      {/* Маячок подгрузки */}
      <div ref={observerTarget} className="h-20 flex items-center justify-center mt-4">
        {refreshing && <Loader2 className="animate-spin text-yellow-500" size={24} />}
      </div>

      {/* Плавающий маскот */}
      <div className="fixed bottom-24 md:bottom-8 right-6 z-40 flex flex-col items-end">
        <button onClick={onOpenChat} className="w-16 h-16 rounded-full bg-[#fdf8eb] dark:bg-[#2a2416] shadow-[0_8px_30px_rgba(250,204,21,0.4)] flex items-center justify-center hover:scale-105 transition-transform">
          <Mascot outfitId={activeOutfit} size={48} />
        </button>
      </div>


      {/* Модалка карточки акции (AssetDetail) поверх навигации */}
      {detailTicker && (
        <div className="fixed inset-0 z-[100] overflow-y-auto bg-gray-50 dark:bg-[#0a0a0a]">
          <AssetDetail
            ticker={detailTicker}
            userData={userData}
            activeOutfit={activeOutfit}
            onClose={() => setDetailTicker(null)}
          />
        </div>
      )}

    </div>
  );
}
