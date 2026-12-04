// ===== Цель онбординга → серверный снимок профиля =====
// Регистрация создаёт user_state только с balance/depositedTotal. Если не
// перенести goal/goalSum, дашборд показывал дефолт вместо введённой цели.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeOnboardingGoal, normalizeOnboardingGoal } from '../../src/utils/goal.js';

test('normalizeOnboardingGoal: обрезает имя и приводит сумму к числу', () => {
  assert.deepEqual(
    normalizeOnboardingGoal({ name: '  Отпуск  ', sum: '30000.4' }),
    { name: 'Отпуск', sum: 30000 },
  );
  assert.equal(normalizeOnboardingGoal({ name: 'И'.repeat(200), sum: 1 }).name.length, 120);
  assert.deepEqual(normalizeOnboardingGoal({ name: '', sum: '5000' }), { name: '', sum: 5000 });
});

test('normalizeOnboardingGoal: пустая цель — это null, а не нулевой мусор', () => {
  assert.equal(normalizeOnboardingGoal(null), null);
  assert.equal(normalizeOnboardingGoal({}), null);
  assert.equal(normalizeOnboardingGoal({ name: '   ', sum: '0' }), null);
  assert.equal(normalizeOnboardingGoal({ name: '   ', sum: '-100' }), null);
});

test('mergeOnboardingGoal: новый серверный профиль получает цель из онбординга', () => {
  const fresh = { balance: 1000, depositedTotal: 1000 };
  const merged = mergeOnboardingGoal(fresh, { name: 'Отпуск', sum: '30000' });
  assert.equal(merged.goal, 'Отпуск');
  assert.equal(merged.goalSum, 30000);
  assert.equal(merged.balance, 1000);
  // Исходный снимок не мутируем: его использует остальная логика входа.
  assert.equal(fresh.goal, undefined);
  assert.equal(fresh.goalSum, undefined);
});

test('mergeOnboardingGoal: сохранённая цель существующего аккаунта важнее', () => {
  const existing = { goal: 'Машина', goalSum: 500000, balance: 2000 };
  assert.equal(mergeOnboardingGoal(existing, { name: 'Отпуск', sum: '30000' }), existing);
});

test('mergeOnboardingGoal: частичная цель не затирает уже известные поля', () => {
  assert.deepEqual(
    mergeOnboardingGoal({ balance: 1000 }, { name: 'Дом', sum: '' }),
    { balance: 1000, goal: 'Дом' },
  );
  assert.deepEqual(
    mergeOnboardingGoal({ balance: 1000 }, { name: '', sum: '10000' }),
    { balance: 1000, goalSum: 10000 },
  );
});
