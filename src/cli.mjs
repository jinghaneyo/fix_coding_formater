#!/usr/bin/env node
import { constants } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createTwoFilesPatch } from 'diff';
import ignore from 'ignore';
import { formatText, supports, languageList } from './core.mjs';

const help = `fixfmt 0.1.0 — 로컬 코드 정렬

사용법: fixfmt [옵션] <파일 또는 폴더>...
        fixfmt --stdin-filepath <파일 경로>

  기본 동작                 원본을 보존하고 변경 diff 미리보기
  --check                   변경이 필요하면 종료 코드 1
  --write                   정렬 결과를 파일에 저장
  --preset <이름>           google, standard, readable
  --stdin-filepath <경로>   표준 입력을 정렬하여 표준 출력으로 반환
  --init                    현재 폴더에 .fixfmt.json 생성
  --list                    지원 언어 목록
  --version                 버전 출력
  --help                    도움말

종료 코드: 0 정상, 1 정렬 필요(--check), 2 오류
`;

const excludedDirectories = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'target',
  'vendor',
  '.venv',
  '.env',
  '__pycache__',
  '.cache',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.nox',
  '.gradle',
  '.next',
  '.nuxt',
  '.turbo',
  '.parcel-cache',
]);
// 프로젝트 폴더 이름으로도 쓰여 직접 지정하면 순회하는 이름이다. 나머지 제외 폴더는 항상 건너뛴다.
const explicitDirectories = new Set(['build', 'dist', 'target']);
// 소스 폴더 이름으로도 흔해서 가상 환경 표식이 있을 때만 건너뛴다.
const virtualEnvNames = new Set(['env', 'venv']);
const lockNames = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'composer.lock',
  'gemfile.lock',
  'poetry.lock',
  'uv.lock',
  'pdm.lock',
]);

function parseArguments(args) {
  const options = { paths: [], overrides: {} };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--') {
      options.paths.push(...args.slice(index + 1));
      break;
    }
    if (['--help', '--version', '--list', '--init', '--check', '--write'].includes(arg)) {
      options[arg.slice(2)] = true;
    } else if (arg === '--stdin-filepath' || arg === '--preset') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`${arg} 값이 필요합니다.`);
      if (arg === '--preset') {
        if (!['google', 'standard', 'readable'].includes(value)) {
          throw new Error('preset은 google, standard, readable 중 하나여야 합니다.');
        }
        options.overrides.preset = value;
      } else {
        if (options.stdinFilepath)
          throw new Error('--stdin-filepath는 한 번만 지정할 수 있습니다.');
        options.stdinFilepath = value;
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`알 수 없는 옵션: ${arg}`);
    } else {
      options.paths.push(arg);
    }
  }
  if (options.check && options.write)
    throw new Error('--check와 --write는 함께 사용할 수 없습니다.');
  if (
    options.stdinFilepath &&
    (options.paths.length || options.check || options.write || options.init)
  ) {
    throw new Error(
      '--stdin-filepath는 파일 경로, --check, --write, --init과 함께 사용할 수 없습니다.',
    );
  }
  if (
    options.init &&
    (options.paths.length || options.check || options.write || options.overrides.preset)
  ) {
    throw new Error('--init은 파일 경로, --check, --write, --preset과 함께 사용할 수 없습니다.');
  }
  return options;
}

function decodeSource(bytes, filename) {
  if (bytes.includes(0))
    throw new Error(`${filename}: NUL 문자가 포함된 파일은 정렬할 수 없습니다.`);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${filename}: 올바른 UTF-8 파일이 아닙니다.`);
  }
}

// 파일 내용이 섞인 diff와 오류문의 제어 문자가 터미널 화면을 조작하지 못하도록 \x1b 같은 글자로 바꿔 출력한다.
function print(stream, text) {
  stream.write(
    text.replace(
      /\r(?!\n)|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g,
      (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`,
    ),
  );
}

async function exists(filename) {
  try {
    await fs.lstat(filename);
    return true;
  } catch {
    return false;
  }
}

