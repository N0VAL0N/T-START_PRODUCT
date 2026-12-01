import { AlertTriangle, LockKeyhole, ServerOff } from 'lucide-react';
import { Link } from 'react-router-dom';

const ICONS = {
  setup: ServerOff,
  access: LockKeyhole,
  error: AlertTriangle,
  empty: ServerOff,
};

// Единое состояние для «не настроено / нет доступа / ошибка / нет счетов».
// Никаких выдуманных цифр: если данных нет — честно показываем почему.
export default function RealAccountNotice({ variant = 'error', title, description, action }) {
  const Icon = ICONS[variant] || AlertTriangle;
  return (
    <div className="rounded-3xl border border-gray-100 bg-white p-8 text-center dark:border-gray-800 dark:bg-[#1e1e1e]">
      <Icon size={42} className="mx-auto mb-4 text-yellow-500" />
      <h2 className="text-lg font-bold text-gray-900 dark:text-white">{title}</h2>
      {description ? <p className="mx-auto mt-2 max-w-xl text-sm text-gray-500">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
      {variant === 'access' ? (
        <Link
          to="/settings"
          className="mt-5 inline-flex rounded-xl bg-yellow-400 px-5 py-2.5 text-sm font-bold text-black transition-colors hover:bg-yellow-500"
        >
          Перейти в настройки
        </Link>
      ) : null}
    </div>
  );
}
