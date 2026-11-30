// Экзамен по акции — это контент, который открывает торговлю. Если вопрос
// сломан (нет верного индекса, ссылка на несуществующий урок), пользователь
// не сможет сдать экзамен и потеряет доступ к карточке. Поэтому проверяем
// инварианты данных, а не только UI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STOCK_EXAM, EXAM_PASS_SCORE } from '../../src/data/exam.js';
import { scoreExam, EXAM_ANSWER_KEY } from '../exam.mjs';

const story = JSON.parse(readFileSync(new URL('../../src/data/story.json', import.meta.url), 'utf8'));
const chapterIds = new Set(story.chapters.map((c) => c.id));

test('scoreExam: без ошибок — passed, с ошибкой/неполным списком — нет', () => {
  const correct = EXAM_ANSWER_KEY;
  const all = scoreExam(correct);
  assert.equal(all.passed, true);
  assert.equal(all.score, STOCK_EXAM.length);

  const oneWrong = [...correct];
  oneWrong[0] = (oneWrong[0] + 1) % STOCK_EXAM[0].options.length;
  const failed = scoreExam(oneWrong);
  assert.equal(failed.passed, false);
  assert.equal(failed.score, STOCK_EXAM.length - 1);

  assert.equal(scoreExam(correct.slice(0, -1)).passed, false, 'неполный список не сдаёт');
  assert.equal(scoreExam(null).passed, false);
  assert.equal(scoreExam(['x', ...correct.slice(1)]).score, STOCK_EXAM.length - 1);

  // Разбор приходит только после неудачной попытки и только по ошибкам.
  const wrong = scoreExam(oneWrong);
  assert.deepEqual(wrong.review.map((r) => r.index), [0]);
  assert.equal(wrong.review[0].correct, correct[0]);
  assert.deepEqual(scoreExam(correct).review, [], 'после сдачи ключ не отдаётся');
});

test('экзамен: вопросы валидны, ответы и ссылки на уроки существуют', () => {
  assert.ok(STOCK_EXAM.length > 3, 'вопросов должно быть больше трёх');
  assert.equal(EXAM_PASS_SCORE, STOCK_EXAM.length, 'сдача — только без ошибок');

  const ids = new Set();
  assert.equal(EXAM_ANSWER_KEY.length, STOCK_EXAM.length, 'ключ ответов совпадает по длине');
  for (const [i, q] of STOCK_EXAM.entries()) {
    assert.ok(q.id && !ids.has(q.id), `у вопроса должен быть уникальный id: ${q.id}`);
    ids.add(q.id);
    assert.ok(Array.isArray(q.options) && q.options.length >= 3, `${q.id}: нужно минимум 3 варианта`);
    assert.ok(
      Number.isInteger(EXAM_ANSWER_KEY[i]) && EXAM_ANSWER_KEY[i] >= 0 && EXAM_ANSWER_KEY[i] < q.options.length,
      `${q.id}: ключ должен указывать на существующий вариант`,
    );
    assert.ok(q.explanation && q.explanation.length > 10, `${q.id}: нужен разбор для модалки ошибок`);
    assert.ok(chapterIds.has(q.lesson), `${q.id}: урок ${q.lesson} есть в story.json`);
  }
});
