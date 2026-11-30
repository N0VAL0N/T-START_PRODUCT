import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GraduationCap, X, Check, RotateCcw, ArrowRight, Loader2, BookOpen, AlertCircle } from 'lucide-react';
import { STOCK_EXAM } from '../data/exam';
import { CHAPTERS } from '../data/chapters';

// Экзамен по акции (мини-тест в карточке бумаги).
// Успешная сдача открывает блоки карточки и кнопки торговли. Если есть ошибки —
// показываем разбор: свой ответ, правильный ответ и ссылку на урок в путешествии.
const lessonTitle = (id) => CHAPTERS.find((c) => c.id === id)?.title || 'Урок в путешествии';

export default function StockExam({ open, onClose, onPass }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState([]);
  const [finished, setFinished] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  // Результат проверяет только сервер: ключ ответов не попадает в бандл.
  const [serverResult, setServerResult] = useState(null);

  if (!open) return null;

  const total = STOCK_EXAM.length;
  const question = STOCK_EXAM[Math.min(step, total - 1)];
  const selected = answers[step];
  const passed = serverResult?.passed === true;
  const wrongAnswers = finished && Array.isArray(serverResult?.review)
    ? serverResult.review.map(({ index, correct, answer }) => ({
      q: STOCK_EXAM[index], index, correct, answer: answer ?? answers[index],
    }))
    : [];

  const restart = () => {
    setStep(0);
    setAnswers([]);
    setFinished(false);
    setSaving(false);
    setSaveError('');
    setServerResult(null);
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
    else {
      setFinished(true);
      finish(answers);
    }
  };

  const finish = async (list = answers) => {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const res = await onPass?.(list);
      if (res?.server) {
        setServerResult(res.server);
        return;
      }
      if (res && res.ok === false) {
        setSaveError(res.message || 'Сервер не подтвердил экзамен. Попробуй ещё раз.');
        return;
      }
      // Локальный режим без БД: серверной проверки нет, показываем успех.
      setServerResult({ passed: true, score: total, total, review: [] });
    } catch (e) {
      setSaveError(e?.message || 'Не удалось сохранить результат экзамена.');
    } finally {
      setSaving(false);
    }
  };

  // Закрытие сбрасывает попытку: при следующем открытии экзамен начнётся с первого вопроса.
  const close = () => {
    setStep(0);
    setAnswers([]);
    setFinished(false);
    setSaving(false);
    setServerResult(null);
    onClose?.();
  };

  // Ссылка на урок: закрываем экзамен и открываем нужную главу в путешествии.
  // Deep-link работает и для ещё не пройденных глав — учиться можно в любой момент.
  const goToLesson = (lessonId) => {
    close();
    navigate(`/story?chapter=${lessonId}`);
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
                <span>Без ошибок — откроется вся карточка</span>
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
          ) : saving || !serverResult ? (
            <div className="py-10 text-center">
              <Loader2 size={30} className="animate-spin text-yellow-500 mx-auto mb-3" />
              <p className="text-sm font-bold text-gray-900 dark:text-white">
                {saving ? 'Проверяем ответы на сервере…' : 'Сервер не ответил'}
              </p>
              {saveError && <p className="text-xs text-red-500 mt-3">{saveError}</p>}
              {!saving && (
                <button
                  type="button"
                  onClick={() => finish()}
                  className="mt-4 px-5 py-2.5 rounded-xl bg-yellow-400 text-black font-bold text-xs"
                >
                  Повторить проверку
                </button>
              )}
            </div>
          ) : passed ? (
            <div className="text-center">
              <div className="w-14 h-14 rounded-full bg-green-500/10 flex items-center justify-center mx-auto mb-3">
                <Check size={28} className="text-green-500" />
              </div>
              <p className="text-base font-bold text-gray-900 dark:text-white mb-1">Экзамен сдан</p>
              <p className="text-sm text-gray-500 mb-5">
                Правильных ответов: {serverResult.score} из {total}. Все блоки карточки и кнопки торговли открыты.
              </p>
              <button
                onClick={close}
                className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors flex items-center justify-center gap-2"
              >
                <Check size={18} /> Открыть все блоки
              </button>
            </div>
          ) : (
            <div>
              <div className="text-center mb-4">
                <div className="w-14 h-14 rounded-full bg-red-500/10 flex items-center justify-center mx-auto mb-3">
                  <AlertCircle size={28} className="text-red-500" />
                </div>
                <p className="text-base font-bold text-gray-900 dark:text-white mb-1">Есть ошибки</p>
                <p className="text-sm text-gray-500">
                  Правильных ответов: {serverResult.score} из {total}. Чтобы открыть карточку, нужно ответить без ошибок.
                  Ниже — разбор: правильный ответ и урок, где можно повторить тему.
                </p>
              </div>

              <div className="space-y-2.5 text-left max-h-[42vh] overflow-y-auto pr-1 mb-4">
                {wrongAnswers.map(({ q, index, answer, correct }) => (
                  <div
                    key={q.id}
                    className="p-3 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50/60 dark:bg-red-900/10"
                  >
                    <p className="text-xs font-bold text-gray-900 dark:text-white">{index + 1}. {q.question}</p>
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      Твой ответ: {answer != null ? q.options[answer] : 'нет ответа'}
                    </p>
                    <p className="text-xs text-green-600 dark:text-green-400 mt-1">
                      Правильно: {q.options[correct]}
                    </p>
                    {q.explanation && (
                      <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400 mt-1.5">{q.explanation}</p>
                    )}
                    {q.lesson != null && (
                      <button
                        onClick={() => goToLesson(q.lesson)}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-yellow-600 dark:text-yellow-500 underline"
                      >
                        <BookOpen size={13} /> Урок: {lessonTitle(q.lesson)}
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                onClick={restart}
                className="w-full bg-yellow-400 text-black font-bold py-3 rounded-xl hover:bg-yellow-500 transition-colors flex items-center justify-center gap-2"
              >
                <RotateCcw size={18} /> Попробовать снова
              </button>
              <p className="text-[11px] text-center text-gray-400 mt-3">
                Подсматривать ответы можно — главное, чтобы после урока было понятно, почему так.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
