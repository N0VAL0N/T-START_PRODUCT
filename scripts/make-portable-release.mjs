// ===== Переносимый релиз: исходники + готовый dist + production node_modules =====
//
// Запуск:
//   npm run release:portable          — архив без .env (для передачи без секретов)
//   npm run release:portable:env      — один архив с .env для загрузки на площадку
//
// Зачем: если Vercel/внешний стенд недоступен (VPN и т.п.), архив можно
// распаковать на машине с Node.js и запустить `start.cmd` / `start.sh` —
// сервер сам отдаст API и уже собранный фронт. С `--with-env` в архив
// попадает текущий .env; такой файл нельзя передавать третьим лицам.

import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const releaseRoot = join(root, 'release');
const date = new Date().toISOString().slice(0, 10);
const includeEnv = process.argv.includes('--with-env');
const releaseName = `t-start-product-${date}-portable${includeEnv ? '-with-env' : ''}`;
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
  'vercel.json',
  '.gitignore',
  'README.md',
];

const REQUIRED_IN_ARCHIVE = [
  'dist/index.html',
  'server/index.mjs',
  'node_modules/pg/package.json',
  'package.json',
  'package-lock.json',
  'START-HERE.md',
  'BUILD-INFO.txt',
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
  echo [T-Start] The app will start in fallback mode. Create .env in this folder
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
  echo "[T-Start] Create .env in this folder and fill it in for full functionality."
fi

echo "[T-Start] Starting on http://localhost:8787 (Ctrl+C to stop)"
exec node server/index.mjs
`;

const envLaunchStep = includeEnv
  ? '`.env` уже лежит в корне архива. Архив содержит секреты: не передавайте его третьим лицам.'
  : 'По желанию создайте `.env` в корне архива и заполните значения. Без `.env` приложение запустится в fallback-режиме: базовый UI и песочница без серверных аккаунтов, турнира и реального счёта.';

const envDeployNote = includeEnv
  ? '`.env` уже лежит в корне архива — при загрузке одним файлом ничего докладывать не нужно. После распаковки проверьте, что площадка не перезаписывает `.env` своими переменными.'
  : 'Создайте `.env` в корне архива: минимум `DATABASE_URL` и `JWT_SECRET` для аккаунтов, `MCP_*` — для реального счёта. `.env` намеренно не включён в архив.';

const envSecurity = includeEnv
  ? [
      '- В архив включён `.env` с реальными секретами. Храните zip приватно, не коммитьте и не отправляйте в общие чаты.',
      '- После загрузки на площадку секреты уже находятся на сервере; доступ к панели хостинга должен быть ограничен.',
    ].join('\n')
  : [
      '- `.env`, `.env.local` и другие локальные секреты в архив не попадают.',
      '- Не передавайте архив вместе с `.env`: секреты отправляйте отдельным каналом.',
    ].join('\n');

const startHere = `# T-Start — переносимый релиз

- Дата сборки: ${date}
- Коммит: \`${commit}\`
- Node.js: 20+ (проверено на Node 24)
- \`.env\`: ${includeEnv ? 'включён в архив' : 'не включён, приложение стартует в fallback-режиме'}
- Внутри: готовый \`dist/\`, Node-сервер с API, production-\`node_modules/\`,
  публичные CA-сертификаты и полные исходники.
- Подробно: \`docs/launch.md\` — Windows, macOS, Linux, телефон в той же сети,
  переносимый архив, хостинг и первый запуск интерфейса.

${includeEnv ? '> ВНИМАНИЕ: этот архив содержит `.env` с секретами. Не выкладывайте его в открытый доступ и не передавайте третьим лицам.\n' : ''}
## Быстрый запуск на Windows

1. Распакуйте архив в папку без сложных символов.
2. ${envLaunchStep}
3. Запустите \`start.cmd\` (двойной клик).
4. Откройте <http://localhost:8787>.

Если порт 8787 занят — задайте другой \`PORT\` в \`.env\` и откройте
\`http://localhost:<PORT>\`.

## С телефона или планшета

Оставьте сервер запущенным, узнайте IPv4 компьютера (\`ipconfig\` в Windows,
\`ifconfig\`/\`ipconfig getifaddr en0\` в macOS, \`hostname -I\` в Linux) и откройте
\`http://<IP-компьютера>:8787\` в той же Wi-Fi сети. Разрешите порт 8787 в firewall
компьютера. Подробнее — \`docs/launch.md\`.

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

## Деплой на Node-хостинг (VPS, Docker)

Нужен Node.js 20+. Команда запуска — \`node server/index.mjs\`, порт — \`8787\`
или значение \`PORT\`. Сервер сам раздаёт \`dist/\` и API на одном origin.
Production-\`node_modules/\` уже внутри; при желании можно удалить его и выполнить
\`npm ci --omit=dev\`.

${envDeployNote}

## Только статика

Папку \`dist/\` можно отдать любым статическим хостингом, но без Node-сервера
не будут работать \`/api/*\`: аккаунты, турнир, реальный счёт и рыночные данные.
Для SPA настройте fallback всех путей на \`index.html\`.

## Безопасность

${envSecurity}
- \`certs/*.pem\` — публичные корневые сертификаты Russian Trusted, не секреты.
`;


function assertArchiveContents() {
  const missing = REQUIRED_IN_ARCHIVE.filter((rel) => !existsSync(join(stage, rel)));
  if (missing.length) throw new Error(`В архиве нет обязательных файлов: ${missing.join(', ')}`);
  const hasEnv = existsSync(join(stage, '.env'));
  if (includeEnv && !hasEnv) throw new Error('Указан --with-env, но .env не попал в архив');
  if (!includeEnv && hasEnv) throw new Error('В архив попал .env — сборка остановлена');
}

function makeZip() {
  if (process.platform === 'win32') {
    const quote = (value) => `'${value.replace(/'/g, "''")}'`;
    // Windows PowerShell 5.1 (.NET Framework) пишет в zip обратные слэши,
    // которые macOS/Linux unzip не считает разделителями. Поэтому создаём
    // записи вручную и всегда используем «/» — zip получается переносимым.
    const script = [
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `$root = ${quote(stage)}`,
      `$zipPath = ${quote(zipPath)}`,
      'if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }',
      '$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)',
      'try {',
      '  Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object {',
      '    $rel = $_.FullName.Substring($root.Length + 1).Replace([char]92, [char]47)',
      '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null',
      '  }',
      '} finally {',
      '  $zip.Dispose()',
      '}',
    ].join('\n');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' });
    return;
  }
  // На Unix тоже архивируем содержимое, а не папку целиком.
  execFileSync('zip', ['-r', zipPath, '.'], { cwd: stage, stdio: 'inherit' });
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

// 2a. .env — только по явному флагу --with-env.
if (includeEnv) {
  const envSource = join(root, '.env');
  if (!existsSync(envSource)) throw new Error('Указан --with-env, но .env в проекте не найден');
  cpSync(envSource, join(stage, '.env'));
}

// 2b. Информация о сборке. Хэш самого zip внутрь положить нельзя,
// поэтому внешний .sha256 не создаём: для загрузки достаточно одного файла.
writeFileSync(join(stage, 'BUILD-INFO.txt'), [
  'T-Start portable release',
  `Build date: ${date}`,
  `Commit: ${commit}`,
  `Node.js: 20+`,
  `.env included: ${includeEnv ? 'yes' : 'no'}`,
  '',
].join('\n'), 'utf8');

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

console.log(`\nГотово: ${zipPath}`);
console.log(`Размер: ${(zipBytes.length / 1024 / 1024).toFixed(1)} MiB`);
console.log(`SHA-256: ${sha256}`);
console.log(includeEnv
  ? 'В архив включён .env. Не передавайте zip третьим лицам.'
  : 'Staging удалён, .env в архив не попал.');
rmSync(stage, { recursive: true, force: true });

