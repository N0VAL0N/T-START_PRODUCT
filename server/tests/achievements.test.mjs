// ===== Достижения и уровень: чистые функции профиля =====
// Проверяем то, что видит пользователь: прогресс не выходит за цель, достижения
// открываются только по реальным метрикам, XP/уровни считаются монотонно.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ACHIEVEMENTS, LEVELS, createAchievementStats, evaluateAchievements, getLevelInfo,
} from '../../src/data/achievements.js';

const byId = (list, id) => list.find((a) => a.id === id);
const story = JSON.parse(readFileSync(new URL('../../src/data/story.json', import.meta.url), 'utf8'));

test('достижения: уникальные id и достижимые цели', () => {
  assert.equal(ACHIEVEMENTS.length, 10);
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
  // «Выпускник» должен открываться ровно после последней главы, а не «когда-нибудь».
  assert.equal(byId(ACHIEVEMENTS, 'graduate').target, story.chapters.length);
  for (const a of ACHIEVEMENTS) {
    assert.ok(a.target > 0, `${a.id}: target должен быть > 0`);
    assert.equal(typeof a.value, 'function', `${a.id}: value должна быть функцией`);
    assert.equal(typeof a.progress, 'function', `${a.id}: progress должна быть функцией`);
  }
});

test('createAchievementStats: битые данные не ломают профиль', () => {
  const stats = createAchievementStats({
    chaptersDone: [1, '2', 2, null, 'x'],
    deals: '3',
    realizedPnl: -120,
    daysStreak: 4,
    examPassed: true,
    tournamentBestPlace: 1,
  }, { marketValue: 1500, holdingsCount: 2, netWorth: 2500 });
  assert.equal(stats.chapters, 2); // 1 и 2, дубли и мусор отброшены
  assert.equal(stats.deals, 3);
  assert.equal(stats.realizedPnl, -120);
  assert.equal(stats.examPassed, true);
  assert.equal(stats.tournamentWin, true);
  assert.equal(stats.marketValue, 1500);
  assert.equal(stats.netWorth, 2500);

  const empty = createAchievementStats(null, null);
  assert.equal(empty.chapters, 0);
  assert.equal(empty.deals, 0);
  assert.equal(empty.goalSum, 5000);
});

test('evaluateAchievements: прогресс зажат целью, unlock только по факту', () => {
  const stats = createAchievementStats({
    chaptersDone: [0, 1, 2, 3, 4, 5],
    deals: 0,
    examPassed: false,
    tournamentBestPlace: null,
  }, { marketValue: 0, holdingsCount: 0, netWorth: 0 });
  const list = evaluateAchievements(stats);
  const firstStep = byId(list, 'first-step');
  const fiveChapters = byId(list, 'five-chapters');
  const graduate = byId(list, 'graduate');

  assert.equal(firstStep.unlocked, true);
  assert.equal(firstStep.value, firstStep.target); // 6 глав → value = 1
  assert.equal(fiveChapters.unlocked, true);
  assert.equal(fiveChapters.value, fiveChapters.target); // 6 → 5
  assert.equal(graduate.unlocked, false);
  assert.equal(graduate.value, 6);
  assert.ok(list.every((a) => a.value >= 0 && a.value <= a.target));
  assert.ok(list.every((a) => typeof a.progressLabel === 'string' && a.progressLabel.length > 0));
});

test('getLevelInfo: XP растёт от действий, границы уровней не прыгают', () => {
  const zero = createAchievementStats(null, null);
  const start = getLevelInfo(zero);
  assert.equal(start.xp, 0);
  assert.equal(start.number, 1);
  assert.equal(start.name, LEVELS[0].name);
  assert.equal(start.nextName, LEVELS[1].name);
  assert.equal(start.toNext, LEVELS[1].min);

  const active = createAchievementStats({
    chaptersDone: [1, 2],
    deals: 2,
    daysStreak: 7,
    examPassed: true,
    tournamentBestPlace: 1,
  }, { marketValue: 1000, holdingsCount: 2, netWorth: 1500 });
  const level = getLevelInfo(active);
  assert.equal(level.xp, 2 * 15 + 2 * 20 + 40 + 7 * 3 + 2 * 5 + 100); // 241
  assert.equal(level.number, 3);
  assert.equal(level.name, 'Инвестор');
  assert.equal(level.nextName, 'Стратег');
  assert.equal(level.toNext, LEVELS[3].min - level.xp);
  assert.ok(level.progressPct > 0 && level.progressPct < 100);
});
