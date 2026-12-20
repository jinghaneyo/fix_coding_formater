import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { extensions } from '../src/core.mjs';

const node = resolve('node_modules/node-win-x64/bin/node.exe');
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const nodeVersion = lock.packages['node_modules/node-win-x64'].version;
const vsix = resolve('dist/fixfmt-' + lock.version + '-win32-x64.vsix');
await mkdir('dist', { recursive: true });
await mkdir('vscode/bin', { recursive: true });
await copyFile('LICENSE', 'dist/LICENSE.txt');
await copyFile('LICENSE', 'vscode/LICENSE.txt');

const url = 'https://raw.githubusercontent.com/nodejs/node/v' + nodeVersion + '/LICENSE';
const licensePath = 'dist/node-' + nodeVersion + '-LICENSE.txt';
const license = await readFile(licensePath, 'utf8').catch(async () => (await fetch(url)).text());
if (
  createHash('sha256').update(license).digest('hex') !==
  '1566d3e45ef9276ddbf693d9eb7e4fa60d25261c13f9feebb800158294d88cc8'
) {
  throw new Error('Node.js 라이선스 원본을 확인할 수 없습니다. ' + url);
}
await writeFile(licensePath, license);
const notices = ['Node.js ' + nodeVersion, license];
const assets = { 'LICENSE.txt': 'dist/LICENSE.txt' };
for (const file of ['cli.mjs', 'core.mjs', 'engines.mjs']) {
  assets['src/' + file] = 'src/' + file;
}
// 잠금 파일에 기록된 실행 의존성만 내장한다. 개발용 도구와 작업 폴더는 제외한다.
for (const [dir, pkg] of Object.entries(lock.packages)) {
  if (!dir || pkg.dev) continue;
  notices.push(dir.slice('node_modules/'.length) + ' ' + pkg.version + ' (' + pkg.license + ')');
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = (entry.parentPath + '/' + entry.name).replaceAll('\\', '/');
    if (/\/(licenses?\/|(?:license|notice|copying)[^/]*$)/i.test(file)) {
      notices.push(await readFile(file, 'utf8'));
    }
    if (/\.(?:js|cjs|mjs|json|wasm|br)$/.test(file)) assets[file] = file;
  }
}
const notice = notices.join('\n\n').replaceAll('\r\n', '\n');
await writeFile('dist/THIRD_PARTY_NOTICES.txt', notice);
assets['THIRD_PARTY_NOTICES.txt'] = 'dist/THIRD_PARTY_NOTICES.txt';
await writeFile(
  'dist/sea.json',
  JSON.stringify({
    main: 'main.mjs',
    mainFormat: 'module',
    output: 'dist/fixfmt.exe',
    useVfs: true,
    disableExperimentalSEAWarning: true,
    execArgvExtension: 'none',
    assets,
  }),
);
execFileSync(node, ['--build-sea', 'dist/sea.json'], { stdio: 'inherit' });
execFileSync('dist/fixfmt.exe', ['--version'], { stdio: 'inherit' });
await copyFile('dist/fixfmt.exe', 'vscode/bin/fixfmt.exe');
await writeFile('vscode/extensions.json', JSON.stringify(extensions));
await writeFile('vscode/THIRD_PARTY_NOTICES.txt', notice);
execFileSync(
  process.execPath,
  [
    resolve('node_modules/@vscode/vsce/vsce'),
    'package',
    '--target',
    'win32-x64',
    '--no-dependencies',
    '--allow-missing-repository',
    '--out',
    vsix,
  ],
  { cwd: 'vscode', stdio: 'inherit' },
);
