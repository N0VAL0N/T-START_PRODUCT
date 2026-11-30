import { QUEST_REWARD } from './state.mjs';
import { moscowDayKey } from './day.mjs';

export function createDeposit({ config }) {
  const DEPOSIT_DAILY_LIMIT = config.DEPOSIT_DAILY_LIMIT;
  const depositUsage = new Map();
  // Одноразовый приветственный бонус за первый урок (режим без БД): кто уже забрал.
  const questClaimed = new Set();
  const todayKey = () => moscowDayKey();

  function getDepositStatus(userId) {
    const key = String(userId || 'anon');
    const rec = depositUsage.get(key);
    const today = todayKey();
    const used = rec && rec.date === today ? rec.used : 0;
    return {
      limit: DEPOSIT_DAILY_LIMIT,
      used,
      remaining: Math.max(0, DEPOSIT_DAILY_LIMIT - used),
      questClaimed: questClaimed.has(key),
      questReward: QUEST_REWARD,
    };
  }

  function registerDeposit(userId, amount) {
    const value = Math.round(Number(amount) || 0);
    if (value <= 0) throw new Error('BAD_AMOUNT');
    const key = String(userId || 'anon');
    const today = todayKey();
    const rec = depositUsage.get(key);
    const used = rec && rec.date === today ? rec.used : 0;
    if (used + value > DEPOSIT_DAILY_LIMIT) {
      const err = new Error('DEPOSIT_LIMIT_EXCEEDED');
      err.remaining = Math.max(0, DEPOSIT_DAILY_LIMIT - used);
      throw err;
    }
    depositUsage.set(key, { date: today, used: used + value });
    return { limit: DEPOSIT_DAILY_LIMIT, used: used + value, remaining: Math.max(0, DEPOSIT_DAILY_LIMIT - (used + value)) };
  }

  /**
   * Приветственный бонус за первый урок (fallback без БД). Сумму задаёт сервер, клейм — один раз.
   * Повтор → Error('QUEST_ALREADY_CLAIMED').
   */
  function claimQuest(userId) {
    const key = String(userId || 'anon');
    if (questClaimed.has(key)) throw new Error('QUEST_ALREADY_CLAIMED');
    const status = registerDeposit(key, QUEST_REWARD);
    questClaimed.add(key);
    return { ok: true, amount: QUEST_REWARD, questClaimed: true, questReward: QUEST_REWARD, ...status };
  }

  return { getDepositStatus, registerDeposit, claimQuest };
}