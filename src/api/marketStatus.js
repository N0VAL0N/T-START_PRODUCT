// Статус MOEX с сервера. Источник — T-Invest GetTradingSchedules; если он
// недоступен, сервер честно помечает status.source = 'fallback'.
/** @param {'sandbox'|'real'} [market] */
export async function fetchMarketStatus(market = 'sandbox') {
  const params = new URLSearchParams({ market: market === 'real' ? 'real' : 'sandbox' });
  const res = await fetch(`/api/market/status?${params.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`MARKET_STATUS_ERROR_${res.status}`);
  return res.json();
}
