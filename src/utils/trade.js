// ===== Цена исполнения сделки =====
// Комиссия брокера не показывается пользователю отдельной строкой: она уже
// включена в цену продажи. Ставка продублирована на сервере (server/state.mjs)
// и проверяется тестом на совпадение, чтобы UI и исполнение не разошлись.
export const SELL_SPREAD_RATE = 0.003;

const roundMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
};

/** Цена продажи с уже включёнными расходами (0,3%, как тариф «Инвестор»). */
export function sellExecutionPrice(marketPrice) {
  const p = roundMoney(marketPrice);
  if (!Number.isFinite(p) || p <= 0) return 0;
  // Зеркало server/state.mjs: никакого пола в 1 ₽ на дешёвых бумагах.
  return roundMoney(p * (1 - SELL_SPREAD_RATE));
}
