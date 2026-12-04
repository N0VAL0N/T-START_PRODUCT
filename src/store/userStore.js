// ===== Глобальный стейт пользователя (Zustand + IndexedDB) =====
// - persist в IndexedDB (idb-keyval) вместо localStorage:
//   решает проблему тяжёлого base64-аватара и лимита localStorage (~5 МБ).
// - analytics ограничен последними 50 событиями (растёт бесконечно иначе).
// - инициализация защищена try/catch (битый стор не роняет приложение).
//
// Структура userData (совместима с прежним App.jsx):
//   { name, goal, avatar, balance, portfolio, deals, daysStreak,
//     profitability, analytics[], portfolioStocks[], chaptersDone[],
//     sandboxAccountId, friendInvites[] }
//
// userData === null → пользователь ещё не прошёл онбординг.

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { get, set, del } from 'idb-keyval';
import { initialOutfits, computeUnlocked } from '../data/outfits';
import { moscowDayKey } from '../utils/day';
import { mergeOnboardingGoal, normalizeOnboardingGoal } from '../utils/goal';

const ANALYTICS_LIMIT = 50;
const STORAGE_KEY = 't-start-data';
const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

// Экономические поля: их считает ТОЛЬКО сервер. Клиент хранит их как кэш и НЕ
// отправляет обратно в PUT /api/state — сервер ответит 403 FORBIDDEN_FIELD.
export const ECONOMY_FIELDS = [
  'balance', 'portfolio', 'portfolioStocks', 'deals', 'profitability',
  'realizedPnl', 'investedTotal', 'depositedTotal', 'unlockedOutfits',
];

// ---------- Безопасное хранилище на основе IndexedDB ----------
// Оборачиваем idb-keyval: если браузер/режим не поддерживает IndexedDB —
// тихо откатываемся (данные просто не переживут перезагрузку, но UI живёт).
const idbStorage = {
  getItem: async (name) => {
    try {
      const value = await get(name);
      return value ?? null;
    } catch (e) {
      console.warn('[store] IndexedDB get failed, fallback to localStorage:', e?.message);
      try { return localStorage.getItem(name); } catch { return null; }
    }
  },
  setItem: async (name, value) => {
    try {
      await set(name, value);
    } catch (e) {
      console.warn('[store] IndexedDB set failed, fallback to localStorage:', e?.message);
      try { localStorage.setItem(name, value); } catch { /* ignore quota */ }
    }
  },
  removeItem: async (name) => {
    try {
      await del(name);
    } catch { /* ignore */ }
    try { localStorage.removeItem(name); } catch { /* ignore */ }
  },
};

// Лимит на размер массива аналитики (оставляем последние N событий).
function capAnalytics(list) {
  if (!Array.isArray(list)) return [];
  return list.length > ANALYTICS_LIMIT ? list.slice(-ANALYTICS_LIMIT) : list;
}

