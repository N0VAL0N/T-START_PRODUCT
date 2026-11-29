import { useState } from 'react';
import { GraduationCap, X, Check, RotateCcw, ArrowRight, Loader2 } from 'lucide-react';
import { STOCK_EXAM, EXAM_PASS_SCORE } from '../data/exam';

// Экзамен по акции (мини-тест в карточке бумаги).
// Успешная сдача открывает все блоки карточки и кнопки торговли без путешествия.
export default function StockExam({ open, onClose, onPass }) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState([]);
  const [finished, setFinished] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const total = STOCK_EXAM.length;
  const question = STOCK_EXAM[Math.min(step, total - 1)];
  const selected = answers[step];
  const score = answers.reduce((n, a, i) => n + (a === STOCK_EXAM[i]?.correct ? 1 : 0), 0);
  const passed = score >= EXAM_PASS_SCORE;

  const restart = () => {
    setStep(0);
    setAnswers([]);
    setFinished(false);
    setSaving(false);
  };

  const choose = (idx) => {
    if (finished) return;
    const next = [...answers];
    next[step] = idx;
    setAnswers(next);
  };

  const next = () => {
    if (selected == null) return;
    if (step + 1 < total) setStep(step + 1);
    else setFinished(true);
  };

  const finish = () => {
    setSaving(true);
    try {
      onPass?.();
    } finally {
      close();
    }
  };

  // Закрытие сбрасывает попытку: при следующем открытии экзамен начнётся с первого вопроса.
  const close = () => {
    setStep(0);
    setAnswers([]);
    setFinished(false);
    setSaving(false);
    onClose?.();
  };


  return (
    <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#141414] border border-gray-100 dark:border-gray-800 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-800 sticky top-0 bg-white dark:bg-[#141414]">
          <div className="flex items-center gap-2">
            <GraduationCap size={20} className="text-yellow-500" />
            <h2 className="text-base font-bold text-gray-900 dark:text-white">Экзамен по акции</h2>
          </div>
          <button onClick={close} className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
            <X size={18} className="text-gray-500" />
          </button>
        </div>

        <div className="p-5">
          {!finished ? (
            <>
              <div className="flex items-center justify-between text-xs text-gray-500 mb-3">
                <span>Вопрос {step + 1} из {total}</span>
                <span>Без ошибок — и все блоки открыты</span>
              </div>
              <div className="h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 mb-4 overflow-hidden">
                <div
                  className="h-full bg-yellow-400 transition-all duration-300"
                  style={{ width: `${((step + (selected != null ? 1 : 0)) / total) * 100}%` }}
                />
              </div>

              <p className="text-sm font-semibold text-gray-900 dark:text-white mb-3">{question.question}</p>
              <div className="space-y-2">
                {question.options.map((option, idx) => {
                  const isSelected = selected === idx;
                  return (
                    <button
                      key={option}
                      onClick={() => choose(idx)}
                      className={`w-full text-left p-3 rounded-xl border text-sm transition-colors ${
                        isSelected
                          ? 'border-yellow-400 bg-yellow-50 dark:bg-[#2a2416] text-gray-900 dark:text-white'
                          : 'border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>

              <button
                onClick={next}
                disabled={selected == null}
                className="w-full mt-4 bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {step + 1 < total ? 'Дальше' : 'Проверить'} <ArrowRight size={18} />
              </button>
            </>
          ) : passed ? (
            <div className="text-center">
              <div className="w-14 h-14 rounded-full bg-green-500/10 flex items-center justify-center mx-auto mb-3">
                <Check size={28} className="text-green-500" />
              </div>
              <p className="text-base font-bold text-gray-900 dark:text-white mb-1">Экзамен сдан</p>
              <p className="text-sm text-gray-500 mb-5">
                Правильных ответов: {score} из {total}. Все блоки карточки и кнопки торговли открыты.
              </p>
              <button
                onClick={finish}
                disabled={saving}
                className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {saving ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />} Открыть все блоки
              </button>
            </div>
          ) : (
            <div className="text-center">
              <p className="text-base font-bold text-gray-900 dark:text-white mb-1">Почти получилось</p>
              <p className="text-sm text-gray-500 mb-5">
                Правильных ответов: {score} из {total}. Чтобы открыть блоки, ответь верно на все вопросы — без ошибок.
              </p>
              <button
                onClick={restart}
                className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors flex items-center justify-center gap-2"
              >
                <RotateCcw size={18} /> Попробовать снова
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
