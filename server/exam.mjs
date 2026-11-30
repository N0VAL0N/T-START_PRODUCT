// ===== Проверка экзамена на сервере =====
// Ответы больше не проверяются в браузере: клиент присылает только индексы,
// сервер сверяет их с тем же контентом и только потом ставит examPassed.
import { STOCK_EXAM, EXAM_PASS_SCORE } from '../src/data/exam.js';

export { STOCK_EXAM, EXAM_PASS_SCORE };

export function scoreExam(answers) {
  const list = Array.isArray(answers) ? answers : [];
  const complete = list.length === STOCK_EXAM.length;
  let score = 0;
  for (let i = 0; i < STOCK_EXAM.length; i += 1) {
    const answer = Number(list[i]);
    if (Number.isInteger(answer) && answer >= 0 && answer < STOCK_EXAM[i].options.length && answer === STOCK_EXAM[i].correct) {
      score += 1;
    }
  }
  return {
    complete,
    score,
    total: STOCK_EXAM.length,
    passScore: EXAM_PASS_SCORE,
    passed: complete && score >= EXAM_PASS_SCORE,
  };
}
