// src/api/invest/quotes.js

/**
 * @param {string[]} tickers
 * @param {'sandbox'|'real'} [market] — режим счёта: песочница или боевой рынок
 */
export async function fetchQuotes(tickers, market = 'sandbox') {
  if (!tickers || tickers.length === 0) return [];
  const params = new URLSearchParams({
    tickers: tickers.join(','),
    market: market === 'real' ? 'real' : 'sandbox',
  });
  const res = await fetch(`/api/invest/quotes?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to fetch quotes');
  const data = await res.json();
  return data.quotes || [];
}