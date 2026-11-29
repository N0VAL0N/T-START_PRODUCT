import { useState } from 'react';
import { FlaskConical, Rocket, Check, Loader2, AlertTriangle, KeyRound } from 'lucide-react';
import SettingsModal from './SettingsModal';
import { requestAccountMode } from '../api/auth';

// Кружок выбора режима — вынесен из компонента, чтобы не создавать компонент в рендере.
function Card({ active }) {
  return (
    <span className={`shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center ${active ? 'border-yellow-500 bg-yellow-500 text-black' : 'border-gray-300 dark:border-gray-600'}`}>
      {active && <Check size={12} />}
    </span>
  );
}

// Модалка выбора режима счёта: SANDBOX (демо) или REAL (реальный портфель).
// REAL включается ТОЛЬКО по ключу доступа, заданному в ENV на сервере.
// onChange(mode, cardMask) вызывается после успешной смены режима.
export default function AccountModeModal({ open, currentMode, onChange, onClose }) {
  const [key, setKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const isReal = currentMode === 'real';

  const selectSandbox = async () => {
    setError('');
    setLoading(true);
    try {
      await requestAccountMode('sandbox');
      onChange?.('sandbox', null);
      onClose?.();
    } catch (e) {
      setError(e.message || 'Не удалось сменить режим.');
    } finally {
      setLoading(false);
    }
  };

  const selectReal = async () => {
    setError('');
    if (!key.trim()) { setError('Введи ключ доступа.'); return; }
    setLoading(true);
    try {
      const res = await requestAccountMode('real', key.trim());
      if (!res?.ok) { setError(res?.message || 'Неверный ключ доступа.'); return; }
      const mask = 'РЕАЛЬНЫЙ СЧЁТ';
      onChange?.('real', mask);
      onClose?.();
    } catch (e) {
      setError(e.message || 'Не удалось войти в реальный режим.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SettingsModal title="Режим счёта" onClose={onClose}>
      <p className="text-sm text-gray-500 mb-4">
        Демо-режим использует виртуальные средства. Реальный — открывает настоящий портфель Т-Инвестиций.
      </p>

      {/* Демо */}
      <button
        onClick={selectSandbox}
        disabled={loading}
        className={`w-full text-left p-4 rounded-2xl border mb-3 flex items-center gap-3 transition-all ${!isReal ? 'border-yellow-400 bg-yellow-50 dark:bg-[#2a2416]' : 'border-gray-200 dark:border-gray-800 hover:border-yellow-400/60'}`}
      >
        <Card active={!isReal} />
        <FlaskConical size={22} className="text-yellow-500 shrink-0" />
        <div className="min-w-0">
          <p className="font-bold text-sm text-gray-900 dark:text-white">Демо (Sandbox)</p>
          <p className="text-xs text-gray-500">Виртуальные рубли, безопасная тренировка.</p>
        </div>
      </button>

      {/* Реальный */}
      <div className={`rounded-2xl border p-4 transition-all ${isReal ? 'border-green-400 bg-green-50 dark:bg-green-900/10' : 'border-gray-200 dark:border-gray-800'}`}>
        <div className="flex items-center gap-3 mb-2">
          <Card active={isReal} />
          <Rocket size={22} className="text-green-500 shrink-0" />
          <div className="min-w-0">
            <p className="font-bold text-sm text-gray-900 dark:text-white">Реальный счёт</p>
            <p className="text-xs text-gray-500">Настоящий портфель Т-Инвестиций.</p>
          </div>
        </div>

        {!isReal && (
          <div className="mt-2">
            <div className="flex items-center gap-1.5 text-[11px] text-gray-500 mb-2">
              <KeyRound size={12} /> Введи ключ доступа
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={key}
                onChange={(e) => { setKey(e.target.value); setError(''); }}
                placeholder="Ключ доступа"
                className="flex-1 p-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 border-none outline-none text-sm text-gray-900 dark:text-white"
              />
              <button
                onClick={selectReal}
                disabled={loading}
                className="px-4 py-2.5 rounded-xl bg-green-500 text-white font-bold text-sm hover:bg-green-600 transition-colors disabled:opacity-50 flex items-center gap-1"
              >
                {loading ? <Loader2 size={16} className="animate-spin" /> : 'Войти'}
              </button>
            </div>
          </div>
        )}
        {isReal && (
          <p className="mt-2 text-xs text-green-600 dark:text-green-400 flex items-center gap-1">
            <Check size={14} /> Реальный режим активен
          </p>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 text-red-500 text-sm mt-3">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </SettingsModal>
  );
}
