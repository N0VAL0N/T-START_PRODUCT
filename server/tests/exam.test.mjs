// Экзамен по акции — это контент, который открывает торговлю. Если вопрос
// сломан (нет верного индекса, ссылка на несуществующий урок), пользователь
// не сможет сдать экзамен и потеряет доступ к карточке. Поэтому проверяем
// инварианты данных, а не только UI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STOCK_EXAM, EXAM_PASS_SCORE } from '../../src/data/exam.js';

const story = JSON.parse(readFileSync(new URL('../../src/data/story.json', import.meta.url), 'utf8'));
const chapterIds = new Set(story.chapters.map((c) => c.id));

test('экзамен: вопросы валидны, ответы и ссылки на уроки существуют', () => {
  assert.ok(STOCK_EXAM.length > 3, 'вопросов должно быть больше трёх');
  assert.equal(EXAM_PASS_SCORE, STOCK_EXAM.length, 'сдача — только без ошибок');

  const ids = new Set();
  for (const q of STOCK_EXAM) {
    assert.ok(q.id && !ids.has(q.id), `у вопроса должен быть уникальный id: ${q.id}`);
    ids.add(q.id);
    assert.ok(Array.isArray(q.options) && q.options.length >= 3, `${q.id}: нужно минимум 3 варианта`);
    assert.ok(
      Number.isInteger(q.correct) && q.correct >= 0 && q.correct < q.options.length,
      `${q.id}: correct должен указывать на существующий вариант`,
    );
    assert.ok(q.explanation && q.explanation.length > 10, `${q.id}: нужен разбор для модалки ошибок`);
    assert.ok(chapterIds.has(q.lesson), `${q.id}: урок ${q.lesson} есть в story.json`);
  }
});
