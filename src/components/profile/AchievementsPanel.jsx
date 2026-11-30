import {
  Compass, BookOpen, GraduationCap, TrendingUp, Briefcase,
  Layers, Wallet, Award, Flame, Trophy, Lock, Check, ArrowRight,
} from 'lucide-react';

const ICONS = {
  compass: Compass,
  book: BookOpen,
  graduation: GraduationCap,
  lineChart: TrendingUp,
  briefcase: Briefcase,
  layers: Layers,
  wallet: Wallet,
  award: Award,
  flame: Flame,
  trophy: Trophy,
};

/**
 * Достижения с реальным прогрессом.
 * compact — 4 самые «близкие» карточки для обзора профиля.
 */
export default function AchievementsPanel({ achievements, compact = false, onOpenAll }) {
  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  const list = compact
    ? [...achievements]
      .sort((a, b) => {
        if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
        return (b.value / b.target) - (a.value / a.target);
      })
      .slice(0, 4)
    : [...achievements].sort((a, b) => {
      if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
      return (b.value / b.target) - (a.value / a.target);
    });

  return (
    <section>
      <div className="flex items-end justify-between gap-3 mb-4">
        <div>
          <p className="text-xs font-bold text-gray-500 px-1">ДОСТИЖЕНИЯ</p>
          <p className="text-sm text-gray-500 dark:text-gray-400 px-1 mt-1">
            {unlockedCount} из {achievements.length} получено
          </p>
        </div>
        {compact && onOpenAll && (
          <button
            type="button"
            onClick={onOpenAll}
            className="text-sm font-bold text-yellow-600 dark:text-yellow-500 hover:text-yellow-700 dark:hover:text-yellow-400 flex items-center gap-1"
          >
            Все <ArrowRight size={16} />
          </button>
        )}
      </div>

      <div className={`grid gap-3 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-3'}`}>
        {list.map((a) => {
          const Icon = ICONS[a.icon] || Award;
          const pct = Math.round((a.value / a.target) * 100);
          return (
            <article
              key={a.id}
              className={`rounded-2xl border p-4 transition-colors ${
                a.unlocked
                  ? 'bg-yellow-50 dark:bg-[#2a2416] border-yellow-300/70 dark:border-yellow-700/50'
                  : 'bg-white dark:bg-[#1e1e1e] border-gray-100 dark:border-gray-800'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  a.unlocked
                    ? 'bg-yellow-400 text-black'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-400'
                }`}>
                  {a.unlocked ? <Check size={20} /> : <Lock size={18} />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-bold text-sm text-gray-900 dark:text-white leading-tight">{a.title}</h3>
                    <Icon size={18} className={a.unlocked ? 'text-yellow-600 dark:text-yellow-400 shrink-0' : 'text-gray-300 dark:text-gray-600 shrink-0'} />
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-snug">{a.desc}</p>
                </div>
              </div>

              <div className="mt-3">
                <div className="flex justify-between text-[11px] text-gray-500 mb-1.5">
                  <span className={a.unlocked ? 'text-yellow-700 dark:text-yellow-400 font-bold' : ''}>
                    {a.unlocked ? 'Получено' : 'Прогресс'}
                  </span>
                  <span>{a.progressLabel}</span>
                </div>
                <div className="h-1.5 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${a.unlocked ? 'bg-yellow-400' : 'bg-yellow-400/70'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
