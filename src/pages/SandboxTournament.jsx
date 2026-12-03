import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Trophy, TrendingUp, TrendingDown, UserPlus, Copy, Check, Trash2, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useQuotes } from '../hooks/useQuotes';
import { fmtChange1 } from '../utils/format';
import { useUserStore } from '../store/userStore';
import { getTournament, getTournamentUsers, addTournamentFriend, removeTournamentFriend } from '../api/tournament';

// Соревнование между друзьями. На сервере — реальные зарегистрированные
// пользователи и их виртуальные портфели; без БД — локальный fallback.
const FRIEND_TICKERS = ['SBER', 'ROSN', 'LKOH', 'GAZP', 'TATN', 'GMKN', 'MTSS', 'PLZL'];

function hashName(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h;
}

function makeInviteCode(name) {
  const clean = (name || 'TS').replace(/[^a-zA-Zа-яА-Я0-9]/g, '').toUpperCase().slice(0, 4) || 'TS';
  const hash = hashName(name || 'TS') % 900;
  const rand = Math.floor(Math.random() * 90 + 10);
  return `${clean}-${String(hash + rand).padStart(3, '0').slice(-3)}`;
}

export default function SandboxTournament({ userData, trackEvent }) {
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [serverData, setServerData] = useState(null);
  const [serverLoading, setServerLoading] = useState(true);
  const [serverNote, setServerNote] = useState('');
  const [friendError, setFriendError] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyName, setBusyName] = useState('');
  const [userResults, setUserResults] = useState([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState('');
  const serverUser = useUserStore((s) => s.serverUser);
  const patchUserData = useUserStore((s) => s.patchUserData);

  const friends = useMemo(
    () => (userData.friendInvites || []).map((f) => (typeof f === 'string' ? { name: f } : f)),
    [userData.friendInvites],
  );
  const myCode = useMemo(() => makeInviteCode(userData.name), [userData.name]);
  const stocks = useMemo(() => userData.portfolioStocks || [], [userData.portfolioStocks]);

  const tickers = useMemo(() => {
    const set = new Set();
    stocks.forEach((s) => s.ticker && set.add(s.ticker));
    friends.forEach((_, i) => set.add(FRIEND_TICKERS[i % FRIEND_TICKERS.length]));
    return [...set];
  }, [stocks, friends]);

  const { byTicker, loading } = useQuotes(tickers);
  const usingServer = Boolean(serverData?.leaderboard);

  const syncLocalFriends = useCallback((data) => {
    const list = (data?.friends || []).map((name) => ({ name }));
    const current = useUserStore.getState().userData?.friendInvites || [];
    if (JSON.stringify(current) !== JSON.stringify(list)) {
      patchUserData({ friendInvites: list });
    }
  }, [patchUserData]);

  const loadServer = useCallback(async () => {
    setServerLoading(true);
    try {
      const data = await getTournament();
      setServerData(data);
      setServerNote('');
      syncLocalFriends(data);
    } catch (e) {
      // Без БД/сессии остаёмся в локальном режиме — турнир не должен ломать игру.
      if (e.status === 401 || e.status === 503 || e.code === 'ACCOUNTS_DISABLED') {
        setServerData(null);
        setServerNote('Серверный лидерборд недоступен — локальный режим.');
      } else {
        setServerData(null);
        setServerNote(e.message || 'Не удалось загрузить серверный лидерборд.');
      }
    } finally {
      setServerLoading(false);
    }
  }, [syncLocalFriends]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadServer();
  }, [loadServer]);

  const serverFriendsKey = useMemo(
    () => (serverData?.friends || []).join('|'),
    [serverData?.friends],
  );

  // Поиск по реальным пользователям. Пока запрос пустой — сервер отдаёт всех
  // зарегистрированных (до MAX_TOURNAMENT_SEARCH_RESULTS), дальше фильтруем по логину.
  useEffect(() => {
    if (!usingServer) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setUsersLoading(true);
      setUsersError('');
      try {
        const data = await getTournamentUsers(input.trim());
        if (cancelled) return;
        setUserResults(Array.isArray(data.users) ? data.users : []);
        setUsersTotal(Number(data.total) || 0);
      } catch (e) {
        if (cancelled) return;
        setUserResults([]);
        setUsersTotal(0);
        setUsersError(e.status === 401
          ? 'Сессия истекла — войди заново.'
          : (e.message || 'Не удалось загрузить пользователей.'));
      } finally {
        if (!cancelled) setUsersLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [usingServer, input, serverFriendsKey]);

  // Фильтруем ещё и на клиенте: если сервер старой версии вернул весь список,
  // поиск всё равно должен сужать выдачу, а не показывать всех подряд.
  const visibleUsers = useMemo(() => {
    const q = input.trim().toLowerCase();
    if (!q) return userResults;
    return userResults.filter((u) => String(u.username || '').toLowerCase().includes(q));
  }, [input, userResults]);

  const exactUser = useMemo(() => {
    const name = input.trim().toLowerCase();
    if (!name) return null;
    return visibleUsers.find((u) => String(u.username || '').toLowerCase() === name) || null;
  }, [input, visibleUsers]);

  const foundUsers = input.trim() ? visibleUsers.length : usersTotal;

  const myReturn = useMemo(() => {
    if (!stocks.length) return userData.profitability || 0;
    let weighted = 0;
    let wsum = 0;
    for (const s of stocks) {
      const ch = byTicker[s.ticker]?.change;
      if (ch != null) {
        const w = (Number(s.price) || 1) * (Number(s.qty) || 1);
        weighted += ch * w;
        wsum += w;
      }
    }
    return wsum > 0 ? Number((weighted / wsum).toFixed(2)) : 0;
  }, [stocks, byTicker, userData.profitability]);

  const localLeaderboard = useMemo(() => {
    const all = [
      ...friends.map((f, i) => {
        const ticker = FRIEND_TICKERS[i % FRIEND_TICKERS.length];
        const ch = byTicker[ticker]?.change;
        return { username: f.name, ticker, returnPct: ch != null ? ch : 0, isYou: false, positions: 0 };
      }),
      { username: userData.name, returnPct: myReturn, isYou: true, positions: stocks.length },
    ].sort((a, b) => b.returnPct - a.returnPct);
    return all.map((u, i) => ({ ...u, place: i + 1 }));
  }, [friends, myReturn, userData.name, byTicker, stocks.length]);

  const leaderboard = usingServer ? serverData.leaderboard : localLeaderboard;
  const myPlace = leaderboard.find((u) => u.isYou)?.place ?? '—';
  const fmt = fmtChange1;

  const setTournamentBestPlace = useUserStore((s) => s.setTournamentBestPlace);
  const syncOutfits = useUserStore((s) => s.syncOutfits);
  useEffect(() => {
    if (leaderboard.length >= 2 && myPlace === 1) {
      setTournamentBestPlace(1);
      syncOutfits();
    }
  }, [myPlace, leaderboard.length, setTournamentBestPlace, syncOutfits]);

  const addFriendByName = async (rawName) => {
    const name = String(rawName || '').trim();
    if (name.length < 2 || busy) return;
    setFriendError('');
    setBusy(true);
    setBusyName(name);
    try {
      if (usingServer) {
        const data = await addTournamentFriend(name);
        setServerData(data);
        syncLocalFriends(data);
      } else {
        if (friends.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
          setInput('');
          return;
        }
        patchUserData({ friendInvites: [...friends, { name }] });
      }
      trackEvent?.(`Приглашён друг: ${name}`);
      setInput('');
    } catch (err) {
      setFriendError(err.message || 'Не удалось добавить друга.');
    } finally {
      setBusy(false);
      setBusyName('');
    }
  };

  const addFriend = async (e) => {
    e.preventDefault();
    const name = input.trim();
    if (name.length < 2 || busy) return;
    if (usingServer) {
      if (exactUser?.isFriend) {
        setFriendError('Этот пользователь уже участвует в твоём турнире.');
        return;
      }
      // Enter без точного совпадения не должен молча ничего не делать:
      // если найден ровно один вариант — добавляем его, иначе просим выбрать.
      const target = exactUser || (visibleUsers.length === 1 ? visibleUsers[0] : null);
      if (!target) {
        setFriendError('Выбери пользователя из списка ниже или уточни логин.');
        return;
      }
      await addFriendByName(target.username);
      return;
    }
    await addFriendByName(name);
  };

  const removeFriend = async (name) => {
    if (busy) return;
    setFriendError('');
    setBusy(true);
    try {
      if (usingServer) {
        const data = await removeTournamentFriend(name);
        setServerData(data);
        syncLocalFriends(data);
      } else {
        patchUserData({ friendInvites: friends.filter((f) => f.name !== name) });
      }
      trackEvent?.(`Удалён друг: ${name}`);
    } catch (err) {
      setFriendError(err.message || 'Не удалось удалить друга.');
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(serverUser?.username || myCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      trackEvent?.('Скопирован логин для турнира');
    } catch {
      // clipboard может быть недоступен — молча игнорируем
    }
  };


  return (
    <div className="page-container page-container--narrow min-w-0">
      <header className="mb-6 flex items-center gap-4">
        <button onClick={() => navigate(-1)} className="shrink-0 rounded-full p-2 text-gray-900 transition-colors hover:bg-gray-200 dark:text-white dark:hover:bg-gray-800">
          <ArrowLeft size={24} />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white md:text-3xl">Дружеский вызов</h1>
          <p className="mt-0.5 text-xs text-gray-500">
            {usingServer ? 'Серверный лидерборд по виртуальным портфелям' : 'Локальный режим без сервера'}
          </p>
        </div>
        {serverLoading || loading ? <Loader2 size={16} className="shrink-0 animate-spin text-yellow-500" /> : null}
      </header>

      <div className="mb-6 rounded-3xl bg-linear-to-br from-yellow-400 to-orange-500 p-4 text-center text-black sm:p-6">
        <Trophy size={44} className="mx-auto mb-3 opacity-80 sm:h-12 sm:w-12" />
        <h2 className="mb-1 text-lg font-bold sm:text-xl">Пригласи друзей и соревнуйся</h2>
        <p className="text-sm font-medium opacity-90">
          {usingServer
            ? 'Добавь друга по логину T-Start — рейтинг считается по доходности ваших виртуальных портфелей.'
            : 'Соревнование по реальным котировкам. Добавь друга по имени — его доходность считается по выбранной бумаге.'}
        </p>
        <div className="mt-4 inline-block rounded-2xl bg-black/10 p-4">
          <p className="mb-1 text-xs font-bold uppercase opacity-70">Твое место</p>
          <p className="text-4xl font-bold">{myPlace} <span className="text-base font-normal">/ {leaderboard.length}</span></p>
        </div>
      </div>

      {serverNote ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span className="min-w-0 break-words">{serverNote}</span>
          <button type="button" onClick={loadServer} disabled={serverLoading} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 font-bold text-white disabled:opacity-50">
            <RefreshCw size={12} className={serverLoading ? 'animate-spin' : ''} /> Проверить сервер
          </button>
        </div>
      ) : null}

      <div className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 dark:border-gray-800 dark:bg-[#1e1e1e]">
        <p className="mb-2 flex items-center gap-1 text-xs font-bold text-gray-500">
          {usingServer ? 'Твой логин' : 'Твой инвайт-код'}
        </p>
        <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <code
            title={serverUser?.username || myCode}
            className="block w-full min-w-0 truncate rounded-xl bg-gray-100 px-3 py-2 text-sm font-bold tracking-wider text-gray-900 dark:bg-gray-800 dark:text-white sm:flex-1"
          >
            {serverUser?.username || myCode}
          </code>
          <button type="button" onClick={copyCode} className="flex w-full shrink-0 items-center justify-center gap-1 rounded-xl bg-yellow-400 px-3 py-2 text-sm font-bold text-black transition-colors hover:bg-yellow-500 sm:w-auto">
            {copied ? <><Check size={16} /> Ок</> : <><Copy size={16} /> Копировать</>}
          </button>
        </div>
        {usingServer ? (
          <p className="mt-2 text-[11px] text-gray-400">Друг добавляет тебя по этому логину. Пароль и доступ к счёту не передаются.</p>
        ) : null}
      </div>

      {usingServer ? (
        <form onSubmit={addFriend} className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 dark:border-gray-800 dark:bg-[#1e1e1e]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1 text-xs font-bold text-gray-500">
              <Search size={14} className="shrink-0" /> Найти пользователя
            </p>
            <span className="shrink-0 text-[11px] text-gray-400">
              {usersLoading ? 'Ищем…' : input.trim() ? `Найдено: ${foundUsers}` : `Всего: ${foundUsers}`}
            </span>
          </div>
          <div className="relative min-w-0">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={input}
              onChange={(e) => { setInput(e.target.value); setFriendError(''); }}
              placeholder="Логин в T-Start"
              aria-label="Поиск пользователя по логину"
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-gray-200 bg-gray-50 py-3 pl-9 pr-10 text-sm text-gray-900 outline-none focus:border-yellow-400 dark:border-gray-800 dark:bg-[#121212] dark:text-white"
            />
            {input ? (
              <button type="button" onClick={() => setInput('')} aria-label="Очистить поиск" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-white/10 dark:hover:text-white">
                <X size={15} />
              </button>
            ) : null}
          </div>
          <p className="mt-2 text-[11px] text-gray-400">
            {input.trim()
              ? 'Нажми «Добавить» у нужного логина. Enter сработает, если логин совпадает точно.'
              : 'Все зарегистрированные пользователи. Начни вводить логин, чтобы отфильтровать.'}
          </p>
          {usersError ? <p className="mt-2 rounded-lg bg-red-500/10 p-2 text-xs text-red-500">{usersError}</p> : null}
          <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
            {usersLoading && !visibleUsers.length ? (
              <div className="flex items-center gap-2 rounded-xl bg-gray-50 p-3 text-xs text-gray-500 dark:bg-white/5">
                <Loader2 size={14} className="animate-spin" /> Загружаем пользователей…
              </div>
            ) : null}
            {visibleUsers.map((u) => {
              const isAdding = busyName.toLowerCase() === u.username.toLowerCase();
              return (
                <div key={u.username} className="flex items-center justify-between gap-2 rounded-xl border border-gray-100 bg-gray-50 p-2.5 dark:border-gray-800 dark:bg-[#121212]">
                  <span className="min-w-0 truncate text-sm font-semibold text-gray-900 dark:text-white">{u.username}</span>
                  {u.isFriend ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-green-500/10 px-2 py-1 text-[11px] font-bold text-green-600 dark:text-green-400">
                      <Check size={13} /> В турнире
                    </span>
                  ) : (
                    <button type="button" onClick={() => addFriendByName(u.username)} disabled={busy} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-yellow-400 px-2.5 py-1.5 text-[11px] font-bold text-black transition-colors hover:bg-yellow-500 disabled:opacity-50">
                      {isAdding ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />} Добавить
                    </button>
                  )}
                </div>
              );
            })}
            {!usersLoading && !visibleUsers.length ? (
              <p className="rounded-xl bg-gray-50 p-3 text-xs text-gray-500 dark:bg-white/5">
                {input.trim() ? 'Пользователи не найдены.' : 'Пока нет других зарегистрированных пользователей.'}
              </p>
            ) : null}
          </div>
        </form>
      ) : (
        <form onSubmit={addFriend} className="mb-4 flex flex-col gap-2 rounded-2xl border border-gray-100 bg-white p-4 dark:border-gray-800 dark:bg-[#1e1e1e] sm:flex-row">
          <input
            value={input}
            onChange={(e) => { setInput(e.target.value); setFriendError(''); }}
            placeholder="Имя друга или инвайт-код"
            maxLength={40}
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-900 outline-none focus:border-yellow-400 dark:border-gray-800 dark:bg-[#1e1e1e] dark:text-white"
          />
          <button type="submit" disabled={input.trim().length < 2 || busy} className="flex w-full shrink-0 items-center justify-center gap-1 rounded-xl bg-yellow-400 px-4 py-3 text-sm font-bold text-black transition-colors hover:bg-yellow-500 disabled:opacity-50 sm:w-auto">
            {busy ? <Loader2 size={18} className="animate-spin" /> : <UserPlus size={18} />} Пригласить
          </button>
        </form>
      )}

      {friendError ? <p className="mb-4 rounded-xl bg-red-500/10 p-3 text-xs text-red-500">{friendError}</p> : null}


      <h3 className="mb-1 text-lg font-bold text-gray-900 dark:text-white">Участники ({leaderboard.length})</h3>
      <p className="mb-3 text-[11px] leading-relaxed text-gray-400">
        Другие участники видят только логин, дневную доходность виртуального портфеля и число позиций.
        Реальный счёт, суммы сделок и брокерские данные в турнир не передаются.
      </p>
      <div className="space-y-2">
        {leaderboard.map((user) => (
          <div
            key={user.username + user.place}
            className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
              user.isYou
                ? 'border-yellow-400 bg-yellow-50 dark:border-yellow-500/50 dark:bg-[#2a2416]'
                : 'border-gray-100 bg-white dark:border-gray-800 dark:bg-[#1e1e1e]'
            }`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <span className={`w-6 shrink-0 text-center font-bold ${user.place <= 3 ? 'text-yellow-500' : 'text-gray-400'}`}>{user.place}</span>
              <span className={`min-w-0 truncate font-medium ${user.isYou ? 'text-yellow-700 dark:text-yellow-400' : 'text-gray-900 dark:text-white'}`}>
                {user.username} {user.isYou && '(Вы)'}
                {user.ticker ? <span className="ml-1 text-xs text-gray-400">{user.ticker}</span> : null}
                {usingServer && user.positions ? <span className="ml-1 text-xs text-gray-400">· {user.positions} поз.</span> : null}
              </span>
            </div>
            <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end">
              <div className={`flex items-center gap-1 whitespace-nowrap font-bold ${user.returnPct >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                {user.returnPct >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                {fmt(user.returnPct)}
              </div>
              {!user.isYou ? (
                <button onClick={() => removeFriend(user.username)} disabled={busy} className="shrink-0 p-1 text-gray-300 transition-colors hover:text-red-500 disabled:opacity-50" aria-label="Удалить">
                  <Trash2 size={16} />
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {leaderboard.length === 1 ? (
        <p className="mt-6 text-center text-sm text-gray-400">
          {usingServer
            ? 'Пока только ты. Скопируй логин и добавь друга — его виртуальный портфель появится в рейтинге.'
            : 'Пока никого нет. Скопируй инвайт-код и отправь другу — добавь его выше, когда он согласится.'}
        </p>
      ) : null}

      <p className="mt-6 text-center text-[11px] text-gray-400">
        Турнир — игровая механика. В рейтинге участвуют только виртуальные портфели; реальные деньги и заявки не используются.
      </p>
    </div>
  );
}

