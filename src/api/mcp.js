// Клиент доступа к реальному контуру MCP. Сам код живёт только в ENV на
// сервере; браузер получает лишь короткоживущую httpOnly-cookie.
const API = '/api';

async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `MCP_ERROR_${res.status}`);
    err.code = data?.error;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const getMcpStatus = () => call('/mcp/status');
export const unlockMcp = (code) => call('/mcp/access', { method: 'POST', body: { code } });
export const lockMcp = () => call('/mcp/lock', { method: 'POST' });
