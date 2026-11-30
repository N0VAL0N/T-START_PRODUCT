// ===== Календарь Европа/Москва =====
// Серия дней и дневной лимит пополнений должны меняться в 00:00 МСК,
// а не в 03:00 по UTC. Одна функция для клиента и сервера.

const MSK = 'Europe/Moscow';

/** YYYY-MM-DD по календарю Москвы. */
export function moscowDayKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MSK,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
