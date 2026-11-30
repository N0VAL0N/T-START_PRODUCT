// ===== Проверка экзамена на сервере =====
// Ответы больше не проверяются в браузере: клиент присылает только индексы,
// сервер сверяет их с ключом, который НЕ попадает в клиентский бандл.
import { STOCK_EXAM, EXAM_PASS_SCORE } from '../src/data/exam.js';

export { STOCK_EXAM, EXAM_PASS_SCORE };

// Ключ ответов живёт только на сервере. Порядок совпадает с STOCK_EXAM.
export const EXAM_ANSWER_KEY = [0, 1, 2, 0, 1, 0];

export function scoreExam(answers) {
  const list = Array.isArray(answers) ? answers : [];
  const complete = list.length === STOCK_EXAM.length;
  let score = 0;
  const review = [];
  for (let i = 0; i < STOCK_EXAM.length; i += 1) {
    const answer = Number(list[i]);
    const correct = EXAM_ANSWER_KEY[i];
    const valid = Number.isInteger(answer) && answer >= 0 && answer < STOCK_EXAM[i].options.length;
    if (valid && answer === correct) score += 1;
    else review.push({ index: i, answer: valid ? answer : null, correct });
  }
  const passed = complete && score >= EXAM_PASS_SCORE;
  return {
    complete,
    score,
    total: STOCK_EXAM.length,
    passScore: EXAM_PASS_SCORE,
    passed,
    // Разбор отдаём только после попытки: это учебная обратная связь, а не
    // предзагруженный в бандл ключ.
    review: passed ? [] : review,
  };
}
