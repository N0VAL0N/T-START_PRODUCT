// ===== Достижения и уровень профиля =====
// Не декоративные карточки: каждое достижение считается из реальных данных
// (главы, сделки, портфель, экзамен, серия, турнир) и показывает прогресс.

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Единый набор метрик, который передаёт страница профиля. */
export function createAchievementStats(userData, market) {
  const u = userData || {};
  const chaptersDone = (Array.isArray(u.chaptersDone) ? u.chaptersDone : [])
    .filter((v) => v !== null && v !== undefined && v !== '')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0);
  return {
    chapters: new Set(chaptersDone).size,
    deals: Number(u.deals) || 0,
    marketValue: Number(market?.marketValue) || 0,
    holdingsCount: Number(market?.holdingsCount) || 0,
    examPassed: u.examPassed === true,
    realizedPnl: Number(u.realizedPnl) || 0,
    streak: Number(u.daysStreak) || 0,
    netWorth: Number(market?.netWorth) || 0,
    goalSum: Number(u.goalSum) || 5000,
    tournamentWin: Number(u.tournamentBestPlace) === 1,
  };
}

export const ACHIEVEMENTS = [
  {
    id: 'first-step',
    title: 'Первый шаг',
    desc: 'Пройди первую главу путешествия.',
    icon: 'compass',
    target: 1,
    value: (s) => s.chapters,
    progress: (v, t) => `${Math.min(v, t)} из ${t} глав`,
  },
  {
    id: 'five-chapters',
    title: 'В теме',
    desc: 'Пройди пять глав и разберись в основах.',
    icon: 'book',
    target: 5,
    value: (s) => s.chapters,
    progress: (v, t) => `${Math.min(v, t)} из ${t} глав`,
  },
  {
    id: 'graduate',
    title: 'Выпускник',
    desc: 'Пройди весь путь T-Start до последней главы.',
    icon: 'graduation',
    target: 18,
    value: (s) => s.chapters,
    progress: (v, t) => `${Math.min(v, t)} из ${t} глав`,
  },
  {
    id: 'first-deal',
    title: 'Первая сделка',
    desc: 'Купи или продай первую бумагу.',
    icon: 'lineChart',
    target: 1,
    value: (s) => s.deals,
    progress: (v, t) => `${Math.min(v, t)} из ${t} сделки`,
  },
  {
    id: 'portfolio-500',
    title: 'Свой портфель',
    desc: 'Собери портфель рыночной стоимостью от 500 ₽.',
    icon: 'briefcase',
    target: 500,
    value: (s) => s.marketValue,
    progress: (v, t) => `${Math.min(v, t).toLocaleString('ru-RU')} из ${t.toLocaleString('ru-RU')} ₽`,
  },
  {
    id: 'three-stocks',
    title: 'Не все яйца в одной корзине',
    desc: 'Держи бумаги трёх разных компаний.',
    icon: 'layers',
    target: 3,
    value: (s) => s.holdingsCount,
    progress: (v, t) => `${Math.min(v, t)} из ${t} бумаг`,
  },
  {
    id: 'first-profit',
    title: 'В плюсе',
    desc: 'Держи реализованный результат положительным.',
    icon: 'wallet',
    target: 1,
    value: (s) => (s.realizedPnl > 0 ? 1 : 0),
    progress: (v) => (v ? 'Реализованная прибыль положительная' : 'Пока без прибыли'),
  },
  {
    id: 'exam-passed',
    title: 'Экзамен сдан',
    desc: 'Пройди мини-экзамен по акции без ошибок.',
    icon: 'award',
    target: 1,
    value: (s) => (s.examPassed ? 1 : 0),
    progress: (v) => (v ? 'Сдано' : 'Пока не сдан'),
  },
  {
    id: 'streak-7',
    title: 'Неделя в ритме',
    desc: 'Заходи в приложение семь дней подряд.',
    icon: 'flame',
    target: 7,
    value: (s) => s.streak,
    progress: (v, t) => `${Math.min(v, t)} из ${t} дней`,
  },
  {
    id: 'champion',
    title: 'Чемпион',
    desc: 'Займи первое место в «Дружеском вызове».',
    icon: 'trophy',
    target: 1,
    value: (s) => (s.tournamentWin ? 1 : 0),
    progress: (v) => (v ? '1-е место' : 'Победа в турнире'),
  },
];

/** Доходность и достижения считаются из одних и тех же метрик. */
export function evaluateAchievements(stats) {
  return ACHIEVEMENTS.map((a) => {
    const raw = Number(a.value(stats)) || 0;
    const value = clamp(raw, 0, a.target);
    return {
      ...a,
      value,
      unlocked: raw >= a.target,
      progressLabel: a.progress(raw, a.target, stats),
    };
  });
}

// Уровень — про Engagement, а не про размер депозита: XP растёт от действий.
export const LEVELS = [
  { name: 'Новичок', min: 0 },
  { name: 'Ученик', min: 40 },
  { name: 'Инвестор', min: 120 },
  { name: 'Стратег', min: 260 },
  { name: 'Профи', min: 500 },
];

export function getLevelInfo(stats) {
  const xp = Math.round(
    stats.deals * 15
    + stats.chapters * 20
    + (stats.examPassed ? 40 : 0)
    + Math.min(stats.streak, 30) * 3
    + Math.floor(stats.marketValue / 500) * 5
    + (stats.tournamentWin ? 100 : 0),
  );
  let index = 0;
  for (let i = 0; i < LEVELS.length; i += 1) if (xp >= LEVELS[i].min) index = i;
  const current = LEVELS[index];
  const next = LEVELS[index + 1] || null;
  const span = next ? next.min - current.min : 1;
  return {
    xp,
    number: index + 1,
    name: current.name,
    nextName: next?.name || null,
    toNext: next ? next.min - xp : 0,
    progressPct: next ? Math.min(100, Math.round(((xp - current.min) / span) * 100)) : 100,
  };
}
