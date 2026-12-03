// src/api/invest/quotes.js

export async function fetchQuotes(tickers) {
  if (!tickers || tickers.length === 0) return [];
  const params = new URLSearchParams({ tickers: tickers.join(',') });
  const res = await fetch(`/api/invest/quotes?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to fetch quotes');
  const data = await res.json();
  return data.quotes || [];
}