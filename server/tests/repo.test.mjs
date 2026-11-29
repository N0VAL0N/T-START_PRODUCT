// ===== Тесты «гигиены» репозитория =====
// Сборка на Vercel падала с `Unexpected token '\uFEFF'` в package.json, потому что файл
// сохранили с UTF-8 BOM. npm такой файл читает, а строгий JSON-парсер — нет.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BOM = [0xef, 0xbb, 0xbf];
const rootFile = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));

test('package.json: валидный JSON без BOM', () => {
  const path = rootFile('package.json');
  const bytes = readFileSync(path);
  assert.ok(
    !(bytes[0] === BOM[0] && bytes[1] === BOM[1] && bytes[2] === BOM[2]),
    'package.json не должен начинаться с UTF-8 BOM (ломает `JSON.parse` на Vercel)',
  );
  const pkg = JSON.parse(bytes.toString('utf8'));
  assert.equal(pkg.name, 't-start-web');
  assert.ok(pkg.scripts?.test, 'в package.json должен быть npm-скрипт test');
});

test('файлы, которые читает сборка (package.json, vercel.json), без BOM', () => {
  for (const name of ['package.json', 'vercel.json']) {
    const path = rootFile(name);
    if (!existsSync(path)) continue; // vercel.json может отсутствовать — конфиг в дашборде
    const head = readFileSync(path).subarray(0, 3);
    assert.notDeepEqual([...head], BOM, `${name} должен быть без BOM`);
  }
});
