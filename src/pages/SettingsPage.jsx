import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, LogOut, Activity, CreditCard, Lock } from 'lucide-react';
import SettingsModal from '../components/SettingsModal';
import { useUserStore } from '../store/userStore';
import { logout as apiLogout } from '../api/auth';

export default function SettingsPage({ userData }) {
  const navigate = useNavigate();
  const [modalType, setModalType] = useState(null);

  const resetStoreAccount = useUserStore((s) => s.resetAccount);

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
          <div className="p-4 rounded-2xl flex justify-between items-center bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 opacity-80">
            <div className="flex items-center gap-3 text-gray-900 dark:text-white">
              <CreditCard size={20} className="text-gray-400" />
              <div>
                <p className="font-medium text-sm">Реальный счёт</p>
                <p className="text-xs text-gray-500">Пока недоступен: боевой контур MCP не подключён.</p>
              </div>
            </div>
            <Lock size={18} className="text-gray-400" />
          </div>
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

    </div>
  );
}