async function isVirtualEnv(directory) {
  return (
    virtualEnvNames.has(path.basename(directory).toLowerCase()) &&
    ((await exists(path.join(directory, 'pyvenv.cfg'))) ||
      (await exists(path.join(directory, 'conda-meta'))))
  );
}

function excluded(filename, isDirectory, explicit = false) {
  const basename = path.basename(filename).toLowerCase();
  if (isDirectory) {
    return excludedDirectories.has(basename) && !(explicit && explicitDirectories.has(basename));
  }
  return (
    basename === '.fixfmt.json' ||
    lockNames.has(basename) ||
    basename.endsWith('.lock') ||
    /\.min\./i.test(basename)
  );
}

async function addIgnore(directory, rules) {
  const filename = path.join(directory, '.gitignore');
  try {
    const info = await fs.lstat(filename);
    if (!info.isFile() || info.isSymbolicLink()) return rules;
    const matcher = ignore().add(await fs.readFile(filename, 'utf8'));
    return [...rules, { directory, matcher }];
  } catch (error) {
    if (error.code === 'ENOENT') return rules;
    throw error;
  }
}

function isIgnored(filename, isDirectory, rules) {
  let ignored = false;
  for (const rule of rules) {
    const relative = path.relative(rule.directory, filename).split(path.sep).join('/');
    if (!relative || relative === '..' || relative.startsWith('../')) continue;
    const result = rule.matcher.test(relative + (isDirectory ? '/' : ''));
    if (result.ignored) ignored = true;
    if (result.unignored) ignored = false;
  }
  return ignored;
}

// Git처럼 저장소 루트(.git이 있는 폴더)보다 위의 .gitignore는 읽지 않는다. 저장소 밖이면 드라이브 루트까지 읽는다.
async function ancestorRules(target) {
  const ancestors = [];
  let current = target;
  while (!(await exists(path.join(current, '.git')))) {
    const parent = path.dirname(current);
    if (parent === current) break;
    ancestors.unshift(parent);
    current = parent;
  }
  let rules = [];
  for (const ancestor of ancestors) rules = await addIgnore(ancestor, rules);
  return rules;
}

async function* walk(filename, rules, explicit = false) {
  const info = await fs.lstat(filename);
  if (info.isSymbolicLink()) return;
  const directory = info.isDirectory();
  if (excluded(filename, directory, explicit) || isIgnored(filename, directory, rules)) return;
  if (directory) {
    if (await isVirtualEnv(filename)) return;
    const nestedRules = await addIgnore(filename, rules);
    const entries = await fs.readdir(filename);
    entries.sort();
    for (const entry of entries) {
      try {
        yield* walk(path.join(filename, entry), nestedRules);
      } catch (error) {
        // 하위 항목 하나를 읽지 못해도 같은 대상의 나머지 파일은 계속 처리한다.
        yield error;
      }
    }
  } else if (info.isFile()) {
    if (supports(filename)) yield filename;
    else if (explicit) throw new Error(`${filename}: 지원하지 않는 파일 형식입니다.`);
  }
}

function sameFile(left, right) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs &&
    left.nlink === right.nlink
  );
}

