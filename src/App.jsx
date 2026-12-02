import { useState, useEffect, useRef, lazy, Suspense, } from 'react';
import { BrowserRouter, Routes, Route, useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { ChevronLeft, Landmark } from 'lucide-react';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import Dashboard from './pages/Dashboard';
import Onboarding from './pages/Onboarding';
import Auth from './pages/Auth';
import { openSandboxAccount, fetchQuotes } from './services/invest';
import { getMe, putState, buyShares, sellShares } from './api/auth';
import { holdingQty } from './utils/portfolio';
import { sellExecutionPrice } from './utils/trade';
import { useUserStore } from './store/userStore';

const Market = lazy(() => import('./pages/Market'));
const Profile = lazy(() => import('./pages/Profile'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const Tournament = lazy(() => import('./pages/Tournament'));
const Portfolio = lazy(() => import('./pages/Portfolio'));
const AssetDetail = lazy(() => import('./pages/AssetDetail'));
const Story = lazy(() => import('./pages/Story'));
const Wardrobe = lazy(() => import('./pages/Wardrobe'));
const ChatModal = lazy(() => import('./components/ChatModal'));
const BuyModal = lazy(() => import('./components/BuyModal'));

function PageFallback() {
  return (
    <div className="min-h-[40vh] flex items-center justify-center">
      <div className="w-8 h-8 border-4 border-yellow-400 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

// Старый прямой адрес /real-account оставляем как alias: он включает режим
// реального счёта и открывает общий /portfolio. Отдельной страницы больше нет.
function RealAccountEntry({ userData }) {
  const setAccountMode = useUserStore((s) => s.setAccountMode);
  useEffect(() => {
    setAccountMode('real');
  }, [setAccountMode]);
  return <Portfolio userData={userData} />;
}

// Ключ идемпотентности сделки: повторный клик/ретрай с тем же ключом
// не исполнится на сервере второй раз (таблица trades).
function newClientOrderId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().replace(/-/g, '');
  } catch { /* старые браузеры */ }
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

// Пока нет цены — показываем каркас страницы (а не пустой чёрный экран).
function TradeLoading({ isSell, ticker, onBack }) {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0a0a0a]">
      <div className="max-w-3xl mx-auto p-4 md:p-8">
        <div className="flex items-center gap-3 mb-8">
          <button onClick={onBack} className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors">
            <ChevronLeft size={24} className="text-gray-900 dark:text-white" />
          </button>
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold text-gray-900 dark:text-white">{isSell ? 'Продажа' : 'Покупка'}</span>
            <span className="text-sm text-gray-500">{ticker}</span>
          </div>
        </div>
        <div className="h-64 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 flex flex-col items-center justify-center gap-3">
          <div className="w-8 h-8 border-4 border-yellow-400 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-gray-500">Загружаем котировку…</p>
        </div>
      </div>
    </div>
  );
}

function RealTradeBlocked({ ticker, isSell }) {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0a0a0a] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-3xl border border-emerald-200 bg-white p-6 text-center dark:border-emerald-500/30 dark:bg-[#1e1e1e]">
        <Landmark size={38} className="mx-auto mb-3 text-emerald-500" />
        <p className="text-lg font-bold text-gray-900 dark:text-white">
          Реальный счёт: {isSell ? 'продажа' : 'покупка'} недоступна
        </p>
        <p className="mt-2 text-sm text-gray-500">
          В режиме реального счёта T-Start работает только на чтение. Заявка по {ticker} не создана.
          Для тренировки переключись в песочницу в настройках.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <Link to="/portfolio" className="rounded-xl bg-yellow-400 px-4 py-3 text-sm font-bold text-black hover:bg-yellow-500">
            Открыть реальный портфель
          </Link>
          <Link to="/settings" className="rounded-xl bg-gray-100 px-4 py-3 text-sm font-bold text-gray-800 hover:bg-gray-200 dark:bg-white/10 dark:text-gray-200">
            Настройки режима
          </Link>
        </div>
      </div>
    </div>
  );
}

function TradePage({ userData, onTrade, trackEvent }) {
  const { ticker } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isSell = location.pathname.startsWith('/sell');
  const symbol = String(ticker || '').toUpperCase();

  // Кэш котировок: если открыли карточку на Маркете — цена уже есть,
  // и модалка сделки появляется мгновенно (без чёрного экрана).
  const cachedQuote = useUserStore((s) => s.quotes[symbol]);
  const setQuotes = useUserStore((s) => s.setQuotes);
  const accountMode = useUserStore((s) => s.accountMode);
  const [fresh, setFresh] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Синхронные ref'ы: state не успевает перерисоваться между двумя кликами.
  const busyRef = useRef(false);
  const attemptRef = useRef(null);

  useEffect(() => {
    if (accountMode === 'real') return undefined;
    let alive = true;
    fetchQuotes([symbol])
      .then((q) => {
        const item = q?.[0];
        if (!alive || !item) return;
        setFresh(item);
        // Обновляем кэш — следующая покупка/продажа откроется без ожидания.
        setQuotes({ ...useUserStore.getState().quotes, [symbol]: item });
      })
      .catch(() => { /* остаёмся на кэше */ });
    return () => { alive = false; };
  }, [symbol, setQuotes, accountMode]);

  if (accountMode === 'real') return <RealTradeBlocked ticker={symbol} isSell={isSell} />;

  const freshMatches = String(fresh?.ticker || '').toUpperCase() === symbol;
  const stock = freshMatches ? fresh : (cachedQuote?.price != null ? cachedQuote : null);

  // Прямой адрес /buy/:ticker не должен обходить экзамен: карточка и сервер
  // проверяют один и тот же флаг, поэтому здесь показываем тот же замок.
  if (!userData?.examPassed) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-[#0a0a0a] flex items-center justify-center p-6">
        <div className="max-w-md w-full p-6 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 text-center">
          <p className="text-lg font-bold text-gray-900 dark:text-white mb-2">Сначала экзамен по акции</p>
          <p className="text-sm text-gray-500 mb-5">Торговля откроется после мини-теста без ошибок в карточке бумаги.</p>
          <button
            onClick={() => navigate(`/asset/${symbol}`)}
            className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors"
          >
            Перейти к карточке {symbol}
          </button>
        </div>
      </div>
    );
  }

  if (!stock) return <TradeLoading isSell={isSell} ticker={symbol} onBack={() => navigate(-1)} />;

  // Сколько штук уже есть — для продажи больше этого не дадим выбрать.
  const owned = holdingQty(userData?.portfolioStocks, stock.ticker);
  const lot = Math.max(1, Math.floor(Number(stock.lot) || 1));
  // Брокер принимает только кратные лоту количества: шаг формы — лот.
  const ownedByLot = Math.floor(owned / lot) * lot;
  // Для покупки — сколько лотов влезает по балансу (сервер всё равно проверит).
  const affordable = Math.floor((Number(userData?.balance) || 0) / (Number(stock.price) || 1));
  const affordableByLot = Math.floor(affordable / lot) * lot;
  const maxQty = isSell ? ownedByLot : Math.min(500, Math.max(0, affordableByLot));
  const sellLockedReason = isSell && ownedByLot < 1
    ? (owned > 0
      ? `Для продажи нужно целое число лотов: 1 лот = ${lot} шт.`
      : 'У тебя нет этих бумаг в портфеле.')
    : '';

  return (
    <BuyModal
      key={`${isSell ? 'sell' : 'buy'}:${stock.ticker}`}
      stock={stock}
      activeOutfit={userData?.activeOutfit}
      mode={isSell ? 'sell' : 'buy'}
      balance={Number(userData?.balance) || 0}
      maxQty={maxQty}
      error={error || sellLockedReason}
      busy={busy}
      onBack={() => navigate(-1)}
      onBuy={async (s, qty) => {
        // Двойной клик: второй запрос не уходит, пока первый не завершился.
        if (busyRef.current) return;
        if (isSell && owned === 0) return;
        busyRef.current = true;
        const side = isSell ? 'sell' : 'buy';
        if (attemptRef.current?.qty !== qty || attemptRef.current?.side !== side) {
          attemptRef.current = { id: newClientOrderId(), qty, side };
        }
        setError('');
        setBusy(true);
        try {
          const r = await onTrade(s, qty, side, attemptRef.current.id);
          if (!r?.ok) {
            setError(r?.message || 'Не удалось выполнить сделку. Попробуй ещё раз.');
            return;
          }
          attemptRef.current = null;
          trackEvent?.(`${isSell ? 'Продажа' : 'Покупка'} ${s.ticker} x${qty}`);
          navigate(-1);
        } finally {
          setBusy(false);
          busyRef.current = false;
        }
      }}
    />
  );
}