// Безопасно нормализуем userData после загрузки (защита от старого/битого формата).
function normalizeUserData(data) {
  if (!data || typeof data !== 'object') return null;
  // «пустой» онбординг — считаем не пройденным (как было в App.jsx)
  if (data.name === 'Пользователь') return null;
  return {
    name: data.name || 'Инвестор',
    bio: typeof data.bio === 'string' ? data.bio.slice(0, 240) : '',
    goal: data.goal || 'Накопить на мечту',
    goalSum: Number(data.goalSum) || 0,
    avatar: data.avatar || null,
    balance: Number(data.balance) || 0,
    portfolio: Number(data.portfolio) || 0,
    deals: Number(data.deals) || 0,
    daysStreak: Number(data.daysStreak) || 0,
    lastStreakDate: typeof data.lastStreakDate === 'string' ? data.lastStreakDate : null,
    profitability: Number(data.profitability) || 0,
    // Реализованный/вложенный результат считает сервер; храним как кэш для UI.
    realizedPnl: Number(data.realizedPnl) || 0,
    investedTotal: Number(data.investedTotal) || 0,
    // База доходности: сумма пополнений (стартовый капитал + /api/deposit).
    depositedTotal: Number(data.depositedTotal) || 0,
    analytics: capAnalytics(data.analytics),
    portfolioStocks: Array.isArray(data.portfolioStocks) ? data.portfolioStocks : [],
    chaptersDone: Array.isArray(data.chaptersDone) ? data.chaptersDone : [],
    sandboxAccountId: data.sandboxAccountId || null,
    friendInvites: Array.isArray(data.friendInvites) ? data.friendInvites : [],
    // ---------- наряды маскота ----------
    // Надетый сейчас наряд и список открытых (по умолчанию — только базовый).
    activeOutfit: typeof data.activeOutfit === 'string' ? data.activeOutfit : 'default',
    unlockedOutfits: Array.isArray(data.unlockedOutfits) ? data.unlockedOutfits : initialOutfits(),
    // Лучшее место в дружеском вызове (1 = победа → открывает наряд «Чемпион»).
    tournamentBestPlace: Number(data.tournamentBestPlace) || null,
    // Экзамен по акции: сдан → все блоки карточки бумаги открыты без путешествия.
    examPassed: data.examPassed === true,
  };
}

