import { useNavigate } from 'react-router-dom';
import { Briefcase, Landmark } from 'lucide-react';

const MODES = [
  { id: 'virtual', label: 'Виртуальный', to: '/portfolio', icon: Briefcase },
  { id: 'real', label: 'Реальный', to: '/real-account', icon: Landmark },
];

// Переключатель варианта экрана «Портфель». Отдельного пункта в навигации нет:
// реальный контур открывается только отсюда или из настроек после ввода кода.
export default function PortfolioModeSwitch({ active = 'virtual', className = '' }) {
  const navigate = useNavigate();

  return (
    <div
      role="tablist"
      aria-label="Режим портфеля"
      className={`inline-flex items-center gap-1 rounded-2xl border border-gray-100 bg-gray-100 p-1 dark:border-gray-800 dark:bg-[#1e1e1e] ${className}`}
    >
      {MODES.map(({ id, label, to, icon: Icon }) => {
        const isActive = active === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={isActive}
            title={id === 'real' ? 'Реальный счёт: только просмотр' : 'Виртуальный портфель'}
            onClick={() => { if (!isActive) navigate(to); }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors ${
              isActive
                ? 'bg-white text-gray-900 shadow-sm dark:bg-[#2a2a2a] dark:text-white'
                : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            <Icon
              size={14}
              className={isActive ? (id === 'real' ? 'text-emerald-500' : 'text-yellow-500') : ''}
            />
            {label}
          </button>
        );
      })}
    </div>
  );
}
