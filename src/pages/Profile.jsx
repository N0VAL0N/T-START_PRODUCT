import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Settings, Pencil, Camera, Check, X, Plus, History, Shirt, Trophy,
  TrendingUp, TrendingDown, Wallet, Target, ArrowRight, UserRound,
} from 'lucide-react';
import Mascot from '../components/Mascot';
import DepositModal from '../components/DepositModal';
import AvatarEditor from '../components/profile/AvatarEditor';
import AchievementsPanel from '../components/profile/AchievementsPanel';
import { TradeHistoryPage } from '../components/profile/TradeHistory';
import { useQuotes } from '../hooks/useQuotes';
import { useUserStore } from '../store/userStore';
import { aggregateHoldings, portfolioInvested } from '../utils/portfolio';
import { fmtPrice } from '../utils/format';
import { createAchievementStats, evaluateAchievements, getLevelInfo } from '../data/achievements';

const signed = (value) => {
  const v = Number(value) || 0;
  if (v > 0) return `+${fmtPrice(v)}`;
  if (v < 0) return `−${fmtPrice(Math.abs(v))}`;
  return fmtPrice(0);
};

const TABS = [
  { id: 'overview', label: 'Обзор', icon: UserRound },
  { id: 'history', label: 'История', icon: History },
  { id: 'achievements', label: 'Достижения', icon: Trophy },
];

