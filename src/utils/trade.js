// ===== Цена исполнения сделки =====
// Комиссия брокера не показывается пользователю отдельной строкой: она уже
// включена в цену продажи. Ставка продублирована на сервере (server/state.mjs)
// и проверяется тестом на совпадение, чтобы UI и исполнение не разошлись.
export const SELL_SPREAD_RATE = 0.003;

/** Цена продажи с уже включёнными расходами (0,3%, как тариф «Инвестор»). */
export function sellExecutionPrice(marketPrice) {
  const p = Math.round(Number(marketPrice));
  if (!Number.isFinite(p) || p <= 0) return 0;
  return Math.max(1, Math.floor(p * (1 - SELL_SPREAD_RATE)));
}
