import { useState } from 'react';
import { Target, Check } from 'lucide-react';
import SettingsModal from './SettingsModal';

// Кастомная модалка изменения цели (название + сумма).
// Сохранение — через onSave(goal, goalSum). Живёт на z-[100] (SettingsModal),
// поэтому не перекрывается нижней навигацией.
const SUGGESTED = [5000, 10000, 30000, 50000];

export default function GoalModal({ open, goal, goalSum, onSave, onClose }) {
  const [name, setName] = useState(goal || '');
  const [sum, setSum] = useState(String(goalSum || ''));
  const [error, setError] = useState('');

  if (!open) return null;

  const submit = () => {
    const cleanName = name.trim();
    const value = Math.round(Number(sum) || 0);
    if (!cleanName) { setError('Введи название цели'); return; }
    if (value <= 0) { setError('Сумма должна быть больше 0'); return; }
    onSave?.(cleanName, value);
    onClose?.();
  };

  return (
    <SettingsModal title="Изменить цель" onClose={onClose}>
      <div className="flex items-center gap-2 mb-5 p-3 rounded-xl bg-yellow-50 dark:bg-[#2a2416] border border-yellow-500/20">
        <Target size={20} className="text-yellow-500 shrink-0" />
        <p className="text-xs text-gray-600 dark:text-gray-400">
          Цель помогает видеть прогресс. Чем конкретнее — тем проще копить.
        </p>
      </div>

      <label className="block text-xs font-bold uppercase text-gray-400 mb-1.5">Название цели</label>
      <input
        type="text"
        value={name}
        onChange={(e) => { setName(e.target.value); setError(''); }}
        placeholder="Например, наушники или велосипед"
        className="w-full p-3 rounded-xl bg-gray-100 dark:bg-gray-800 border-none outline-none text-gray-900 dark:text-white mb-4 focus:ring-2 focus:ring-yellow-400/40"
      />

      <label className="block text-xs font-bold uppercase text-gray-400 mb-1.5">Сумма цели, ₽</label>
      <input
        type="number"
        inputMode="numeric"
        value={sum}
        onChange={(e) => { setSum(e.target.value); setError(''); }}
        placeholder="Например, 30000"
        className="w-full p-3 rounded-xl bg-gray-100 dark:bg-gray-800 border-none outline-none text-gray-900 dark:text-white mb-3 [appearance:textfield] [-moz-appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:ring-2 focus:ring-yellow-400/40"
      />

      <div className="flex flex-wrap gap-2 mb-4">
        {SUGGESTED.map((v) => (
          <button
            key={v}
            onClick={() => { setSum(String(v)); setError(''); }}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${Number(sum) === v ? 'bg-yellow-400 text-black' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-yellow-100 dark:hover:bg-[#2a2416]'}`}
          >
            {v.toLocaleString('ru-RU')} ₽
          </button>
        ))}
      </div>

      {error && <p className="text-xs text-red-500 mb-3">{error}</p>}

      <button
        onClick={submit}
        className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors flex items-center justify-center gap-2"
      >
        <Check size={18} /> Сохранить цель
      </button>
    </SettingsModal>
  );
}
