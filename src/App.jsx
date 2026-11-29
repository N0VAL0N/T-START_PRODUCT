import { useState, useEffect, useRef, lazy, Suspense, } from 'react';
import { BrowserRouter, Routes, Route, useParams, useNavigate, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import Dashboard from './pages/Dashboard';
import Onboarding from './pages/Onboarding';
import Auth from './pages/Auth';
import { openSandboxAccount, fetchQuotes } from './services/invest';
import { getMe, putState, buyShares, sellShares } from './api/auth';
import { holdingQty } from './utils/portfolio';
import { useUserStore } from './store/userStore';

const Market = lazy(() => import('./pages/Market'));
const Profile = lazy(() => import('./pages/Profile'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const Tournament = lazy(() => import('./pages/Tournament'));
const Portfolio = lazy(() => import('./pages/Portfolio'));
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

function TradePage({ userData, onTrade, trackEvent }) {
  const { ticker } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isSell = location.pathname.startsWith('/sell');
  const [stock, setStock] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetchQuotes([ticker]).then((q) => setStock(q?.[0] || null)).catch(() => setStock(null));
  }, [ticker]);
  if (!stock) return null;

  // Сколько штук уже есть — для продажи больше этого не дадим выбрать.
  const owned = holdingQty(userData?.portfolioStocks, stock.ticker);
  // Для покупки — сколько влезает по балансу (сервер всё равно проверит сам).
  const affordable = Math.floor((Number(userData?.balance) || 0) / (Number(stock.price) || 1));
  const maxQty = isSell ? owned : Math.min(500, Math.max(1, affordable));

  return (
    <BuyModal
      stock={stock}
      activeOutfit={userData?.activeOutfit}
      mode={isSell ? 'sell' : 'buy'}
      balance={Number(userData?.balance) || 0}
      maxQty={maxQty}
      error={error || (isSell && owned === 0 ? 'У тебя нет этих бумаг в портфеле.' : '')}
      busy={busy}
      onBack={() => navigate(-1)}
      onBuy={async (s, qty) => {
        if (isSell && owned === 0) return;
        setError('');
        setBusy(true);
        const r = await onTrade(s, qty, isSell ? 'sell' : 'buy');
        setBusy(false);
        if (!r?.ok) {
          setError(r?.message || 'Не удалось выполнить сделку. Попробуй ещё раз.');
          return;
        }
        trackEvent?.(`${isSell ? 'Продажа' : 'Покупка'} ${s.ticker} x${qty}`);
        navigate(-1);
      }}
    />
  );
}

export default function App() {
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [auth, setAuth] = useState('checking');
  const [authChecked, setAuthChecked] = useState(false);

  const userData = useUserStore((s) => s.userData);
  const isDark = useUserStore((s) => s.isDark);
  const setIsDark = useUserStore((s) => s.setIsDark);
  const hasHydrated = useUserStore((s) => s._hasHydrated);
  const onboardingDone = useUserStore((s) => s.onboardingDone);
  const serverUser = useUserStore((s) => s.serverUser);
  const completeOnboarding = useUserStore((s) => s.completeOnboarding);
  const trackEventAction = useUserStore((s) => s.trackEvent);
  const executeTradeAction = useUserStore((s) => s.executeTrade);
  const updateAvatarAction = useUserStore((s) => s.updateAvatar);
  const completeChapterAction = useUserStore((s) => s.completeChapter);
  const setSandboxAccountId = useUserStore((s) => s.setSandboxAccountId);
  const setUserDataAction = useUserStore((s) => s.setUserData);
  const syncOutfits = useUserStore((s) => s.syncOutfits);
  const touchStreak = useUserStore((s) => s.touchStreak);
  const sellStock = useUserStore((s) => s.sellStock);
  const applyEconomy = useUserStore((s) => s.applyEconomy);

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

          setAuth('ok');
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
  }, []);

  useEffect(() => {
    if (hasHydrated && userData) { syncOutfits(); touchStreak(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasHydrated]);

  // ---- Авто-синхронизация прогресса с сервером (user_state) ----
  // Отправляем ТОЛЬКО то, что клиент вправе менять (прогресс/цели/настройки).
  // Баланс, портфель, deals, наряды и sandboxAccountId считает сервер:
  // попытка прислать их → 403 FORBIDDEN_FIELD (см. server/state.mjs).
  const SYNC_FIELDS = [
    'chaptersDone', 'achievements', 'champion', 'daysStreak', 'lastStreakDate',
    'goal', 'goalSum', 'accountMode', 'cardMask', 'activeOutfit',
    'tournamentBestPlace', 'friendInvites', 'analytics',
  ];
  const lastSyncRef = useRef('');
  const syncTimerRef = useRef(null);

  useEffect(() => {
    if (auth !== 'ok' || !hasHydrated || !userData) return;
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
  const tradeAction = async (stock, qty = 1, side = 'buy') => {
    const ticker = String(stock?.ticker || '').toUpperCase();
    const count = Math.max(1, Math.floor(Number(qty) || 1));
    const unit = Number(stock?.priceExact ?? stock?.price) || 0;
    try {
      const r = side === 'sell' ? await sellShares(ticker, count) : await buyShares(ticker, count);
      if (r?.economy) applyEconomy(r.economy);
      syncOutfits();
      return { ok: true, economy: r?.economy || null, price: r?.price ?? unit, qty: r?.qty ?? count };
    } catch (e) {
      // Аккаунты выключены на сервере (нет БД/JWT) — режим локальной разработки:
      // считаем в IndexedDB, чтобы игра оставалась работоспособной.
      if (e?.code === 'ACCOUNTS_DISABLED' || e?.status === 503) {
        if (side === 'sell') sellStock(stock, unit, count);
        else executeTradeAction(stock, unit, count);
        syncOutfits();
        return { ok: true, local: true, price: unit, qty: count };
      }
      return { ok: false, code: e?.code || 'TRADE_FAILED', message: e?.message || 'Не удалось выполнить сделку.' };
    }
  };
  const updateAvatar = (base64) => updateAvatarAction(base64);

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
        <Auth onAuthed={() => { setAuth('ok'); }} />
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
                      <Route path="/market" element={<Market onOpenChat={() => setIsChatOpen(true)} trackEvent={trackEvent} userData={userData} activeOutfit={userData?.activeOutfit} />} />
                      <Route path="/buy/:ticker" element={<TradePage onTrade={tradeAction} userData={userData} trackEvent={trackEvent} />} />
                      <Route path="/sell/:ticker" element={<TradePage onTrade={tradeAction} userData={userData} trackEvent={trackEvent} />} />
                      <Route path="/wardrobe" element={<Wardrobe />} />
                      <Route path="/profile" element={<Profile userData={userData} updateAvatar={updateAvatar} />} />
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
                      <ChatModal onClose={() => setIsChatOpen(false)} userData={userData} onTrade={tradeAction} trackEvent={trackEvent} />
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