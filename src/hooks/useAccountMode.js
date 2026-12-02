import { useUserStore } from '../store/userStore';

/**
 * Глобальный режим экранов: игровая песочница или read-only реальный счёт.
 * Возвращает ещё и setter, чтобы страница могла предложить переключение.
 */
export function useAccountMode() {
  const mode = useUserStore((s) => s.accountMode);
  const setMode = useUserStore((s) => s.setAccountMode);
  return {
    mode,
    isReal: mode === 'real',
    setMode,
  };
}
