// Статус MOEX с сервера. Источник — T-Invest GetTradingSchedules; если он
// недоступен, сервер честно помечает status.source = 'fallback'.
export async function fetchMarketStatus() {
  const res = await fetch('/api/market/status', { cache: 'no-store' });
  if (!res.ok) throw new Error(`MARKET_STATUS_ERROR_${res.status}`);
  return res.json();
}
