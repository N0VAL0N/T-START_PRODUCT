// ===== Тесты серверной модели состояния =====
// Чистые функции: без БД и сети, поэтому запускаются обычным `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  START_BALANCE, MAX_ANALYTICS, MAX_HOLDING_ROWS, QUEST_REWARD, holdingQty,
  normalizeEconomy, pickEconomy, splitPatch, deriveOutfits,
} from '../state.mjs';

const rows = (n) => Array.from({ length: n }, (_, i) => ({
  ticker: toTicker(i), name: `Бумага ${i}`, price: 100, qty: 1,
}));
// 0 → A, 25 → Z, 26 → AA … (валидный тикер: только латинские буквы)
function toTicker(i) {
  let n = i + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

test('normalizeEconomy: пустой профиль получает стартовый капитал', () => {
  const s = normalizeEconomy({});
  assert.equal(s.balance, START_BALANCE);
  assert.deepEqual(s.portfolioStocks, []);
  assert.equal(s.portfolio, 0);
  assert.equal(s.investedTotal, 0);
  assert.equal(s.realizedPnl, 0);
  assert.equal(s.profitability, 0);
  assert.equal(s.deals, 0);
  assert.deepEqual(s.unlockedOutfits, ['default']);
});

test('normalizeEconomy: старая строка без qty считается одной штукой', () => {
  const s = normalizeEconomy({
    balance: 900,
    portfolioStocks: [{ ticker: 'gazp', price: '123.6' }],
  });
  assert.deepEqual(s.portfolioStocks, [{ ticker: 'GAZP', name: 'GAZP', price: 123.6, qty: 1 }]);
  assert.equal(s.portfolio, 123.6);
  assert.equal(s.investedTotal, 123.6);
});

test('normalizeEconomy: портфель = сумма price × qty, кривые тикеры отбрасываются', () => {
  const s = normalizeEconomy({
    portfolioStocks: [
      { ticker: 'SBER', name: 'Сбербанк', price: 250, qty: 3 },
      { ticker: 'GAZP', price: 100, qty: 2 },
      { ticker: 'BAD1', price: 100, qty: 1 },
      { ticker: '', price: 100, qty: 1 },
    ],
  });
  assert.equal(s.portfolioStocks.length, 2);
  assert.equal(s.portfolio, 250 * 3 + 100 * 2);
  assert.equal(s.investedTotal, s.portfolio);
});

test('normalizeEconomy: отрицательный баланс не уходит в минус', () => {
  assert.equal(normalizeEconomy({ balance: -500 }).balance, 0);
});

test('normalizeEconomy: число строк портфеля ограничено предохранителем', () => {
  const s = normalizeEconomy({ portfolioStocks: rows(MAX_HOLDING_ROWS + 5) });
  assert.equal(s.portfolioStocks.length, MAX_HOLDING_ROWS);
});

test('deriveOutfits: наряд выдаётся по правилу, а неизвестный id отбрасывается', () => {
  assert.deepEqual(deriveOutfits({ deals: 1 }).sort(), ['default', 'trader']);
  assert.ok(deriveOutfits({ portfolio: 600 }).includes('winter'));
  assert.ok(deriveOutfits({ chaptersDone: [1, 2, 3] }).includes('smart'));
  // «Чемпион» больше не выдаётся по клиентскому tournamentBestPlace.
  assert.ok(!deriveOutfits({ tournamentBestPlace: 1 }).includes('champion'));
  const hacked = deriveOutfits({ unlockedOutfits: ['hacker', 'winter'] });
  assert.ok(!hacked.includes('hacker'));
  assert.ok(hacked.includes('winter'));
});

test('splitPatch: экономические поля запрещены, косметика проходит', () => {
  const { allowed, forbidden } = splitPatch({ balance: 999999, goal: '  Дом  ', foo: 1 });
  assert.deepEqual(forbidden, ['balance']);
  assert.equal(allowed.goal, 'Дом');
  assert.ok(!('balance' in allowed));
  assert.ok(!('foo' in allowed));
});

test('splitPatch: имя, био и сжатый аватар проходят, опасный data URL — нет', () => {
  const png = `data:image/png;base64,${'A'.repeat(200)}`;
  const { allowed } = splitPatch({
    name: `  ${'И'.repeat(50)}  `,
    bio: `  ${'б'.repeat(300)}  `,
    avatar: png,
  });
  assert.equal(allowed.name.length, 40, 'имя обрезается до 40 символов');
  assert.equal(allowed.bio.length, 240, 'био обрезается до 240 символов');
  assert.equal(allowed.avatar, png, 'валидная картинка сохраняется как есть');

  // Пустое имя не должно «стереть» профиль: подставляем безопасный дефолт.
  assert.equal(splitPatch({ name: '   ' }).allowed.name, 'Инвестор');
  // SVG и внешние URL не принимаем: только jpeg/png/webp в data URL.
  assert.equal(splitPatch({ avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }).allowed.avatar, null);
  assert.equal(splitPatch({ avatar: 'https://example.com/me.png' }).allowed.avatar, null);
  // Слишком большая картинка не должна раздувать user_state.
  const huge = `data:image/jpeg;base64,${'A'.repeat(120_001)}`;
  assert.equal(splitPatch({ avatar: huge }).allowed.avatar, null);
});

test('splitPatch: все серверные ключи попадают в forbidden', () => {
  const { forbidden } = splitPatch({
    balance: 1, portfolio: 1, portfolioStocks: [], deals: 1, profitability: 1,
    realizedPnl: 1, investedTotal: 1, depositedTotal: 1, unlockedOutfits: [], sandboxAccountId: 'x',
    examPassed: true, accountMode: 'real', cardMask: '•••• 4242', tournamentBestPlace: 1,
  });
  assert.equal(forbidden.length, 14);
});

test('splitPatch: аналитика обрезается до лимита, мусор отбрасывается', () => {
  const list = Array.from({ length: MAX_ANALYTICS + 10 }, (_, i) => ({ time: 't', event: `e${i}` }));
  const { allowed } = splitPatch({ analytics: [...list, null, { time: 't' }] });
  assert.equal(allowed.analytics.length, MAX_ANALYTICS);
  assert.equal(allowed.analytics.at(-1).event, `e${MAX_ANALYTICS + 9}`);
});

test('splitPatch: главы дедуплицируются, отрицательные значения выкидываются', () => {
  const { allowed } = splitPatch({ chaptersDone: [1, 1, 2, 2] });
  assert.deepEqual(allowed.chaptersDone, [1, 2]);
  assert.deepEqual(splitPatch({ chaptersDone: [-5] }).allowed.chaptersDone, []);
});

test('holdingQty: учитывает qty и старые записи без него', () => {
  const stocks = [
    { ticker: 'GAZP', qty: 2 },
    { ticker: 'gazp', qty: 1 },
    { ticker: 'GAZP' },
    { ticker: 'SBER', qty: 5 },
  ];
  assert.equal(holdingQty(stocks, 'GAZP'), 4);
  assert.equal(holdingQty(stocks, 'SBER'), 5);
  assert.equal(holdingQty(stocks, 'LKOH'), 0);
  assert.equal(holdingQty(null, 'GAZP'), 0);
});

test('pickEconomy: отдаёт только экономический срез', () => {
  const s = normalizeEconomy({ balance: 1234.6, portfolioStocks: [{ ticker: 'GAZP', price: 100, qty: 2 }], deals: 3, depositedTotal: 3000 });
  const eco = pickEconomy(s);
  assert.deepEqual(Object.keys(eco).sort(), [
    'balance', 'deals', 'depositedTotal', 'investedTotal', 'portfolio',
    'portfolioStocks', 'profitability', 'realizedPnl', 'unlockedOutfits',
  ]);
  assert.equal(eco.balance, 1234.6);
  assert.equal(eco.portfolio, 200);
  assert.equal(eco.depositedTotal, 3000);
  assert.equal(eco.portfolioStocks[0].qty, 2);
});

test('normalizeEconomy: доходность считается от пополнений, старые профили — от себестоимости', () => {
  // После полной продажи позиций investedTotal = 0, но прибыль была: база — пополнения.
  const sold = normalizeEconomy({ balance: 1200, realizedPnl: 200, investedTotal: 0, depositedTotal: 1000 });
  assert.equal(sold.investedTotal, 0);
  assert.equal(sold.profitability, 20);
  // Профиль без depositedTotal (до миграции) продолжает считаться от себестоимости.
  assert.equal(normalizeEconomy({ realizedPnl: 50, investedTotal: 500 }).profitability, 10);
  // Кривое/отрицательное значение базы не ломает метрику.
  assert.equal(normalizeEconomy({ realizedPnl: 100, investedTotal: 500, depositedTotal: -5 }).profitability, 20);
});

test('экзамен по акции: examPassed нельзя прислать клиентом', () => {
  // Флаг ставит только POST /api/exam/submit после проверки ответов.
  assert.deepEqual(splitPatch({ examPassed: true }).allowed, {});
  assert.deepEqual(splitPatch({ examPassed: true }).forbidden, ['examPassed']);
  // Экономику через examPassed не подделать — поле не входит в клиентские ключи.
  assert.deepEqual(splitPatch({ examPassed: true, balance: 999999 }).forbidden, ['examPassed', 'balance']);
});

test('normalizeEconomy: прогресс (экзамен, квест) переживает нормализацию', () => {
  const s = normalizeEconomy({ balance: 2000, examPassed: true, questClaimed: '2026-01-01T00:00:00.000Z' });
  assert.equal(s.examPassed, true);
  assert.equal(s.questClaimed, '2026-01-01T00:00:00.000Z');
  // questClaimed клиенту присылать нельзя — иначе награду можно «разблокировать».
  assert.deepEqual(splitPatch({ questClaimed: null }).allowed, {});
});

test('QUEST_REWARD — константа сервера (клиент не выбирает сумму)', () => {
  assert.equal(QUEST_REWARD, 1000);
});

