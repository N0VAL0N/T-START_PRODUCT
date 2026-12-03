// src/api/invest/brand.js

/**
 * @param {string} ticker
 * @param {'sandbox'|'real'} [market]
 */
export async function fetchBrand(ticker, market = 'sandbox') {
  const params = new URLSearchParams({ market: market === 'real' ? 'real' : 'sandbox' });
  const res = await fetch(`/api/invest/brand/${encodeURIComponent(ticker)}?${params.toString()}`);
  if (!res.ok) return null;
  return res.json();
}