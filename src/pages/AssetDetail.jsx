import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ChevronLeft, Loader2, Lock, TrendingUp, TrendingDown, GraduationCap } from 'lucide-react';
import { createChart, CandlestickSeries } from 'lightweight-charts';
import { fmtPrice, fmtChange } from '../utils/format';
import { holdingQty } from '../utils/portfolio';
import Mascot from '../components/Mascot';
import RiskPill from '../components/ui/RiskPill';
import MarketStatusPill from '../components/MarketStatusPill';
import StockExam from '../components/StockExam';
import { useUserStore } from '../store/userStore';
import { useAccountMode } from '../hooks/useAccountMode';
import { useRealAccount } from '../hooks/useRealAccount';
import RealAccountBadge from '../components/real/RealAccountBadge';
import { fmtMoney } from '../components/real/format';
import { submitExam } from '../api/auth';
import { fetchRisk } from '../services/invest';
import { fetchQuotes } from '../api/invest/quotes';
import { fetchCandles } from '../api/invest/candles';
import { fetchBrand } from '../api/invest/brand';

// --- СВЕЧНОЙ ГРАФИК (Lightweight Charts) ---
// График создаётся ОДИН раз, а смена таймфрейма только обновляет данные:
// поэтому страница не «перезагружается» и график не мигает.
const CandleChart = ({ data, interval }) => {
  const chartContainerRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return undefined;

    const chart = createChart(el, {
      layout: {
        background: { color: 'transparent' },
        textColor: '#9CA3AF',
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.05)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.05)' },
      },
      width: el.clientWidth,
      height: 220,
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.1)',
      },
    });

    const candlestickSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#22c55e',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#22c55e',
      wickDownColor: '#ef4444',
    });

    chartRef.current = chart;
    seriesRef.current = candlestickSeries;

    const resize = () => chart.applyOptions({ width: el.clientWidth });
    let observer = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(resize);
      observer.observe(el);
    } else {
      window.addEventListener('resize', resize);
    }

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !Array.isArray(data) || data.length === 0) return;

    // Часовые свечи нельзя приводить к 'YYYY-MM-DD' — они схлопнутся в одну точку.
    // Для интрадей используем UNIX-секунды, для дневных/недельных — дату.
    const intraday = interval === 'CANDLE_INTERVAL_HOUR';
    const pad = (n) => String(n).padStart(2, '0');
    const byTime = new Map();

    for (const c of data) {
      const ts = new Date(c.time).getTime();
      if (!Number.isFinite(ts)) continue;
      const d = new Date(ts);
      // Дату берём в UTC — брокер отдаёт начало торгового дня в UTC, иначе
      // в отрицательных часовых поясах свеча «съезжала» бы на день назад.
      const time = intraday
        ? Math.floor(ts / 1000)
        : `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
      byTime.set(time, { ts, time, open: c.open, high: c.high, low: c.low, close: c.close });
    }

    const rows = [...byTime.values()]
      .sort((a, b) => a.ts - b.ts)
      .map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));

    if (rows.length === 0) return;
    series.setData(rows);
    chartRef.current?.timeScale().fitContent();
  }, [data, interval]);

  return <div ref={chartContainerRef} className="w-full" style={{ height: 220 }} />;
};

// Плашка для ещё закрытых блоков. Экзамен — единственная проверка: главы
// путешествия больше не открывают блоки по номерам, они нужны, чтобы выучить тему.
function LockedNotice({ onOpen, title = 'Откроется после экзамена по акции', subtitle = 'Пройди мини-тест без ошибок — откроются все блоки и кнопки торговли.' }) {
  return (
    <div className="mb-6 p-5 rounded-2xl border-2 border-dashed border-yellow-500/30 bg-yellow-50 dark:bg-yellow-900/10 text-center">
      <Lock size={22} className="text-yellow-500 mx-auto mb-2" />
      <p className="text-sm font-medium text-gray-900 dark:text-white">{title}</p>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{subtitle}</p>
      <button onClick={onOpen} className="mt-3 text-xs font-bold text-yellow-600 dark:text-yellow-500 underline">
        Пройти экзамен
      </button>
    </div>
  );
}

// --- ОСНОВНОЙ КОМПОНЕНТ ---
export default function AssetDetail({ userData, activeOutfit, ticker: tickerProp, onClose }) {
  const params = useParams();
  const ticker = String(tickerProp || params.ticker || '').toUpperCase();
  const navigate = useNavigate();
  const setQuotes = useUserStore((s) => s.setQuotes);
  const unlockExam = useUserStore((s) => s.unlockExam);
  const { isReal } = useAccountMode();
  // Контур рыночных данных строго по режиму: песочница → sandbox API,
  // реальный счёт → боевой рынок. Смешивать их нельзя.
  const market = isReal ? 'real' : 'sandbox';
  const real = useRealAccount({ enabled: isReal, includeOperations: false });

  const examPassed = userData?.examPassed === true;
  // В реальном режиме карточка открыта для просмотра: экзамен нужен только
  // игровой торговле, а кнопки сделок здесь всё равно отключены.
  const unlocked = examPassed || isReal;
  const riskUnlocked = unlocked;
  const chartUnlocked = unlocked;
  const portfolioUnlocked = unlocked;
  const companyUnlocked = unlocked;
  const buyUnlocked = unlocked && !isReal;
  const sellUnlocked = unlocked && !isReal;
  const realPosition = useMemo(
    () => real.positions.find((p) => String(p.ticker || '').toUpperCase() === ticker) || null,
    [real.positions, ticker],
  );
  const realQty = useMemo(
    () => (realPosition ? Number(realPosition.quantity) || 0 : 0),
    [realPosition],
  );
  // Денежная позиция (рубли/валюта) — не бумага: у неё нет свечей. Показываем
  // это явно, а не «нет данных за период» после 404 от T-Invest.
  const chartDisabled = isReal && realPosition?.instrumentType === 'currency';
  const realInstrumentId = isReal ? (realPosition?.instrumentUid || realPosition?.figi || '') : '';
  const ownedQty = isReal ? realQty : holdingQty(userData?.portfolioStocks, ticker);

  // Если по реальной бумаге нет котировки в формате MOEX (например, фонд или
  // облигация с другим тикером), карточка всё равно должна открыться: берём
  // название/цену из брокерского портфеля. Песочница сюда не подмешивается.
  const realStock = useMemo(() => {
    if (!realPosition) return null;
    const current = Number(realPosition.currentPrice);
    const avg = Number(realPosition.averagePrice);
    const value = Number(realPosition.value);
    const qty = Number(realPosition.quantity) || 0;
    const fromValue = value > 0 && qty > 0 ? value / qty : 0;
    const price = current > 0 ? current : (avg > 0 ? avg : fromValue);
    if (!(price > 0)) return null;
    return {
      ticker,
      name: realPosition.name || ticker,
      price,
      priceExact: price,
      change: null,
      lot: Math.max(1, Math.floor(Number(realPosition.lot) || 1)),
      currency: realPosition.currency || 'rub',
      realOnly: true,
    };
  }, [realPosition, ticker]);
  // Котировка уже могла быть загружена на Маркете — открываем карточку мгновенно.
  const cachedQuote = useUserStore((s) => s.quotes[ticker]);

  const [stock, setStock] = useState(cachedQuote?.price != null ? cachedQuote : null);
  // В реальном режиме показываем брокерскую позицию, даже если биржевой
  // котировки по этому тикеру нет. В песочнице fallback не применяется.
  // Пустой ответ котировок (`price: null`) — не повод показывать «—»,
  // если бумага реально лежит на счёте: берём цену из брокерской позиции.
  const hasQuote = stock && (Number(stock.priceExact ?? stock.price) > 0 || stock.change != null);
  const viewStock = isReal
    ? (hasQuote ? stock : (realStock || (real.accessError ? null : stock)))
    : stock;
  const currency = String(viewStock?.currency || 'rub').toUpperCase();
  const displayPrice = (value) => (isReal && currency !== 'RUB'
    ? fmtMoney(value, currency)
    : fmtPrice(value));
  const [candles, setCandles] = useState(null);
  const [candleInterval, setCandleInterval] = useState('CANDLE_INTERVAL_DAY');
  const [candleMeta, setCandleMeta] = useState(null);
  const [candleError, setCandleError] = useState('');
  const [brand, setBrand] = useState(null);
  // Флаг «котировка уже загружалась» (не путать с «есть цена»): так мы отличаем
  // «ещё грузим» от «тикера нет».
  const [stockLoaded, setStockLoaded] = useState(cachedQuote?.price != null);
  // Какой таймфрейм сейчас грузится: null — ничего не ждём.
  const [pendingTimeframe, setPendingTimeframe] = useState(chartUnlocked ? 'month' : null);
  const [timeframe, setTimeframe] = useState('month');
  const [examOpen, setExamOpen] = useState(false);
  const candlesLoading = pendingTimeframe !== null && !chartDisabled;

  // 1. Котировка: один раз на тикер. Кладём в общий кэш, чтобы /buy открывался мгновенно.
  useEffect(() => {
    let alive = true;
    fetchQuotes([ticker], market)
      .then((quotes) => {
        if (!alive) return;
        const item = quotes?.[0] || null;
        setStock(item);
        if (item) setQuotes({ ...useUserStore.getState().quotes, [ticker]: item }, market);
      })
      .catch(() => { if (alive) setStock(null); })
      .finally(() => { if (alive) setStockLoaded(true); });
    return () => { alive = false; };
  }, [ticker, market, setQuotes]);

  // 1b. Риск грузится отдельно (90 дней свечей, серверный кэш 6 часов):
  // цена карточки не должна ждать этот тяжёлый запрос.
  useEffect(() => {
    let alive = true;
    fetchRisk([ticker], market)
      .then((risks) => {
        if (!alive || !risks?.[0]) return;
        setStock((prev) => (prev ? { ...prev, ...risks[0] } : prev));
      })
      .catch(() => { /* нет оценки — покажем «риск н/д» */ });
    return () => { alive = false; };
  }, [ticker, market]);

  // 2. О компании — отдельно от графика, чтобы смена таймфрейма не трогала блок.
  useEffect(() => {
    if (!companyUnlocked) return undefined;
    let alive = true;
    fetchBrand(ticker, market)
      .then((b) => { if (alive) setBrand(b); })
      .catch(() => { if (alive) setBrand(null); });
    return () => { alive = false; };
  }, [ticker, companyUnlocked, market]);

  // 3. Свечи: смена таймфрейма грузит только график. Старые свечи остаются
  //    на экране (с полупрозрачной подложкой), страница не «перезагружается».
  useEffect(() => {
    if (!chartUnlocked || chartDisabled) return undefined;
    let alive = true;
    fetchCandles(ticker, timeframe, realInstrumentId, market)
      .then((res) => {
        if (!alive) return;
        setCandles(res.candles);
        setCandleInterval(res.interval);
        setCandleMeta({ timeframe: res.timeframe, label: res.label, hint: res.hint, count: res.candles.length, source: res.source });
      })
      .catch(() => {
        if (!alive) return;
        setCandles([]);
        setCandleError('Не удалось загрузить свечи за этот период.');
      })
      .finally(() => { if (alive) setPendingTimeframe(null); });
    return () => { alive = false; };
  }, [ticker, chartUnlocked, timeframe, chartDisabled, realInstrumentId, market]);

  // Смена таймфрейма — обычный обработчик: индикатор загрузки включается сразу,
  // а страница остаётся на месте (никакого полноэкранного спиннера).
  const chooseTimeframe = (tf) => {
    if (tf === timeframe) return;
    // Старый график не оставляем: при ошибке сети иначе кажется, что кнопка
    // не сработала и все таймфреймы показывают одно и то же.
    setCandles(null);
    setCandleError('');
    setCandleMeta(null);
    setPendingTimeframe(tf);
    setTimeframe(tf);
  };

  if (isReal && real.loading && !hasQuote) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="animate-spin" /></div>;
  }
  if (!viewStock && !stockLoaded) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="animate-spin" /></div>;
  }
  if (!viewStock) {
    // В реальном режиме не показываем «акция не найдена» без объяснения:
    // возможно, просто не подтверждён доступ к брокерскому счёту.
    if (isReal && real.accessError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-sm text-gray-600 dark:text-gray-300">Нет доступа к реальному счёту — карточку бумаги открыть нельзя.</p>
          <Link to="/settings" className="text-sm font-bold text-yellow-600 underline dark:text-yellow-500">
            Ввести код доступа
          </Link>
        </div>
      );
    }
    return <div className="min-h-screen flex items-center justify-center">Акция не найдена</div>;
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0a0a0a] pb-24">
      {/* Хедер с кнопкой Назад */}
      <header className="sticky top-0 z-40 bg-gray-50/80 dark:bg-[#0a0a0a]/80 backdrop-blur-md px-4 py-3 flex items-center gap-3">
        <button onClick={() => (onClose ? onClose() : navigate(-1))} className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors">
          <ChevronLeft size={24} className="text-gray-900 dark:text-white" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold text-gray-900 dark:text-white">{viewStock.name || viewStock.ticker}</h1>
          <p className="flex items-center gap-2 text-xs text-gray-500">
            <span className="truncate">{viewStock.ticker}</span>
            {isReal ? <RealAccountBadge className="shrink-0" /> : null}
          </p>
        </div>
        <MarketStatusPill />
      </header>

      <div className="max-w-3xl mx-auto px-4">
        {/* Блок 1: Цена и Изменение */}
        <div className="flex items-baseline gap-2 mb-2 mt-4">
          <span className="text-4xl font-bold text-gray-900 dark:text-white">{displayPrice(viewStock.price)}</span>
          {viewStock.change != null && (
            <span className={`text-sm font-medium flex items-center gap-1 ${viewStock.change >= 0 ? 'text-green-500' : 'text-red-500'}`}>
              {viewStock.change >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
              {fmtChange(viewStock.change)} сегодня
            </span>
          )}
        </div>

        {/* Экзамен по акции: единственная проверка, открывающая блоки и торговлю.
            В реальном режиме карточка только для чтения — экзамен не нужен. */}
        {!examPassed && !isReal && (
          <div className="mb-6 p-4 rounded-2xl border border-yellow-500/30 bg-gradient-to-r from-yellow-50 to-orange-50 dark:from-[#2a2416] dark:to-[#2a1f16]">
            <div className="flex items-start gap-3 mb-3">
              <GraduationCap size={22} className="text-yellow-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-gray-900 dark:text-white">Экзамен по акции</p>
                <p className="text-xs text-gray-500">
                  Сначала изучай темы в путешествии, а когда будешь готов — сдай экзамен без ошибок.
                  После этого откроются все блоки карточки и кнопки торговли.
                </p>
              </div>
            </div>
            <button
              onClick={() => setExamOpen(true)}
              className="w-full bg-yellow-400 text-black font-bold py-2.5 rounded-xl hover:bg-yellow-500 transition-colors"
            >
              Пройти экзамен
            </button>
          </div>
        )}

        {/* Блок 2: Оценка риска по волатильности и просадке */}
                {riskUnlocked ? (
          <div className="mb-6 p-4 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between">
              <span className="text-xs text-gray-500">Оценка риска</span>
              <RiskPill level={viewStock.riskLevel} />
            </div>
            {viewStock.riskNote && <p className="text-xs text-gray-500 mt-2">{viewStock.riskNote}</p>}
          </div>
        ) : (
          <LockedNotice onOpen={() => setExamOpen(true)} />
        )}

        {/* Блок 3: График */}
        {chartUnlocked ? (
          <div className="mb-6">
            <div className="flex gap-2 mb-4 overflow-x-auto no-scrollbar">
              {['day', 'week', 'month', 'year'].map((tf) => (
                <button
                  key={tf}
                  onClick={() => chooseTimeframe(tf)}
                  className={`px-4 py-1.5 rounded-full text-xs font-medium ${
                    timeframe === tf ? 'bg-yellow-400 text-black' : 'bg-white dark:bg-[#1e1e1e] text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-800'
                  }`}
                >
                  {tf === 'day' ? 'День' : tf === 'week' ? 'Неделя' : tf === 'month' ? 'Месяц' : 'Год'}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-gray-500">
              <span>
                {candleMeta ? `${candleMeta.label} · ${candleMeta.hint}` : 'Выбранный период'}
              </span>
              {candleMeta && !candlesLoading && <span>{candleMeta.count} свечей</span>}
            </div>
            <div className="relative bg-white dark:bg-[#1e1e1e] rounded-2xl border border-gray-100 dark:border-gray-800 p-4">
              <div className={`transition-opacity duration-300 ${candlesLoading ? 'opacity-40' : 'opacity-100'}`}>
                {candles && candles.length > 0 && !chartDisabled ? (
                  <CandleChart data={candles} interval={candleInterval} />
                ) : (
                  <div className="flex items-center justify-center text-gray-400 text-sm" style={{ height: 220 }}>
                    {chartDisabled
                      ? 'Для денежной позиции график не строится'
                      : candlesLoading ? 'Загружаем свечи…' : candleError || 'Нет данных за этот период'}
                  </div>
                )}
              </div>
              {candlesLoading && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <Loader2 size={22} className="animate-spin text-yellow-500" />
                </div>
              )}
            </div>
          </div>
        ) : (
          <LockedNotice
            onOpen={() => setExamOpen(true)}
            title="График откроется после экзамена по акции"
            subtitle="Пройди мини-тест без ошибок — и увидишь свечи, блоки и кнопки торговли."
          />
        )}

        {/* Блок 4: У меня в портфеле */}
        {portfolioUnlocked ? (
          <div className="mb-6 p-4 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800">
            <p className="text-xs text-gray-500 mb-1">{isReal ? 'У меня на реальном счёте' : 'У меня в портфеле'}</p>
            {isReal && real.loading && !real.portfolio ? (
              <p className="text-sm text-gray-500">Загружаем реальный портфель…</p>
            ) : isReal && real.accessError ? (
              <p className="text-sm text-gray-500">
                Нет доступа к реальному счёту. <Link to="/settings" className="font-bold text-yellow-600 underline dark:text-yellow-500">Ввести код</Link>
              </p>
            ) : ownedQty > 0 ? (
              <>
                <p className="text-lg font-bold text-gray-900 dark:text-white">
                  {ownedQty} шт.
                </p>
                <p className="text-sm text-green-500">Стоимость: {displayPrice(viewStock.price * ownedQty)}</p>
              </>
            ) : (
              <p className="text-sm text-gray-500">
                {isReal ? 'На реальном счёте нет этой бумаги' : 'У меня в портфеле нет акций'}
              </p>
            )}
          </div>
        ) : (
          <LockedNotice onOpen={() => setExamOpen(true)} />
        )}

        {/* Блок 5: О компании */}
        {companyUnlocked ? (
          <div className="mb-6 p-4 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800">
            <h3 className="font-bold text-gray-900 dark:text-white mb-2">О компании</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {brand?.description || viewStock.name || 'Описание недоступно'}
            </p>
          </div>
        ) : (
          <LockedNotice onOpen={() => setExamOpen(true)} />
        )}

        {/* Блок 6: кнопки торговли только в песочнице. */}
        {isReal ? (
          <div className="mt-8 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
            <p className="font-bold">Реальный счёт: только просмотр</p>
            <p className="mt-1 text-xs opacity-90">
              Покупка и продажа через T-Start отключены. Реальные заявки не отправляются —
              это защита контура, а не временная ошибка.
            </p>
            <Link to="/settings" className="mt-3 inline-flex text-xs font-bold underline">
              Настройки режима и доступа
            </Link>
          </div>
        ) : (
          <div className="flex gap-3 mt-8">
            {buyUnlocked && (
              <button onClick={() => { onClose?.(); navigate(`/buy/${viewStock.ticker}`); }} className="flex-1 bg-gradient-to-r from-yellow-400 to-orange-500 text-black font-bold py-4 rounded-2xl hover:brightness-110 transition-all shadow-lg">
                Купить
              </button>
            )}
            {sellUnlocked && (
              <button onClick={() => { onClose?.(); navigate(`/sell/${viewStock.ticker}`); }} className="flex-1 bg-gradient-to-r from-red-500 to-pink-500 text-white font-bold py-4 rounded-2xl hover:brightness-110 transition-all shadow-lg">
                Продать
              </button>
            )}
          </div>
        )}
        {!examPassed && !isReal && (
          <div className="mt-4">
            <LockedNotice
              onOpen={() => setExamOpen(true)}
              title="Кнопки торговли откроются после экзамена"
              subtitle="Сдай экзамен по акции — и сможешь покупать и продавать бумаги."
            />
          </div>
        )}

        {isReal && viewStock?.marketSource === 'sandbox' ? (
          <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            Рыночные данные пришли из песочницы T-Invest: на сервере не задан реальный токен
            (<code>MCP_TOKEN</code> или <code>TINVEST_MARKET_TOKEN</code>). Цены и график могут быть неактуальными.
          </div>
        ) : null}
        <p className="text-[10px] text-gray-400 text-center mt-3">
          {isReal
            ? `Котировки T-Invest API${viewStock?.marketSource && viewStock.marketSource !== 'sandbox' ? ' (реальный рынок)' : ''}. Реальный счёт — только просмотр. Не является ИИР.`
            : 'Котировки T-Invest API. Сделки — в тестовой песочнице. Не является ИИР.'}
        </p>
      </div>

      {/* Экзамен: мини-тест, открывающий блоки и торговлю */}
      <StockExam
        open={examOpen}
        onClose={() => setExamOpen(false)}
        onPass={async (answers) => {
          let server = null;
          try {
            const r = await submitExam(answers);
            server = r;
            if (!r?.passed) {
              return {
                ok: false,
                server: r,
                message: `Правильных ответов ${r?.score ?? 0} из ${r?.total ?? '?'}. Нужно без ошибок.`,
              };
            }
          } catch (e) {
            // Локальная разработка без БД: сервер не может проверить ответы,
            // но игра остаётся работоспособной.
            if (!(e?.code === 'ACCOUNTS_DISABLED' || e?.status === 503)) {
              return { ok: false, message: e?.message || 'Не удалось отправить ответы на проверку.' };
            }
          }
          // После сдачи график догрузится сразу, с индикатором загрузки.
          setPendingTimeframe(timeframe);
          unlockExam();
          return { ok: true, server };
        }}
      />

      {/* Плавающий маскот */}
      <div className="fixed bottom-24 right-6 z-40">
        <Mascot outfitId={activeOutfit} size={64} />
      </div>
    </div>
  );
}