export default function Profile({ userData }) {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const [tab, setTab] = useState('overview');
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState(userData.name || '');
  const [bioDraft, setBioDraft] = useState(userData.bio || '');
  const [avatarFile, setAvatarFile] = useState(null);
  const [depositOpen, setDepositOpen] = useState(false);

  const updateProfile = useUserStore((s) => s.updateProfile);
  const applyEconomy = useUserStore((s) => s.applyEconomy);
  const setBalance = useUserStore((s) => s.setBalance);
  const trackEvent = useUserStore((s) => s.trackEvent);

  const holdings = useMemo(
    () => aggregateHoldings(userData.portfolioStocks),
    [userData.portfolioStocks],
  );
  const tickers = useMemo(() => holdings.map((h) => h.ticker), [holdings]);
  const { byTicker } = useQuotes(tickers);

  const portfolioValue = useMemo(() => {
    if (!holdings.length) return Number(userData.portfolio) || 0;
    let value = 0;
    for (const h of holdings) {
      const q = byTicker[h.ticker];
      const price = Number(q?.priceExact ?? h.avgPrice) || 0;
      value += price * h.qty;
    }
    return Math.round(value);
  }, [holdings, byTicker, userData.portfolio]);

  const balance = Number(userData.balance) || 0;
  const costBasis = Number(userData.investedTotal) || portfolioInvested(holdings);
  const realizedPnl = Number(userData.realizedPnl) || 0;
  // «Доходность» в профиле — полная: реализованная прибыль + переоценка портфеля.
  const unrealizedPnl = holdings.length ? portfolioValue - costBasis : 0;
  const totalPnl = realizedPnl + unrealizedPnl;
  const profitBase = Number(userData.depositedTotal) || costBasis || 0;
  const returnPct = profitBase > 0 ? (totalPnl / profitBase) * 100 : 0;
  const isUp = totalPnl > 0;
  const isDown = totalPnl < 0;

  const goalAmount = Number(userData.goalSum) || 5000;
  const goalProgress = Math.min(100, Math.round((portfolioValue / goalAmount) * 100));
  const goalLeft = Math.max(0, goalAmount - portfolioValue);

  const stats = useMemo(() => createAchievementStats(userData, {
    marketValue: portfolioValue,
    holdingsCount: holdings.length,
    netWorth: balance + portfolioValue,
  }), [userData, portfolioValue, holdings.length, balance]);

  const achievements = useMemo(() => evaluateAchievements(stats), [stats]);
  const level = useMemo(() => getLevelInfo(stats), [stats]);
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  const startEdit = () => {
    setNameDraft(userData.name || '');
    setBioDraft(userData.bio || '');
    setEditing(true);
  };

  const saveProfile = () => {
    const name = nameDraft.trim().slice(0, 40);
    if (!name) return;
    updateProfile({ name, bio: bioDraft.trim().slice(0, 240) });
    setEditing(false);
    trackEvent?.('Обновлён профиль');
  };

  const pickAvatar = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !String(file.type).startsWith('image/')) return;
    setAvatarFile(file);
  };

  const saveAvatar = (dataUrl) => {
    updateProfile({ avatar: dataUrl });
    setAvatarFile(null);
    trackEvent?.('Обновлён аватар');
  };

  const removeAvatar = () => {
    updateProfile({ avatar: null });
    trackEvent?.('Удалён аватар');
  };

  return (
    <div className="page-container page-container--default">
      <header className="flex justify-between items-center mb-5">
        <h1 className="text-2xl md:text-3xl font-bold text-gray-900 dark:text-white">Профиль</h1>
        <button
          type="button"
          onClick={() => navigate('/settings')}
          className="p-2.5 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 text-gray-500 hover:text-yellow-600 dark:hover:text-yellow-400 transition-colors"
          aria-label="Настройки"
        >
          <Settings size={21} />
        </button>
      </header>

      {/* ---------- карточка профиля ---------- */}
      <section className="rounded-3xl overflow-hidden bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 mb-4">
        <div className="h-24 bg-gradient-to-r from-yellow-400 via-amber-300 to-yellow-500 relative">
          <div className="absolute inset-0 opacity-20 bg-[radial-gradient(circle_at_20%_120%,white,transparent_45%),radial-gradient(circle_at_85%_-20%,white,transparent_40%)]" />
        </div>
        <div className="px-5 pb-5">
          <div className="-mt-12 flex items-end justify-between gap-3">
            <div className="relative">
              <div className="w-24 h-24 rounded-full overflow-hidden bg-yellow-400 ring-4 ring-white dark:ring-[#1e1e1e] flex items-center justify-center">
                {userData.avatar ? (
                  <img src={userData.avatar} alt="Аватар" className="w-full h-full object-cover" />
                ) : (
                  <Mascot outfitId={userData.activeOutfit} size={78} />
                )}
              </div>
              {editing && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-gray-900 text-white ring-2 ring-white dark:ring-[#1e1e1e] flex items-center justify-center hover:bg-black"
                  aria-label="Сменить аватар"
                >
                  <Camera size={15} />
                </button>
              )}
            </div>

            {editing ? (
              <div className="flex items-center gap-2 pb-1">
                {userData.avatar && (
                  <button type="button" onClick={removeAvatar} className="text-xs font-bold text-red-500 px-2 py-1.5">
                    Удалить фото
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="p-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-500"
                  aria-label="Отмена"
                >
                  <X size={18} />
                </button>
                <button
                  type="button"
                  onClick={saveProfile}
                  disabled={!nameDraft.trim()}
                  className="p-2.5 rounded-xl bg-yellow-400 text-black hover:bg-yellow-300 disabled:opacity-50"
                  aria-label="Сохранить профиль"
                >
                  <Check size={18} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={startEdit}
                className="mb-1 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 text-xs font-bold hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                <Pencil size={14} /> Изменить
              </button>
            )}
          </div>

          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={pickAvatar} className="hidden" />

          <div className="mt-3">
            {editing ? (
              <>
                <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1" htmlFor="profile-name">Имя</label>
                <input
                  id="profile-name"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  maxLength={40}
                  className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-[#121212] border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white font-bold outline-none focus:border-yellow-400"
                />
                <div className="flex justify-between items-center mt-3 mb-1">
                  <label className="text-[11px] font-bold text-gray-400 uppercase" htmlFor="profile-bio">О себе</label>
                  <span className="text-[10px] text-gray-400">{bioDraft.length}/240</span>
                </div>
                <textarea
                  id="profile-bio"
                  value={bioDraft}
                  onChange={(e) => setBioDraft(e.target.value.slice(0, 240))}
                  rows={3}
                  maxLength={240}
                  placeholder="Пара слов о том, зачем ты инвестируешь"
                  className="w-full px-3 py-2.5 rounded-xl bg-gray-50 dark:bg-[#121212] border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:border-yellow-400 resize-none"
                />
              </>
            ) : (
              <>
                <h2 className="text-2xl font-bold text-gray-900 dark:text-white leading-tight">{userData.name || 'Инвестор'}</h2>
                <p className={`text-sm mt-1 ${userData.bio ? 'text-gray-600 dark:text-gray-300' : 'text-gray-400'}`}>
                  {userData.bio || 'Добавь пару слов о себе'}
                </p>
              </>
            )}
          </div>

          <div className="mt-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-yellow-400/15 text-yellow-700 dark:text-yellow-400 text-xs font-bold">
                Уровень {level.number} · {level.name}
              </span>
              <span className="text-[11px] text-gray-500">
                {level.nextName ? `${level.xp} XP · до «${level.nextName}» ${level.toNext}` : `${level.xp} XP · максимум`}
              </span>
            </div>
            <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
              <div className="bg-yellow-400 h-2 rounded-full transition-all" style={{ width: `${level.progressPct}%` }} />
            </div>
          </div>
        </div>
      </section>

      {/* ---------- вкладки ---------- */}
      <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-gray-100 dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 mb-4" role="tablist" aria-label="Разделы профиля">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => { setTab(id); trackEvent?.(`Профиль: ${label}`); }}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold transition-colors ${
                active
                  ? 'bg-white dark:bg-[#2a2a2a] text-gray-900 dark:text-white shadow-sm'
                  : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              <Icon size={16} className={active ? 'text-yellow-500' : ''} />
              {label}
              {id === 'achievements' && unlockedCount > 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-yellow-400 text-black">{unlockedCount}</span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && (
        <>
          {/* ---------- доходность ---------- */}
          <section className="rounded-3xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 p-5 mb-4 text-gray-900 dark:text-white">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Доходность</p>
                <p className={`text-4xl font-extrabold mt-1 flex items-center gap-2 ${
                  isUp ? 'text-emerald-600 dark:text-emerald-400' : isDown ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white'
                }`}>
                  {isUp ? <TrendingUp size={26} /> : isDown ? <TrendingDown size={26} /> : null}
                  {returnPct > 0 ? '+' : ''}{returnPct.toFixed(1)}%
                </p>
                <p className={`text-sm mt-1 ${isUp ? 'text-emerald-600 dark:text-emerald-400' : isDown ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>
                  {signed(totalPnl)} всего
                </p>
              </div>
              <div className="w-11 h-11 rounded-2xl bg-yellow-400/15 text-yellow-600 dark:text-yellow-400 flex items-center justify-center shrink-0">
                <Wallet size={22} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 mt-4">
              <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2">
                <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase font-bold">Портфель</p>
                <p className="text-sm font-bold mt-0.5">{fmtPrice(portfolioValue)}</p>
              </div>
              <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2">
                <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase font-bold">Свободно</p>
                <p className="text-sm font-bold mt-0.5">{fmtPrice(balance)}</p>
              </div>
              <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2">
                <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase font-bold">Вложено</p>
                <p className="text-sm font-bold mt-0.5">{fmtPrice(costBasis)}</p>
              </div>
              <div className="rounded-xl bg-gray-50 dark:bg-white/5 px-3 py-2">
                <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase font-bold">Зафиксировано</p>
                <p className={`text-sm font-bold mt-0.5 ${realizedPnl > 0 ? 'text-emerald-600 dark:text-emerald-400' : realizedPnl < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>
                  {signed(realizedPnl)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-3">С учётом текущей рыночной цены бумаг. Расходы уже в цене сделки.</p>
          </section>

          {/* ---------- быстрые действия ---------- */}
          <div className="grid grid-cols-3 gap-2 mb-4">
            <button
              type="button"
              onClick={() => { trackEvent?.('Профиль: Пополнить'); setDepositOpen(true); }}
              className="flex flex-col items-center gap-1.5 py-3 rounded-2xl bg-yellow-400 text-black font-bold text-xs hover:bg-yellow-300 transition-colors"
            >
              <Plus size={20} /> Пополнить
            </button>
            <button
              type="button"
              onClick={() => { setTab('history'); trackEvent?.('Профиль: История'); }}
              className="flex flex-col items-center gap-1.5 py-3 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 text-gray-700 dark:text-gray-200 font-bold text-xs hover:border-yellow-300 transition-colors"
            >
              <History size={20} className="text-yellow-500" /> История
            </button>
            <button
              type="button"
              onClick={() => { trackEvent?.('Профиль: Гардероб'); navigate('/wardrobe'); }}
              className="flex flex-col items-center gap-1.5 py-3 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 text-gray-700 dark:text-gray-200 font-bold text-xs hover:border-yellow-300 transition-colors"
            >
              <Shirt size={20} className="text-yellow-500" /> Гардероб
            </button>
          </div>

          {/* ---------- цель ---------- */}
          <section className="rounded-3xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 p-5 mb-4">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-yellow-400/15 text-yellow-600 dark:text-yellow-400 flex items-center justify-center shrink-0">
                  <Target size={20} />
                </div>
                <div>
                  <p className="text-xs font-bold text-gray-400 uppercase">Цель</p>
                  <p className="font-bold text-gray-900 dark:text-white">{userData.goal || 'Первые 5 000 ₽'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="text-xs font-bold text-yellow-600 dark:text-yellow-400 flex items-center gap-0.5"
              >
                Изменить <ArrowRight size={13} />
              </button>
            </div>
            <div className="flex items-end justify-between mb-1.5">
              <span className="text-sm font-bold text-gray-900 dark:text-white">{fmtPrice(portfolioValue)}</span>
              <span className="text-[11px] text-gray-500">из {fmtPrice(goalAmount)}</span>
            </div>
            <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2.5">
              <div className="bg-yellow-400 h-2.5 rounded-full transition-all" style={{ width: `${goalProgress}%` }} />
            </div>
            <p className="text-[11px] text-gray-500 mt-2">
              {goalLeft > 0 ? `Осталось ${fmtPrice(goalLeft)} · ${goalProgress}% пути` : 'Цель достигнута — можно ставить новую'}
            </p>
          </section>

          {/* ---------- достижения (кратко) ---------- */}
          <section className="mb-4">
            <AchievementsPanel achievements={achievements} compact onOpenAll={() => setTab('achievements')} />
          </section>
        </>
      )}

      {tab === 'history' && (
        <div className="mb-4">
          <TradeHistoryPage />
        </div>
      )}

      {tab === 'achievements' && (
        <div className="mb-4">
          <AchievementsPanel achievements={achievements} />
        </div>
      )}

      {depositOpen && (
        <DepositModal
          open={depositOpen}
          onClose={() => setDepositOpen(false)}
          userData={userData}
          onDeposit={(amount, res) => {
            // Сервер вернул новую экономику — берём её (не прибавляем дважды).
            if (res?.economy) applyEconomy(res.economy);
            else setBalance((Number(userData.balance) || 0) + amount);
          }}
        />
      )}

      {avatarFile && (
        <AvatarEditor
          file={avatarFile}
          onCancel={() => setAvatarFile(null)}
          onSave={saveAvatar}
        />
      )}
    </div>
  );
}
