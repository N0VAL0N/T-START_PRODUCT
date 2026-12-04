// ===== Цель из онбординга =====
// Шаг 6 присылает { name, sum } строками из input. Нормализуем сразу, чтобы
// в стор и на сервер уходили предсказуемые значения (число, без пробелов).
export function normalizeOnboardingGoal(value) {
  if (!value || typeof value !== 'object') return null;
  const name = typeof value.name === 'string' ? value.name.trim().slice(0, 120) : '';
  const sum = Math.max(0, Math.round(Number(value.sum) || 0));
  if (!name && sum <= 0) return null;
  return { name, sum };
}

// Первый серверный снимок нового аккаунта не содержит goal/goalSum: переносим
// туда цель из онбординга. Если сервер уже знает цель, его значение важнее —
// вход в существующий аккаунт не должен перетирать сохранённую цель.
export function mergeOnboardingGoal(userData, value) {
  if (!userData || typeof userData !== 'object') return userData;
  const goal = normalizeOnboardingGoal(value);
  if (!goal || userData.goal) return userData;
  const next = { ...userData };
  if (goal.name) next.goal = goal.name;
  if (!(Number(next.goalSum) > 0) && goal.sum > 0) next.goalSum = goal.sum;
  return next;
}
