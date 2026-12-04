// ===== Переносимый релиз: исходники + готовый dist + production node_modules =====
//
// Запуск: npm run release:portable
//
// Зачем: если Vercel/внешний стенд недоступен (VPN и т.п.), архив можно
// распаковать на машине с Node.js и запустить `start.cmd` / `start.sh` —
// сервер сам отдаст API и уже собранный фронт. .env в архив НЕ попадает:
// секреты передаются отдельно, а без .env приложение поднимается в fallback.

import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const releaseRoot = join(root, 'release');
const date = new Date().toISOString().slice(0, 10);
const releaseName = `t-start-product-${date}-portable`;
const stage = join(releaseRoot, releaseName);
const zipPath = join(releaseRoot, `${releaseName}.zip`);

const SOURCE_ITEMS = [
  'api',
  'certs',
  'docs',
  'public',
  'scripts',
  'server',
  'src',
  'index.html',
  'package.json',
  'package-lock.json',
  'vite.config.js',
  'eslint.config.js',
  'amvera.yml',
  'vercel.json',
  '.env.example',
  '.gitignore',
  'README.md',
];

const REQUIRED_IN_ARCHIVE = [
  'dist/index.html',
  'server/index.mjs',
  'node_modules/pg/package.json',
  'package.json',
  'package-lock.json',
  '.env.example',
  'START-HERE.md',
  'start.cmd',
  'start.sh',
];

let commit = 'unknown';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
} catch {
  // Git не обязателен: просто не пишем хэш в инструкцию.
}

function run(command, options = {}) {
  console.log(`\n> ${command}`);
  execSync(command, { cwd: root, stdio: 'inherit', ...options });
}


const startCmd = `@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules\\pg\\package.json" (
  echo [T-Start] Production dependencies are missing. Running npm ci...
  call npm ci --omit=dev --no-audit --no-fund
  if errorlevel 1 goto :error
)

if not exist ".env" (
  echo [T-Start] WARNING: .env not found.
  echo [T-Start] The app will start in fallback mode. Copy .env.example to .env
  echo [T-Start] and fill it in for accounts, market data and the real account.
)

echo.
echo [T-Start] Starting on http://localhost:8787
echo [T-Start] Press Ctrl+C to stop.
echo.
node server\\index.mjs
exit /b %errorlevel%

:error
echo.
echo [T-Start] Failed to install dependencies.
pause
exit /b 1
`;

const startSh = `#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

if [ ! -f node_modules/pg/package.json ]; then
  echo "[T-Start] Production dependencies are missing. Running npm ci..."
  npm ci --omit=dev --no-audit --no-fund
fi

if [ ! -f .env ]; then
  echo "[T-Start] WARNING: .env not found. Starting in fallback mode."
  echo "[T-Start] Copy .env.example to .env and fill it in for full functionality."
fi

echo "[T-Start] Starting on http://localhost:8787 (Ctrl+C to stop)"
exec node server/index.mjs
`;

const startHere = `# T-Start — переносимый релиз

- Дата сборки: ${date}
- Коммит: \`${commit}\`
- Node.js: 20+ (проверено на Node 24)
- Внутри: готовый \`dist/\`, Node-сервер с API, production-\`node_modules/\`,
  публичные CA-сертификаты и полные исходники.

## Быстрый запуск на Windows

1. Распакуйте архив в папку без сложных символов.
2. По желанию скопируйте \`.env.example\` в \`.env\` и заполните значения.
   Без \`.env\` приложение запустится в fallback-режиме: базовый UI и
   песочница без серверных аккаунтов, турнира и реального счёта.
3. Запустите \`start.cmd\` (двойной клик).
4. Откройте <http://localhost:8787>.

Если порт 8787 занят — задайте другой \`PORT\` в \`.env\` и откройте
\`http://localhost:<PORT>\`.

## Linux / macOS

\`\`\`bash
chmod +x start.sh
./start.sh
\`\`\`

Либо вручную:

\`\`\`bash
npm ci --omit=dev
node server/index.mjs
\`\`\`

## Деплой на Node-хостинг (Amvera, VPS, Docker)

Нужен Node.js 20+. Команда запуска — \`node server/index.mjs\`, порт — \`8787\`
или значение \`PORT\`. Сервер сам раздаёт \`dist/\` и API на одном origin.
Production-\`node_modules/\` уже внутри; при желании можно удалить его и выполнить
\`npm ci --omit=dev\`.

Переменные окружения берите из \`.env.example\`: минимум \`DATABASE_URL\` и
\`JWT_SECRET\` для аккаунтов, \`MCP_*\` — для реального счёта. \`.env\` намеренно
не включён в архив.

## Только статика

Папку \`dist/\` можно отдать любым статическим хостингом, но без Node-сервера
не будут работать \`/api/*\`: аккаунты, турнир, реальный счёт и рыночные данные.
Для SPA настройте fallback всех путей на \`index.html\`.

## Безопасность

- \`.env\`, \`.env.local\` и другие локальные секреты в архив не попадают.
- \`certs/*.pem\` — публичные корневые сертификаты Russian Trusted, не секреты.
- Не передавайте архив вместе с \`.env\`: секреты отправляйте отдельным каналом.
`;


function assertArchiveContents() {
  const missing = REQUIRED_IN_ARCHIVE.filter((rel) => !existsSync(join(stage, rel)));
  if (missing.length) throw new Error(`В архиве нет обязательных файлов: ${missing.join(', ')}`);
  if (existsSync(join(stage, '.env'))) throw new Error('В архив попал .env — сборка остановлена');
}

function makeZip() {
  if (process.platform === 'win32') {
    const quote = (value) => `'${value.replace(/'/g, "''")}'`;
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Compress-Archive -Path ${quote(stage)} -DestinationPath ${quote(zipPath)} -CompressionLevel Optimal -Force`,
    ], { stdio: 'inherit' });
    return;
  }
  execFileSync('zip', ['-r', zipPath, releaseName], { cwd: releaseRoot, stdio: 'inherit' });
}

rmSync(stage, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(stage, { recursive: true });

// 1. Свежий фронт. Vite кладёт результат в dist/.
run('npm run build');

// 2. Исходники и конфиги (без .env, .git и локальных артефактов).
for (const item of SOURCE_ITEMS) {
  const from = join(root, item);
  if (!existsSync(from)) continue;
  cpSync(from, join(stage, item), { recursive: true });
}
cpSync(join(root, 'dist'), join(stage, 'dist'), { recursive: true });

// 3. Только runtime-зависимости: серверу нужен pg, остальное уже в dist.
run('npm ci --omit=dev --no-audit --no-fund --ignore-scripts', { cwd: stage });

// 4. Скрипты запуска и инструкция.
writeFileSync(join(stage, 'start.cmd'), startCmd.replace(/\r?\n/g, '\r\n'), 'utf8');
writeFileSync(join(stage, 'start.sh'), startSh.replace(/\r\n/g, '\n'), 'utf8');
writeFileSync(join(stage, 'START-HERE.md'), startHere, 'utf8');

assertArchiveContents();
makeZip();

const zipBytes = readFileSync(zipPath);
const sha256 = createHash('sha256').update(zipBytes).digest('hex');
writeFileSync(`${zipPath}.sha256`, `${sha256}  ${releaseName}.zip\n`, 'utf8');

console.log(`\nГотово: ${zipPath}`);
console.log(`Размер: ${(zipBytes.length / 1024 / 1024).toFixed(1)} MiB`);
console.log(`SHA-256: ${sha256}`);
console.log('Staging удалён, .env в архив не попал.');
rmSync(stage, { recursive: true, force: true });

