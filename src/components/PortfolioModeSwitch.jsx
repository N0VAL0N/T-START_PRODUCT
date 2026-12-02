import { useNavigate } from 'react-router-dom';
import { Briefcase, Landmark } from 'lucide-react';
import { useUserStore } from '../store/userStore';

const MODES = [
  { id: 'sandbox', label: 'Песочница', icon: Briefcase },
  { id: 'real', label: 'Реальный', icon: Landmark },
];

/**
 * Переключатель режима данных. По умолчанию читает и меняет глобальный
 * accountMode; страница настроек может передать свой onChange, чтобы сначала
 * проверить MCP-код и только потом переключить режим.
 */
export default function PortfolioModeSwitch({
  value,
  onChange,
  className = '',
  disabled = false,
  navigateOnChange = true,
}) {
  const navigate = useNavigate();
  const storedMode = useUserStore((s) => s.accountMode);
  const setStoredMode = useUserStore((s) => s.setAccountMode);
  const mode = value ?? storedMode;

  const select = (next) => {
    if (disabled || next === mode) return;
    if (onChange) {
      onChange(next);
      return;
    }
    setStoredMode(next);
    if (navigateOnChange) navigate('/portfolio');
  };

  return (
    <div
      role="tablist"
      aria-label="Режим данных"
      className={`inline-flex items-center gap-1 rounded-2xl border border-gray-100 bg-gray-100 p-1 dark:border-gray-800 dark:bg-[#1e1e1e] ${className}`}
    >
      {MODES.map(({ id, label, icon: Icon }) => {
        const isActive = mode === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={disabled}
            title={id === 'real' ? 'Реальный счёт: только просмотр' : 'Игровой портфель в песочнице'}
            onClick={() => select(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors disabled:opacity-50 ${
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