export default function App() {
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [auth, setAuth] = useState('checking');
  const [authChecked, setAuthChecked] = useState(false);

  const userData = useUserStore((s) => s.userData);
  const accountMode = useUserStore((s) => s.accountMode);
  const isDark = useUserStore((s) => s.isDark);
  const setIsDark = useUserStore((s) => s.setIsDark);
  const hasHydrated = useUserStore((s) => s._hasHydrated);
  const onboardingDone = useUserStore((s) => s.onboardingDone);
  const serverUser = useUserStore((s) => s.serverUser);
  const completeOnboarding = useUserStore((s) => s.completeOnboarding);
  const trackEventAction = useUserStore((s) => s.trackEvent);
  const executeTradeAction = useUserStore((s) => s.executeTrade);
  const completeChapterAction = useUserStore((s) => s.completeChapter);
  const setSandboxAccountId = useUserStore((s) => s.setSandboxAccountId);
  const setUserDataAction = useUserStore((s) => s.setUserData);
  const syncOutfits = useUserStore((s) => s.syncOutfits);
  const touchStreak = useUserStore((s) => s.touchStreak);
  const sellStock = useUserStore((s) => s.sellStock);
  const applyEconomy = useUserStore((s) => s.applyEconomy);
  const applyServerState = useUserStore((s) => s.applyServerState);
  const resetStoreAccount = useUserStore((s) => s.resetAccount);
  const setServerUser = useUserStore((s) => s.setUser);

  // Снимок серверного состояния из /api/me: прогресс глав/экзамена хранится в БД,
  // поэтому при входе с другого устройства он должен подтянуться, а не остаться «локальным».
  const [serverState, setServerState] = useState(null);
  // Один раз применяем снимок сервера; до этого PUT /api/state не отправляем.
  const serverStateAppliedRef = useRef(false);
  // Тот же пользователь, что и в локальном кэше: можно сохранить его
  // несинхронизированные главы. Для нового аккаунта merge выключен.
  const sameUserRef = useRef(false);

  useEffect(() => {
    if (isDark) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [isDark]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await getMe();
        if (cancelled) return;
        if (data?.user) {
          // Кэш IndexedDB мог остаться от другого аккаунта. Пока серверный
          // снимок этого пользователя не применён, чужой прогресс не используем.
          const cachedUser = useUserStore.getState().serverUser;
          sameUserRef.current = cachedUser?.id === data.user.id;
          if (!sameUserRef.current) {
            resetStoreAccount();
            setServerUser(data.user);
            serverStateAppliedRef.current = false;
          }
          setAuth('ok');
          if (data.state) setServerState(data.state);
        } else {
          setAuth('required');
        }
      } catch (e) {
        if (e?.code === 'ACCOUNTS_DISABLED' || e?.status === 503) setAuth('disabled');
        else setAuth('required');
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => { cancelled = true; };
  }, [resetStoreAccount, setServerUser]);

  useEffect(() => {
    if (hasHydrated && userData) { syncOutfits(); touchStreak(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasHydrated]);

  // Один раз применяем серверный снимок прогресса (главы/экзамен/экономика).
  // Ждём userData: локальный профиль может создаваться чуть позже ответа /api/me.
  useEffect(() => {
    if (!userData || !serverState || serverStateAppliedRef.current) return;
    serverStateAppliedRef.current = true;
    applyServerState(serverState, { mergeChapters: sameUserRef.current });
  }, [userData, serverState, applyServerState]);

  // ---- Авто-синхронизация прогресса с сервером (user_state) ----
  // Отправляем ТОЛЬКО то, что клиент вправе менять (прогресс/цели/настройки).
  // Баланс, портфель, deals, наряды и sandboxAccountId считает сервер:
  // попытка прислать их → 403 FORBIDDEN_FIELD (см. server/state.mjs).
  const SYNC_FIELDS = [
    'name', 'bio', 'avatar',
    'chaptersDone', 'achievements', 'champion', 'daysStreak', 'lastStreakDate',
    'goal', 'goalSum', 'activeOutfit', 'friendInvites', 'analytics',
  ];
  const lastSyncRef = useRef('');
  const syncTimerRef = useRef(null);

  useEffect(() => {
    // Пока снимок /api/me этой сессии не применён, PUT не отправляем:
    // иначе старый IndexedDB мог бы перезаписать серверный прогресс.
    if (auth !== 'ok' || !hasHydrated || !userData || !serverStateAppliedRef.current) return;
    const snapshot = {};
    for (const k of SYNC_FIELDS) if (userData[k] !== undefined) snapshot[k] = userData[k];
    const serialized = JSON.stringify(snapshot);
    if (serialized === lastSyncRef.current) return; // ничего не изменилось
    lastSyncRef.current = serialized;

    clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      putState(snapshot)
        // Ответ сервера содержит нормализованную правду: обновляем экономику из неё.
        .then((r) => { if (r?.state) applyEconomy(r.state); })
        .catch(() => { /* офлайн/ошибка — не мешаем игре */ });
    }, 1200);

    return () => clearTimeout(syncTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userData, auth, hasHydrated]);

  // Fallback-создание локального профиля, чтобы НЕ зацикливать онбординг:
  // - auth==='disabled' (аккаунты выключены на сервере): создаём локального игрока;
  // - auth==='ok', но данных нет (вошёл, а IndexedDB пустой): создаём из логина.
  useEffect(() => {
    if (!hasHydrated || !onboardingDone || userData) return;
    if (auth === 'disabled') {
      completeOnboarding('Инвестор', 'Просто попробовать');
    } else if (auth === 'ok') {
      completeOnboarding(serverUser?.username || 'Инвестор', 'Просто попробовать');
    }
  }, [hasHydrated, onboardingDone, userData, auth, serverUser, completeOnboarding]);

  const trackEvent = (eventName) => trackEventAction(eventName);

  const handleChapterComplete = (chapterId) => {
    completeChapterAction(chapterId);
    syncOutfits();
  };

  // После входа/регистрации подтягиваем серверный прогресс (главы/экзамен),
  // а не только ставим auth=ok: иначе прогресс оставался из локального кэша.
  const handleAuthed = async () => {
    setAuth('ok');
    try {
      const data = await getMe();
      if (data?.user && data.state) {
        // Новый вход — снимок применяем заново (мог быть уже применён в этой сессии).
        serverStateAppliedRef.current = false;
        setServerState(data.state);
      }
    } catch { /* офлайн — локальный кэш остаётся */ }
  };

  const openRealAccount = async () => {
    try {
      const accountId = await openSandboxAccount();
      setSandboxAccountId(accountId);
      trackEventAction('Создан счёт песочницы');
      return { ok: true, accountId };
    } catch (e) {
      console.warn('openRealAccount failed:', e.message);
      trackEventAction(`Ошибка открытия счёта: ${e.message}`);
      return { ok: false, reason: e.message };
    }
  };

  // Единая точка исполнения сделки. Сначала СЕРВЕР (/api/trade): только он считает
  // цену по котировке MOEX, баланс, портфель — в транзакции и с журналом в БД.
  // Клиент присылает тикер/кол-во, но не цену и не итог.
  const tradeAction = async (stock, qty = 1, side = 'buy', clientOrderId = null) => {
    // Реальный контур read-only: даже если кнопка где-то осталась, заявка
    // не дойдёт ни до /api/trade, ни до песочницы T-Invest.
    if (accountMode === 'real') {
      return {
        ok: false,
        code: 'REAL_READ_ONLY',
        message: 'В реальном режиме сделки через T-Start отключены. Переключись в песочницу.',
      };
    }
    const ticker = String(stock?.ticker || '').toUpperCase();
    const count = Math.max(1, Math.floor(Number(qty) || 1));
    const unit = Number(stock?.priceExact ?? stock?.price) || 0;
    try {
      const r = side === 'sell'
        ? await sellShares(ticker, count, clientOrderId)
        : await buyShares(ticker, count, clientOrderId);
      if (r?.economy) applyEconomy(r.economy);
      syncOutfits();
      return { ok: true, economy: r?.economy || null, price: r?.price ?? unit, qty: r?.qty ?? count, replayed: r?.replayed === true };
    } catch (e) {
      // Аккаунты выключены на сервере (нет БД/JWT) — режим локальной разработки:
      // считаем в IndexedDB, чтобы игра оставалась работоспособной.
      if (e?.code === 'ACCOUNTS_DISABLED' || e?.status === 503) {
        // Локальный режим повторяет серверную цену: у продажи расходы уже внутри.
        const localUnit = side === 'sell' ? sellExecutionPrice(unit) : unit;
        if (side === 'sell') sellStock(stock, localUnit, count);
        else executeTradeAction(stock, localUnit, count);
        syncOutfits();
        return { ok: true, local: true, price: localUnit, qty: count };
      }
      return { ok: false, code: e?.code || 'TRADE_FAILED', message: e?.message || 'Не удалось выполнить сделку.' };
    }
  };

  if (!hasHydrated || !authChecked || auth === 'checking') {
    return (
      <div className={`min-h-screen flex items-center justify-center ${isDark ? 'bg-[#121212]' : 'bg-gray-50'}`}>
        <div className="w-10 h-10 border-4 border-yellow-400 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // === ВСЁ ВНУТРИ BrowserRouter ===
  return (
    <BrowserRouter>
      {/* 1. Если онбординг не пройден — показываем его. */}
      {!onboardingDone ? (
        <Onboarding />
      ) : auth === 'required' ? (
        /* 2. Если онбординг пройден, но не авторизован — Auth. */
        <Auth onAuthed={handleAuthed} />
      ) : !userData ? (
        /* 3. Данных ещё нет — эффект выше создаст локальный профиль (без цикла онбординга). */
        <div className={`min-h-screen flex items-center justify-center ${isDark ? 'bg-[#121212]' : 'bg-gray-50'}`}>
          <div className="w-10 h-10 border-4 border-yellow-400 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        /* 4. Основное приложение. */
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/*" element={
              <Layout isDark={isDark} setIsDark={setIsDark} onOpenChat={() => { trackEvent('Открыт чат'); setIsChatOpen(true); }}>
                <Suspense fallback={<PageFallback />}>
                  <ErrorBoundary>
                    <Routes>
                      <Route path="/" element={<Dashboard userData={userData} onOpenChat={() => setIsChatOpen(true)} trackEvent={trackEvent} />} />
                      <Route path="/portfolio" element={<Portfolio userData={userData} />} />
                      <Route path="/real-account" element={<RealAccountEntry userData={userData} />} />
                      <Route path="/asset/:ticker" element={<AssetDetail userData={userData} activeOutfit={userData?.activeOutfit} />} />
                      <Route path="/market" element={<Market onOpenChat={() => setIsChatOpen(true)} trackEvent={trackEvent} userData={userData} activeOutfit={userData?.activeOutfit} />} />
                      <Route path="/buy/:ticker" element={<TradePage onTrade={tradeAction} userData={userData} trackEvent={trackEvent} />} />
                      <Route path="/sell/:ticker" element={<TradePage onTrade={tradeAction} userData={userData} trackEvent={trackEvent} />} />
                      <Route path="/wardrobe" element={<Wardrobe />} />
                      <Route path="/profile" element={<Profile userData={userData} />} />
                      <Route path="/settings" element={<SettingsPage userData={userData} />} />
                      <Route path="/tournament" element={<Tournament userData={userData} updateUserData={setUserDataAction} trackEvent={trackEvent} />} />
                      <Route path="/story" element={
                        <Story
                          userData={userData}
                          trackEvent={trackEvent}
                          chaptersDone={userData.chaptersDone || []}
                          onChapterComplete={handleChapterComplete}
                          onOpenRealAccount={openRealAccount}
                        />
                      } />
                    </Routes>
                  </ErrorBoundary>
                </Suspense>
                {isChatOpen && (
                  <ErrorBoundary>
                    <Suspense fallback={null}>
                      <ChatModal
                        onClose={() => setIsChatOpen(false)}
                        userData={userData}
                        onTrade={tradeAction}
                        readOnly={accountMode === 'real'}
                        trackEvent={trackEvent}
                      />
                    </Suspense>
                  </ErrorBoundary>
                )}
              </Layout>
            } />
          </Routes>
        </Suspense>
      )}
    </BrowserRouter>
  );
}