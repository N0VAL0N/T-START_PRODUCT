import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Trophy, TrendingUp, TrendingDown, UserPlus, Copy, Check, Trash2, Loader2, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useQuotes } from '../hooks/useQuotes';
import { fmtChange1 } from '../utils/format';
import { useUserStore } from '../store/userStore';
import { getTournament, addTournamentFriend, removeTournamentFriend } from '../api/tournament';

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

  const addFriend = async (e) => {
    e.preventDefault();
    const name = input.trim();
    if (name.length < 2 || busy) return;
    setFriendError('');
    setBusy(true);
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
        patchUserData({ friendInvites: [...friends, { name, joinedAt: Date.now() }] });
      }
      trackEvent?.(`Приглашён друг: ${name}`);
      setInput('');
    } catch (err) {
      setFriendError(err.message || 'Не удалось добавить друга.');
    } finally {
      setBusy(false);
    }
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
    <div className="page-container page-container--narrow">
      <header className="mb-6 flex items-center gap-4">
        <button onClick={() => navigate(-1)} className="rounded-full p-2 text-gray-900 transition-colors hover:bg-gray-200 dark:text-white dark:hover:bg-gray-800">
          <ArrowLeft size={24} />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white md:text-3xl">Дружеский вызов</h1>
          <p className="mt-0.5 text-xs text-gray-500">
            {usingServer ? 'Серверный лидерборд по виртуальным портфелям' : 'Локальный режим без сервера'}
          </p>
        </div>
        {serverLoading || loading ? <Loader2 size={16} className="animate-spin text-yellow-500" /> : null}
      </header>

      <div className="mb-6 rounded-3xl bg-linear-to-br from-yellow-400 to-orange-500 p-6 text-center text-black">
        <Trophy size={48} className="mx-auto mb-3 opacity-80" />
        <h2 className="mb-1 text-xl font-bold">Пригласи друзей и соревнуйся</h2>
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
          <span>{serverNote}</span>
          <button type="button" onClick={loadServer} disabled={serverLoading} className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 font-bold text-white disabled:opacity-50">
            <RefreshCw size={12} className={serverLoading ? 'animate-spin' : ''} /> Проверить сервер
          </button>
        </div>
      ) : null}

      <div className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 dark:border-gray-800 dark:bg-[#1e1e1e]">
        <p className="mb-2 flex items-center gap-1 text-xs font-bold text-gray-500">
          {usingServer ? 'Твой логин' : 'Твой инвайт-код'}
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 truncate rounded-xl bg-gray-100 px-3 py-2 text-sm font-bold tracking-wider text-gray-900 dark:bg-gray-800 dark:text-white">
            {serverUser?.username || myCode}
          </code>
          <button onClick={copyCode} className="flex items-center gap-1 rounded-xl bg-yellow-400 px-3 py-2 text-sm font-bold text-black transition-colors hover:bg-yellow-500">
            {copied ? <><Check size={16} /> Ок</> : <><Copy size={16} /> Копировать</>}
          </button>
        </div>
        {usingServer ? (
          <p className="mt-2 text-[11px] text-gray-400">Друг добавляет тебя по этому логину. Пароль и доступ к счёту не передаются.</p>
        ) : null}
      </div>

      <form onSubmit={addFriend} className="mb-4 flex gap-2">
        <input
          value={input}
          onChange={(e) => { setInput(e.target.value); setFriendError(''); }}
          placeholder={usingServer ? 'Логин друга в T-Start' : 'Имя друга или инвайт-код'}
          className="flex-1 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-900 outline-none focus:border-yellow-400 dark:border-gray-800 dark:bg-[#1e1e1e] dark:text-white"
        />
        <button type="submit" disabled={input.trim().length < 2 || busy} className="flex items-center gap-1 rounded-xl bg-yellow-400 px-4 py-3 text-sm font-bold text-black transition-colors hover:bg-yellow-500 disabled:opacity-50">
          {busy ? <Loader2 size={18} className="animate-spin" /> : <UserPlus size={18} />} Пригласить
        </button>
      </form>

      {friendError ? <p className="mb-4 rounded-xl bg-red-500/10 p-3 text-xs text-red-500">{friendError}</p> : null}


      <h3 className="mb-3 text-lg font-bold text-gray-900 dark:text-white">Участники ({leaderboard.length})</h3>
      <div className="space-y-2">
        {leaderboard.map((user) => (
          <div
            key={user.username + user.place}
            className={`flex items-center justify-between rounded-2xl border p-4 ${
              user.isYou
                ? 'border-yellow-400 bg-yellow-50 dark:border-yellow-500/50 dark:bg-[#2a2416]'
                : 'border-gray-100 bg-white dark:border-gray-800 dark:bg-[#1e1e1e]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-4">
              <span className={`w-6 shrink-0 text-center font-bold ${user.place <= 3 ? 'text-yellow-500' : 'text-gray-400'}`}>{user.place}</span>
              <span className={`truncate font-medium ${user.isYou ? 'text-yellow-700 dark:text-yellow-400' : 'text-gray-900 dark:text-white'}`}>
                {user.username} {user.isYou && '(Вы)'}
                {user.ticker ? <span className="ml-1 text-xs text-gray-400">{user.ticker}</span> : null}
                {usingServer && user.positions ? <span className="ml-1 text-xs text-gray-400">· {user.positions} поз.</span> : null}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <div className={`flex items-center gap-1 font-bold ${user.returnPct >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                {user.returnPct >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                {fmt(user.returnPct)}
              </div>
              {!user.isYou ? (
                <button onClick={() => removeFriend(user.username)} disabled={busy} className="p-1 text-gray-300 transition-colors hover:text-red-500 disabled:opacity-50" aria-label="Удалить">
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

