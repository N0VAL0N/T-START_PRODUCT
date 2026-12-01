// Клиент реального счёта (только чтение). Токен брокера никогда не приходит
// в браузер: сервер сам ходит в T-Invest с серверным MCP_TOKEN.
const API = '/api';

async function call(path) {
  const res = await fetch(`${API}${path}`, {
    method: 'GET',
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `REAL_ACCOUNT_ERROR_${res.status}`);
    err.code = data?.error;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const getRealStatus = () => call('/real/status');
export const getRealAccounts = () => call('/real/accounts');
export const getRealPortfolio = (accountId) =>
  call(`/real/portfolio?accountId=${encodeURIComponent(accountId)}`);
export const getRealOperations = (accountId, { from, to } = {}) => {
  const qs = new URLSearchParams({ accountId });
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  return call(`/real/operations?${qs.toString()}`);
};
