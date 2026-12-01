// Деньги реального счёта: не притворяемся, что любая валюта — рубль.
export function fmtMoney(value, currency = 'rub') {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const code = String(currency || 'rub').toUpperCase();
  const amount = Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  return code === 'RUB' ? `${amount} ₽` : `${amount} ${code}`;
}

// expectedYield у T-Invest — Quotation в процентах, а не деньги.
export function fmtPercent(value, { signed = false } = {}) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const num = Number(value);
  const sign = signed ? (num >= 0 ? '+' : '−') : '';
  const amount = Math.abs(num).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  return `${sign}${amount}%`;
}