async function writeSafely(filename, original, originalInfo, output) {
  const temporary = path.join(
    path.dirname(filename),
    `.${path.basename(filename)}.${randomUUID()}.tmp`,
  );
  let handle;
  let created = false;
  try {
    handle = await fs.open(temporary, 'wx', originalInfo.mode & 0o777);
    created = true;
    await handle.writeFile(output, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    // 인터넷에서 받은 파일 표시를 새 파일로 옮겨 Windows 보안 경고가 사라지지 않게 한다.
    // 표시가 없거나 대체 데이터 스트림을 지원하지 않는 볼륨이면 읽기가 실패하며 옮길 것이 없다.
    if (process.platform === 'win32') {
      const zone = await fs.readFile(`${filename}:Zone.Identifier`).catch(() => null);
      if (zone) await fs.writeFile(`${temporary}:Zone.Identifier`, zone);
    }
    const currentInfo = await fs.lstat(filename);
    if (
      currentInfo.isSymbolicLink() ||
      !currentInfo.isFile() ||
      currentInfo.nlink > 1 ||
      !sameFile(originalInfo, currentInfo)
    ) {
      throw new Error(`${filename}: 처리 중 원본이 변경되어 저장하지 않았습니다.`);
    }
    const current = await fs.readFile(filename);
    if (!original.equals(current)) {
      throw new Error(`${filename}: 처리 중 원본이 변경되어 저장하지 않았습니다.`);
    }
    await fs.rename(temporary, filename);
  } finally {
    if (handle) await handle.close();
    if (created) await fs.rm(temporary, { force: true });
  }
}

async function formatFile(filename, options) {
  const info = await fs.lstat(filename);
  if (!info.isFile() || info.isSymbolicLink())
    throw new Error(`${filename}: 일반 파일만 처리할 수 있습니다.`);
  if (options.write && info.nlink > 1)
    throw new Error(`${filename}: 하드링크 파일에는 저장할 수 없습니다.`);
  if (options.write && !(info.mode & 0o222))
    throw new Error(`${filename}: 읽기 전용 파일에는 저장할 수 없습니다.`);
  const bytes = await fs.readFile(filename);
  const source = decodeSource(bytes, filename);
  const output = await formatText(source, filename, options.overrides);
  if (source === output) return false;
  if (options.write) {
    await fs.access(filename, constants.W_OK);
    await writeSafely(filename, bytes, info, output);
    print(process.stdout, `정렬: ${filename}\n`);
  } else if (options.check) {
    print(process.stdout, `변경 필요: ${filename}\n`);
  } else {
    print(process.stdout, createTwoFilesPatch(filename, filename, source, output));
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const options = parseArguments(args);
  if (options.help || !args.length) {
    process.stdout.write(help);
    return 0;
  }
  if (options.version) {
    process.stdout.write('0.1.0\n');
    return 0;
  }
  if (options.list) {
    process.stdout.write(`${languageList}\n`);
    return 0;
  }
  if (options.init) {
    const config = {
      preset: 'google',
      languages: {
        javascript: { singleQuote: true, semi: true },
        python: { indentSize: 4 },
      },
    };
    await fs.writeFile(path.resolve('.fixfmt.json'), `${JSON.stringify(config, null, 2)}\n`, {
      flag: 'wx',
    });
    process.stdout.write('.fixfmt.json을 생성했습니다.\n');
    return 0;
  }
  if (options.stdinFilepath) {
    const filename = path.resolve(options.stdinFilepath);
    if (!supports(filename)) throw new Error(`${filename}: 지원하지 않는 파일 형식입니다.`);
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    const source = decodeSource(Buffer.concat(chunks), filename);
    process.stdout.write(await formatText(source, filename, options.overrides));
    return 0;
  }
  if (!options.paths.length) throw new Error('정렬할 파일 또는 폴더 경로를 지정하세요.');
  let changed = false;
  let failed = false;
  const fail = (message) => {
    failed = true;
    print(process.stderr, `오류: ${message}\n`);
  };
  const seen = new Set();
  for (const target of options.paths) {
    const absolute = path.resolve(target);
    let found = false;
    try {
      const rules = await ancestorRules(absolute);
      for await (const entry of walk(absolute, rules, true)) {
        // 읽기 오류를 보고한 대상에는 '처리할 파일 없음' 안내를 덧붙이지 않는다.
        found = true;
        if (entry instanceof Error) {
          fail(entry.message);
          continue;
        }
        const key = process.platform === 'win32' ? entry.toLowerCase() : entry;
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          changed = (await formatFile(entry, options)) || changed;
        } catch (error) {
          fail(error.message.includes(entry) ? error.message : `${entry}: ${error.message}`);
        }
      }
      if (!found) {
        print(
          process.stderr,
          `안내: ${absolute}: 처리할 파일이 없습니다(지원 형식 없음 또는 .gitignore·제외 폴더·가상 환경·잠금 파일·*.min.*·심볼릭 링크 규칙).\n`,
        );
      }
    } catch (error) {
      fail(error.message);
    }
  }
  return failed ? 2 : options.check && changed ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    print(process.stderr, `오류: ${error.message}\n`);
    process.exitCode = 2;
  });
