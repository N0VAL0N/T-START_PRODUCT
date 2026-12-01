import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronLeft, ChevronRight, LogOut, Activity, CreditCard, KeyRound,
  Loader2, ShieldCheck, Lock,
} from 'lucide-react';
import SettingsModal from '../components/SettingsModal';
import { useUserStore } from '../store/userStore';
import { logout as apiLogout } from '../api/auth';
import { getMcpStatus, unlockMcp, lockMcp } from '../api/mcp';

export default function SettingsPage({ userData }) {
  const navigate = useNavigate();
  const [modalType, setModalType] = useState(null);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [mcpStatus, setMcpStatus] = useState(null);
  const [mcpCode, setMcpCode] = useState('');
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpError, setMcpError] = useState('');
  const [mcpMessage, setMcpMessage] = useState('');

  const resetStoreAccount = useUserStore((s) => s.resetAccount);

  const openMcp = async () => {
    setMcpOpen(true);
    setMcpError('');
    setMcpMessage('');
    setMcpCode('');
    try {
      setMcpStatus(await getMcpStatus());
    } catch (e) {
      setMcpError(e?.message || 'Не удалось проверить доступ к MCP.');
    }
  };

  const submitMcpCode = async (e) => {
    e.preventDefault();
    const code = mcpCode.trim();
    if (!code || mcpBusy) return;
    setMcpBusy(true);
    setMcpError('');
    setMcpMessage('');
    try {
      const r = await unlockMcp(code);
      setMcpCode('');
      setMcpStatus((prev) => ({ ...(prev || {}), enabled: true, unlocked: true, transportReady: r.transportReady }));
      setMcpMessage(r.message || 'Код принят.');
    } catch (err) {
      setMcpError(err?.message || 'Неверный код доступа.');
    } finally {
      setMcpBusy(false);
    }
  };

  const lockMcpAccess = async () => {
    setMcpBusy(true);
    setMcpError('');
    try {
      await lockMcp();
      setMcpStatus((prev) => ({ ...(prev || {}), unlocked: false, expiresAt: null }));
      setMcpMessage('Доступ к MCP закрыт.');
    } catch (err) {
      setMcpError(err?.message || 'Не удалось закрыть доступ.');
    } finally {
      setMcpBusy(false);
    }
  };

  // Выход: закрываем серверную сессию (cookie), чистим локальный кэш и
  // возвращаемся к экрану входа. Перезагрузка нужна, чтобы App перечитал /api/me.
  const handleLogout = async () => {
    try { await apiLogout(); } catch { /* даже если сеть отвалилась — выходим локально */ }
    resetStoreAccount();
    window.location.assign('/');
  };

  return (
    <div className="page-container page-container--narrow">
      <header className="flex items-center gap-4 mb-8">
        <button onClick={() => navigate(-1)} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-800 rounded-full transition-colors text-gray-900 dark:text-white">
          <ChevronLeft size={24} />
        </button>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Настройки</h1>
      </header>

      <div className="space-y-6">
        <div>
          <p className="text-xs font-bold text-gray-500 mb-2 px-2">АККАУНТ</p>
          <button
            type="button"
            onClick={openMcp}
            className="w-full text-left p-4 rounded-2xl flex justify-between items-center bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 hover:border-yellow-400 transition-colors"
          >
            <div className="flex items-center gap-3 text-gray-900 dark:text-white">
              <CreditCard size={20} className="text-gray-400" />
              <div>
                <p className="font-medium text-sm">Реальный счёт (MCP)</p>
                <p className="text-xs text-gray-500">
                  Доступ по коду из серверного окружения. Только просмотр: реальные заявки не подключены.
                </p>
              </div>
            </div>
            <KeyRound size={18} className="text-gray-400 shrink-0" />
          </button>
        </div>

        <div>
          <p className="text-xs font-bold text-gray-500 mb-2 px-2">АНАЛИТИКА</p>
          <div onClick={() => setModalType('analytics')} className="p-4 rounded-2xl flex justify-between items-center bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-yellow-400 transition-colors">
            <div className="flex items-center gap-3 text-gray-900 dark:text-white">
              <Activity size={20} />
              <div>
                <p className="font-medium text-sm">Лог действий</p>
                <p className="text-xs text-gray-500">Проверить, куда кликают пользователи</p>
              </div>
            </div>
            <ChevronRight size={20} className="text-gray-400" />
          </div>
        </div>

        <button onClick={handleLogout} className="w-full p-4 rounded-2xl bg-red-500/10 text-red-500 font-bold flex items-center gap-3 hover:bg-red-500/20 transition-colors">
          <LogOut size={20} /> Выйти из аккаунта
        </button>
      </div>

      {modalType === 'analytics' && (
        <SettingsModal title="Аналитика действий" onClose={() => setModalType(null)}>
          <div className="max-h-60 overflow-y-auto bg-gray-100 dark:bg-gray-800 p-3 rounded-xl text-xs space-y-2">
            {(userData.analytics || []).length === 0 ? <p className="text-gray-500">Пока пусто.</p> : null}
            {(userData.analytics || []).map((log, i) => (
              <div key={i} className="flex justify-between border-b border-gray-200 dark:border-gray-700 pb-1">
                <span className="font-medium text-gray-900 dark:text-gray-300">{log.event}</span>
                <span className="text-gray-500">{log.time}</span>
              </div>
            ))}
          </div>
        </SettingsModal>
      )}

      {mcpOpen && (
        <SettingsModal title="Доступ к реальному счёту" onClose={() => setMcpOpen(false)}>
          <div className="space-y-4 text-sm">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Введи код, который задан в переменной <code className="font-mono">MCP_ACCESS_CODE</code> на сервере
              (Vercel). Это не T-Bank ID: код проверяется на бэкенде и в браузер не сохраняется.
            </p>

            {mcpStatus?.enabled === false && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs">
                <Lock size={15} className="inline mr-1" />
                Доступ выключен: на сервере не заданы <code className="font-mono">MCP_ACCESS_CODE</code> и/или <code className="font-mono">JWT_SECRET</code>.
              </div>
            )}

            {mcpStatus?.unlocked ? (
              <div className="p-3 rounded-xl bg-green-50 dark:bg-green-500/10 text-green-700 dark:text-green-300 text-xs">
                <ShieldCheck size={16} className="inline mr-1" />
                Доступ подтверждён на 15 минут.
                {mcpStatus.transportReady
                  ? ' Реальный счёт открывается в режиме «Реальный» на экране портфеля — только просмотр. Торговые вызовы через MCP не реализованы.'
                  : ' Транспорт MCP ещё не подключён на сервере.'}
              </div>
            ) : (
              <form onSubmit={submitMcpCode} className="space-y-3">
                <label className="block">
                  <span className="text-[11px] font-bold text-gray-500 uppercase">Код доступа</span>
                  <input
                    type="password"
                    value={mcpCode}
                    onChange={(e) => setMcpCode(e.target.value)}
                    autoComplete="one-time-code"
                    maxLength={128}
                    disabled={mcpStatus?.enabled === false || mcpBusy}
                    className="mt-1 w-full px-3 py-3 rounded-xl bg-gray-50 dark:bg-[#121212] border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white outline-none focus:border-yellow-400 disabled:opacity-50"
                    placeholder="••••••••"
                  />
                </label>
                <button
                  type="submit"
                  disabled={!mcpCode.trim() || mcpBusy || mcpStatus?.enabled === false}
                  className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {mcpBusy ? <Loader2 size={17} className="animate-spin" /> : <KeyRound size={17} />}
                  Подтвердить код
                </button>
              </form>
            )}

            {mcpStatus?.unlocked && (
              <>
                <button
                  type="button"
                  onClick={() => { setMcpOpen(false); navigate('/real-account'); }}
                  className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors flex items-center justify-center gap-1.5"
                >
                  Открыть реальный счёт <ChevronRight size={17} />
                </button>
                <button
                  type="button"
                  onClick={lockMcpAccess}
                  disabled={mcpBusy}
                  className="w-full py-2.5 rounded-xl bg-gray-100 dark:bg-white/10 text-gray-800 dark:text-gray-200 font-bold text-xs hover:opacity-90 disabled:opacity-50"
                >
                  Закрыть доступ
                </button>
              </>
            )}

            {mcpMessage && <p className="text-xs text-green-600 dark:text-green-400">{mcpMessage}</p>}
            {mcpError && <p className="text-xs text-red-500">{mcpError}</p>}
            <p className="text-[11px] text-gray-400">
              Реальные заявки не отправляются: контур работает только на чтение.
            </p>
          </div>
        </SettingsModal>
      )}

    </div>
  );
}
