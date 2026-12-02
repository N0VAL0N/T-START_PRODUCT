// Чистые функции дружеского вызова: без БД и сети.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TOURNAMENT_FRIENDS,
  normalizeFriendNames,
  normalizeUserQuery,
  stockSnapshot,
  buildLeaderboard,
} from '../tournament.mjs';

test('normalizeFriendNames: строки/объекты, регистр и лимит', () => {
  const list = normalizeFriendNames([
    'Alice', { name: 'alice' }, ' Bob ', '', 'x', { name: 'Bob' }, 'Carol',
  ]);
  assert.deepEqual(list, ['Alice', 'Bob', 'Carol']);

  const many = Array.from({ length: MAX_TOURNAMENT_FRIENDS + 5 }, (_, i) => `user${i}`);
  assert.equal(normalizeFriendNames(many).length, MAX_TOURNAMENT_FRIENDS);
  assert.deepEqual(normalizeFriendNames(null), []);
});

test('normalizeUserQuery: trim, пустой запрос и лимит длины', () => {
  assert.equal(normalizeUserQuery('  Alice  '), 'Alice');
  assert.equal(normalizeUserQuery(null), '');
  assert.equal(normalizeUserQuery(undefined), '');
  assert.equal(normalizeUserQuery('x'.repeat(60)).length, 40);
});

test('stockSnapshot: дубли тикеров, стоимость и взвешенная доходность', () => {
  const quotes = {
    SBER: { priceExact: 300, change: 2 },
    GAZP: { priceExact: 100, change: -1 },
  };
  const snap = stockSnapshot([
    { ticker: 'SBER', price: 200, qty: 2 },
    { ticker: 'sber', price: 200, qty: 1 },
    { ticker: 'GAZP', price: 100, qty: 1 },
    { ticker: 'BAD1', price: 10, qty: 1 },
  ], quotes);
  assert.equal(snap.positions, 2);
  // 300 × 3 + 100 × 1
  assert.equal(snap.portfolioValue, 1000);
  // (2% × 600 + (-1%) × 100) / 700 = 1.57%
  assert.equal(snap.returnPct, 1.57);
});

test('stockSnapshot: пустой портфель и отсутствие котировок не выдумывают доходность', () => {
  assert.deepEqual(stockSnapshot([], {}), { returnPct: 0, portfolioValue: 0, positions: 0 });
  const snap = stockSnapshot([{ ticker: 'SBER', price: 100, qty: 1 }], {});
  assert.equal(snap.positions, 1);
  assert.equal(snap.portfolioValue, 100);
  assert.equal(snap.returnPct, 0);
});

test('buildLeaderboard: места по доходности, isYou и стабильный tie-break', () => {
  const board = buildLeaderboard({
    me: { username: 'me', stocks: [{ ticker: 'SBER', price: 100, qty: 1 }] },
    members: [
      { username: 'bob', stocks: [{ ticker: 'GAZP', price: 100, qty: 1 }] },
      { username: 'alice', stocks: [] },
    ],
    quotes: {
      SBER: { priceExact: 110, change: 10 },
      GAZP: { priceExact: 90, change: -10 },
    },
  });
  assert.deepEqual(board.map((u) => [u.username, u.place, u.isYou]), [
    ['me', 1, true],
    ['alice', 2, false],
    ['bob', 3, false],
  ]);
  assert.equal(board[0].returnPct, 10);
  assert.equal(board[2].returnPct, -10);

  // Равные результаты сортируются по логину, а не в случайном порядке.
  const tied = buildLeaderboard({
    me: { username: 'zed', stocks: [] },
    members: [{ username: 'ann', stocks: [] }],
    quotes: {},
  });
  assert.deepEqual(tied.map((u) => u.username), ['ann', 'zed']);
});
