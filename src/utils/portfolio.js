// ===== Портфель: агрегация позиций =====
// Сервер хранит одну строку на тикер: { ticker, name, price (средняя цена покупки), qty }.
// Старые данные (одна строка = одна акция) тоже поддерживаем: нет qty → считаем 1 шт.
// Эти функции — единственное место, где считается «сколько у меня бумаг»,
// чтобы Dashboard/Portfolio/AssetDetail не расходились в цифрах.

/** Сколько штук бумаги ticker в портфеле (с учётом qty; без qty = 1 шт). */
export function holdingQty(stocks, ticker) {
  const t = String(ticker || '').toUpperCase();
  return (Array.isArray(stocks) ? stocks : []).reduce((sum, s) => {
    if (String(s?.ticker || '').toUpperCase() !== t) return sum;
    const q = Math.floor(Number(s?.qty));
    return sum + (Number.isFinite(q) && q > 0 ? q : 1);
  }, 0);
}

/**
 * Сгруппировать позиции по тикеру.
 * @returns {Array<{ticker, name, qty, avgPrice, invested, riskLevel}>}
 */
export function aggregateHoldings(stocks) {
  const map = new Map();
  for (const s of Array.isArray(stocks) ? stocks : []) {
    const ticker = String(s?.ticker || '').toUpperCase();
    if (!ticker) continue;
    const qtyRaw = Math.floor(Number(s?.qty));
    const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
    // price в строке — цена покупки за одну штуку.
    const price = Number(s?.price) || 0;
    const cur = map.get(ticker);
    if (!cur) {
      map.set(ticker, {
        ticker,
        name: s?.name || ticker,
        qty,
        avgPrice: price,
        invested: price * qty,
        riskLevel: s?.riskLevel || null,
      });
      continue;
    }
    cur.qty += qty;
    cur.invested += price * qty;
    cur.avgPrice = cur.qty > 0 ? Math.round((cur.invested / cur.qty) * 100) / 100 : 0;
    if (!cur.riskLevel && s?.riskLevel) cur.riskLevel = s.riskLevel;
  }
  return [...map.values()];
}

/** Вложено в портфель по ценам покупки (себестоимость). */
export function portfolioInvested(stocks) {
  return aggregateHoldings(stocks).reduce((sum, r) => sum + r.invested, 0);
}