export const useUserStore = create(
  persist(
    (set) => ({
      userData: null,
      isDark: true,
      // Пройден ли онбординг (7 экранов). Отдельный флаг от userData,
      // чтобы после онбординга показать экран входа, а данные создать после логина.
      onboardingDone: false,
      // id/логин серверного пользователя (из /api/auth), если аккаунты включены.
      serverUser: null,
      // Глобальный режим данных: 'sandbox' — игровой портфель, 'real' — read-only
      // данные брокерского счёта. Это выбор экрана, а не право на торговлю:
      // реальные ручки всё равно закрыты на сервере (MCP-код + read-only).
      accountMode: 'sandbox',
      // true, когда persist закончил читать IndexedDB. До этого UI не должен
      // показывать онбординг — иначе будет «мигание» при обновлении страницы.
      _hasHydrated: false,
      setHasHydrated: (v) => set({ _hasHydrated: v }),

      // ---------- онбординг / пользователь ----------
      setOnboardingDone: () => set({ onboardingDone: true }),
      // Цель из онбординга (название + сумма). Сохраняем до создания userData,
      // затем переносим в userData.goal / userData.goalSum.
      onboardingGoal: null,
      setOnboardingGoal: (goal) => set((s) => {
        const next = normalizeOnboardingGoal(goal);
        if (!next) return { onboardingGoal: null };
        // Если профиль уже есть — обновляем цель сразу.
        if (s.userData) {
          return {
            onboardingGoal: next,
            userData: {
              ...s.userData,
              goal: next.name || s.userData.goal,
              goalSum: next.sum || s.userData.goalSum,
            },
          };
        }
        return { onboardingGoal: next };
      }),
      setUser: (user) => set({ serverUser: user || null }),
      setGoal: (goal, goalSum) => set((s) => (
        s.userData ? { userData: { ...s.userData, goal: goal || s.userData.goal, goalSum: Number(goalSum) || s.userData.goalSum } } : s
      )),
      touchStreak: () => set((s) => {
        if (!s.userData) return s;
        const today = moscowDayKey();
        const last = s.userData.lastStreakDate;
        if (last === today) return s;
        const yesterday = moscowDayKey(new Date(Date.now() - 86400000));
        const nextStreak = last === yesterday ? (Number(s.userData.daysStreak) || 0) + 1 : 1;
        return { userData: { ...s.userData, daysStreak: nextStreak, lastStreakDate: today } };
      }),

      // Кэш живых котировок (НЕ персистится — только текущая сессия).
      // Структура: { [ticker]: quote }. Источник — /api/quotes выбранного контура.
      quotes: {},
      quotesAt: 0, // timestamp последней записи кэша котировок (для TTL)
      quotesMode: 'sandbox', // контур кэша: sandbox | real
      quotesLoading: false,
      quotesError: null,
      setQuotes: (quotes, mode = null) => set((s) => ({
        quotes,
        quotesAt: Date.now(),
        quotesMode: mode === 'real' || mode === 'sandbox' ? mode : s.quotesMode,
      })),
      setQuotesStatus: (quotesLoading, quotesError = null) => set({ quotesLoading, quotesError }),

      // ---------- тема ----------
      setIsDark: (isDark) => set({ isDark }),
      toggleTheme: () => set((s) => ({ isDark: !s.isDark })),

      // ---------- онбординг ----------
      completeOnboarding: (name, goal) =>
        set((s) => {
          const og = normalizeOnboardingGoal(s.onboardingGoal);
          const finalGoal = og?.name || goal || 'Накопить на мечту';
          const finalGoalSum = Number(og?.sum) || 0;
          return {
            // Цель уже перенесена в профиль — больше не применяем её к другим аккаунтам.
            onboardingGoal: null,
            userData: {
              name,
              bio: '',
              goal: finalGoal,
              goalSum: finalGoalSum,
              avatar: null,
              balance: 1000,
              portfolio: 0,
              deals: 0,
              daysStreak: 0,
              lastStreakDate: null,
              profitability: 0,
              realizedPnl: 0,
              investedTotal: 0,
              // Гость стартует с 1000 ₽ — это и есть база доходности до пополнений.
              depositedTotal: 1000,
              analytics: [],
              portfolioStocks: [],
              chaptersDone: [],
              sandboxAccountId: null,
              friendInvites: [],
              activeOutfit: 'default',
              unlockedOutfits: initialOutfits(),
              tournamentBestPlace: null,
            },
          };
        }),

      // ---------- аналитика (с лимитом) ----------
      trackEvent: (eventName) =>
        set((s) => {
          if (!s.userData) return s;
          const entry = { time: new Date().toLocaleTimeString(), event: eventName };
          return {
            userData: {
              ...s.userData,
              analytics: capAnalytics([...(s.userData.analytics || []), entry]),
            },
          };
        }),

      // ---------- сделки (локальный кэш) ----------
      // ВНИМАНИЕ: деньги считает СЕРВЕР (/api/trade). Эти экшены нужны только в режиме
      // без аккаунтов (локальная разработка) и для мгновенного отклика UI.
      // Портфель: одна строка на тикер, price — средняя цена покупки за штуку.
      executeTrade: (stock, unitPrice, qty = 1) =>
        set((s) => {
          if (!s.userData) return s;
          const count = Math.max(1, Math.floor(Number(qty) || 1));
          const unit = Math.max(0, roundMoney(unitPrice));
          const cost = roundMoney(unit * count);
          const balance = Number(s.userData.balance) || 0;
          if (balance < cost) return s;
          const list = Array.isArray(s.userData.portfolioStocks)
            ? s.userData.portfolioStocks.map((p) => ({ ...p }))
            : [];
          const idx = list.findIndex((p) => p.ticker === stock.ticker);
          if (idx >= 0) {
            const row = list[idx];
            const have = Math.max(1, Math.floor(Number(row.qty) || 1));
            const total = have + count;
            row.price = roundMoney(((Number(row.price) || 0) * have + cost) / total);
            row.qty = total;
          } else {
            list.push({ ticker: stock.ticker, name: stock.name || stock.ticker, price: unit, qty: count });
          }
          const portfolio = roundMoney(list.reduce((sum, p) => sum + (Number(p.price) || 0) * Math.max(1, Math.floor(Number(p.qty) || 1)), 0));
          return {
            userData: {
              ...s.userData,
              balance: roundMoney(balance - cost),
              portfolio,
              investedTotal: roundMoney((Number(s.userData.investedTotal) || 0) + cost),
              deals: (Number(s.userData.deals) || 0) + 1,
              portfolioStocks: list,
              analytics: capAnalytics([
                ...(s.userData.analytics || []),
                { time: new Date().toLocaleTimeString(), event: `Куплена акция ${stock.ticker} x${count}` },
              ]),
            },
          };
        }),

      // ---------- профиль / главы / счёт ----------
      // Продажа: списываем qty штук по рыночной цене (unitPrice), результат — realizedPnl.
      sellStock: (stock, unitPrice, qty = 1) =>
        set((s) => {
          if (!s.userData) return s;
          const count = Math.max(1, Math.floor(Number(qty) || 1));
          const list = Array.isArray(s.userData.portfolioStocks)
            ? s.userData.portfolioStocks.map((p) => ({ ...p }))
            : [];
          const idx = list.findIndex((p) => p.ticker === stock.ticker);
          if (idx === -1) return s;
          const row = list[idx];
          const have = Math.max(1, Math.floor(Number(row.qty) || 1));
          const sold = Math.min(count, have);
          if (sold <= 0) return s;
          const unit = roundMoney(Number(unitPrice) || Number(row.price) || 0);
          const proceeds = roundMoney(unit * sold);
          const costBasis = roundMoney((Number(row.price) || 0) * sold);
          row.qty = have - sold;
          if (row.qty <= 0) list.splice(idx, 1);
          const portfolio = roundMoney(list.reduce((sum, p) => sum + (Number(p.price) || 0) * Math.max(1, Math.floor(Number(p.qty) || 1)), 0));
          const investedTotal = Math.max(0, roundMoney((Number(s.userData.investedTotal) || 0) - costBasis));
          const realizedPnl = roundMoney((Number(s.userData.realizedPnl) || 0) + proceeds - costBasis);
          // Как на сервере: доходность — от суммы пополнений (fallback — себестоимость).
          const profitBase = (Number(s.userData.depositedTotal) || 0) || investedTotal;
          return {
            userData: {
              ...s.userData,
              balance: (Number(s.userData.balance) || 0) + proceeds,
              portfolio,
              investedTotal,
              realizedPnl,
              profitability: profitBase > 0 ? Number(((realizedPnl / profitBase) * 100).toFixed(2)) : 0,
              deals: (Number(s.userData.deals) || 0) + 1,
              portfolioStocks: list,
              analytics: capAnalytics([
                ...(s.userData.analytics || []),
                { time: new Date().toLocaleTimeString(), event: `Продана акция ${stock.ticker} x${sold}` },
              ]),
            },
          };
        }),

      // Публичный профиль: имя, описание и сжатый аватар. Ограничения те же,
      // что и на сервере (server/state.mjs), чтобы интерфейс не отправлял мусор.
      updateProfile: (patch) =>
        set((s) => {
          if (!s.userData || !patch || typeof patch !== 'object') return s;
          const next = { ...s.userData };
          if ('name' in patch) {
            const name = String(patch.name ?? '').trim().slice(0, 40);
            next.name = name || next.name || 'Инвестор';
          }
          if ('bio' in patch) next.bio = String(patch.bio ?? '').trim().slice(0, 240);
          if ('avatar' in patch) next.avatar = patch.avatar || null;
          return { userData: next };
        }),

      // Применить экономический срез, посчитанный сервером (/api/trade, /api/deposit, /api/state).
      // Клиент не «придумывает» баланс — он только кэширует серверную правду.
      applyEconomy: (economy) =>
        set((s) => {
          if (!s.userData || !economy || typeof economy !== 'object') return s;
          const next = { ...s.userData };
          for (const key of ECONOMY_FIELDS) {
            if (economy[key] !== undefined) next[key] = economy[key];
          }
          return { userData: next };
        }),

      setBalance: (balance) =>
        set((s) => (s.userData ? { userData: { ...s.userData, balance } } : s)),

      setSandboxAccountId: (accountId) =>
        set((s) => (s.userData ? { userData: { ...s.userData, sandboxAccountId: accountId } } : s)),

      // Переключение режима отображения. Не пишет userData и не отправляется
      // в PUT /api/state: сервер по-прежнему не доверяет клиенту реальный контур.
      // Кэш котировок сбрасываем: данные песочницы нельзя показывать как реальные
      // (и наоборот) даже несколько секунд.
      setAccountMode: (mode) => set((s) => {
        const next = mode === 'real' ? 'real' : 'sandbox';
        if (s.accountMode === next) return s;
        return {
          accountMode: next,
          quotes: {},
          quotesAt: 0,
          quotesMode: next,
          quotesError: null,
          quotesLoading: false,
        };
      }),

      completeChapter: (chapterId) =>
        set((s) => {
          if (!s.userData) return s;
          const done = s.userData.chaptersDone || [];
          if (done.includes(chapterId)) return s;
          return {
            userData: {
              ...s.userData,
              chaptersDone: [...done, chapterId],
              analytics: capAnalytics([
                ...(s.userData.analytics || []),
                { time: new Date().toLocaleTimeString(), event: `Глава пройдена ${chapterId}` },
              ]),
            },
          };
        }),

      // Экзамен по акции сдан: открываем все блоки карточки бумаги (без путешествия).
      // Прогресс глав при этом остаётся честным — это отдельный флаг.
      unlockExam: () =>
        set((s) => {
          if (!s.userData || s.userData.examPassed) return s;
          return {
            userData: {
              ...s.userData,
              examPassed: true,
              analytics: capAnalytics([
                ...(s.userData.analytics || []),
                { time: new Date().toLocaleTimeString(), event: 'Сдан экзамен по акции' },
              ]),
            },
          };
        }),

      // Применяем снимок с сервера (/api/me) после входа/перезагрузки.
      // Прогресс (главы, экзамен) восстанавливаем из БД, а не из IndexedDB:
      // иначе на новом устройстве/после очистки кэша всё выглядело «локальным».
      applyServerState: (state, { mergeChapters = false } = {}) =>
        set((s) => {
          if (!s.userData || !state || typeof state !== 'object') return s;
          const next = { ...s.userData };

          // Экономика: сервер — источник правды.
          for (const key of ECONOMY_FIELDS) {
            if (state[key] !== undefined) next[key] = state[key];
          }
          // Счёт песочницы тоже приходит с сервера: после очистки IndexedDB
          // клиент не должен открывать новый счёт с повторным грантом.
          if (state.sandboxAccountId !== undefined) next.sandboxAccountId = state.sandboxAccountId || null;

          // Главы и экзамен — серверная база. Для ТОГО ЖЕ пользователя сохраняем
          // локальные главы, чей PUT не успел уйти (офлайн): иначе серверный
          // снимок стирал уже пройденный прогресс. При смене аккаунта mergeChapters
          // выключен, поэтому чужие главы не перетекают.
          const toIds = (list) => (Array.isArray(list) ? list.map(Number).filter((n) => Number.isFinite(n)) : []);
          const serverChapters = toIds(state.chaptersDone);
          const localChapters = mergeChapters ? toIds(s.userData.chaptersDone) : [];
          next.chaptersDone = [...new Set([...serverChapters, ...localChapters])].sort((a, b) => a - b);
          next.examPassed = state.examPassed === true;

          // Остальной некритичный прогресс/настройки берём с сервера как есть.
          const CLIENT_KEYS = [
            'name', 'bio', 'avatar',
            'achievements', 'champion', 'daysStreak', 'lastStreakDate', 'goal', 'goalSum',
            'activeOutfit', 'friendInvites',
          ];
          for (const key of CLIENT_KEYS) {
            if (state[key] !== undefined) next[key] = state[key];
          }
          if (Array.isArray(state.analytics)) next.analytics = capAnalytics(state.analytics);

          return { userData: next };
        }),

      // Замена части userData (для Tournament и точечных обновлений).
      patchUserData: (patch) =>
        set((s) => (s.userData ? { userData: { ...s.userData, ...patch } } : s)),

      // ---------- наряды маскота ----------
      // Надеть наряд (только если открыт).
      equipOutfit: (outfitId) =>
        set((s) => {
          if (!s.userData) return s;
          // Проверяем по актуальным достижениям: снимок unlockedOutfits мог
          // отстать, если награда пришла с сервера или из другой вкладки.
          const { unlocked } = computeUnlocked(s.userData);
          if (!unlocked.includes(outfitId)) return s;
          return {
            userData: { ...s.userData, activeOutfit: outfitId, unlockedOutfits: unlocked },
          };
        }),

      // Пересчитать открытые наряды по достижениям и вернуть список новых.
      // Вызывается после значимых событий (глава, сделка, пополнение, турнир).
      syncOutfits: () => {
        let newly = [];
        set((s) => {
          if (!s.userData) return s;
          const { unlocked, newlyUnlocked } = computeUnlocked(s.userData);
          newly = newlyUnlocked;
          if (!newlyUnlocked.length) return s;
          return { userData: { ...s.userData, unlockedOutfits: unlocked } };
        });
        return newly;
      },

      // Сохранить лучшее место в турнире (1 = победа).
      setTournamentBestPlace: (place) =>
        set((s) => {
          if (!s.userData) return s;
          const prev = Number(s.userData.tournamentBestPlace) || null;
          const best = place && (!prev || place < prev) ? place : prev;
          return { userData: { ...s.userData, tournamentBestPlace: best } };
        }),

      // Полная замена (используется Tournament/Story, где передаётся весь объект).
      // Если это первый серверный снимок после онбординга, в нём ещё нет цели:
      // переносим её из onboardingGoal, иначе введённые название и сумма терялись
      // при регистрации/входе. Когда сервер уже знает цель, его значение важнее.
      setUserData: (userData) => set((s) => ({
        userData: normalizeUserData(mergeOnboardingGoal(userData, s.onboardingGoal)),
        onboardingGoal: null,
      })),

      // ---------- сброс ----------
      resetAccount: () => set({
        userData: null,
        accountMode: 'sandbox',
        quotes: {},
        quotesAt: 0,
        quotesMode: 'sandbox',
        quotesError: null,
        quotesLoading: false,
      }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => idbStorage),

      // Восстанавливаем нужное; котировки кэшируем между сессиями (с TTL).
      partialize: (state) => ({
        userData: state.userData,
        isDark: state.isDark,
        onboardingDone: state.onboardingDone,
        // Цель, введённая на шаге 6, должна пережить экран входа и перезагрузку.
        onboardingGoal: state.onboardingGoal,
        serverUser: state.serverUser,
        accountMode: state.accountMode,
        quotes: state.quotes,
        quotesAt: state.quotesAt,
      }),
      // Миграция/нормализация при загрузке + защита от битого стора.
      merge: (persisted, current) => {
        try {
          const p = persisted || {};
          return {
            ...current,
            isDark: typeof p.isDark === 'boolean' ? p.isDark : current.isDark,
            onboardingDone: typeof p.onboardingDone === 'boolean' ? p.onboardingDone : false,
            onboardingGoal: normalizeOnboardingGoal(p.onboardingGoal),
            serverUser: p.serverUser || null,
            accountMode: p.accountMode === 'real' ? 'real' : 'sandbox',
            userData: normalizeUserData(p.userData),
          };
        } catch (e) {
          console.warn('[store] merge failed, resetting:', e?.message);
          return current;
        }
      },
      version: 1,
      // Флаг готовности persist: ставим true после чтения IndexedDB (успех или ошибка).
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated?.(true);
      },
    }
  )
);

export { ANALYTICS_LIMIT };
