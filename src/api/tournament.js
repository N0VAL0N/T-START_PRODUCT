// Клиент серверного дружеского вызова. Сервер сам считает доходность
// портфелей по котировкам; клиент присылает только логин друга.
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
    const err = new Error(data?.message || data?.error || `TOURNAMENT_ERROR_${res.status}`);
    err.code = data?.error;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const getTournament = () => call('/tournament');
export const getTournamentUsers = (query = '') => call(`/tournament/users?q=${encodeURIComponent(query)}`);
export const addTournamentFriend = (username) => call('/tournament/friends', {
  method: 'POST',
  body: { username },
});
export const removeTournamentFriend = (username) => call(`/tournament/friends?username=${encodeURIComponent(username)}`, {
  method: 'DELETE',
});
