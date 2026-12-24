import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const unformatted = 'const answer={value:42,text:"hello"};\n';

async function workspace(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fixfmt-cli-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function run(directory, args = [], input) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: directory,
    input,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  return result;
}

test('미리보기와 검사는 원본을 보존하고 쓰기 후 검사는 통과한다', async (t) => {
  const directory = await workspace(t);
  const filename = path.join(directory, 'sample.js');
  await fs.writeFile(filename, unformatted);
  const preview = run(directory, ['sample.js']);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /@@/);
  assert.equal(await fs.readFile(filename, 'utf8'), unformatted);
  const check = run(directory, ['--check', 'sample.js']);
  assert.equal(check.status, 1, check.stderr);
  assert.equal(await fs.readFile(filename, 'utf8'), unformatted);
  const write = run(directory, ['--write', 'sample.js']);
  assert.equal(write.status, 0, write.stderr);
  const formatted = await fs.readFile(filename, 'utf8');
  assert.notEqual(formatted, unformatted);
  assert.equal(run(directory, ['--check', 'sample.js']).status, 0);
  assert.deepEqual((await fs.readdir(directory)).sort(), ['sample.js']);
});

test('폴더 순회는 gitignore, 중첩 gitignore, 생성물과 잠금 파일을 제외한다', async (t) => {
  const directory = await workspace(t);
  const ignored = [
    'ignored.js',
    'nested/skip.js',
    'node_modules/dependency.js',
    'dist/output.js',
    '.venv/example.js',
    'small.min.js',
    'package-lock.json',
    '.fixfmt.json',
  ];
  for (const relative of [...ignored, 'keep.js', 'nested/keep.js']) {
    await fs.mkdir(path.dirname(path.join(directory, relative)), { recursive: true });
    await fs.writeFile(path.join(directory, relative), unformatted);
  }
  await fs.writeFile(path.join(directory, '.gitignore'), 'ignored.js\n');
  await fs.writeFile(path.join(directory, 'nested', '.gitignore'), 'skip.js\n');
  // 정렬 설정 자체가 유효해야 제외 대상 검증과 독립적으로 순회할 수 있다.
  await fs.writeFile(path.join(directory, '.fixfmt.json'), '{"preset":"google"}\n');
  const excludedBefore = await Promise.all(
    ignored.map((relative) => fs.readFile(path.join(directory, relative))),
  );
  const result = run(directory, ['--write', '.']);
  assert.equal(result.status, 0, result.stderr);
  for (const [index, relative] of ignored.entries()) {
    assert.deepEqual(await fs.readFile(path.join(directory, relative)), excludedBefore[index]);
  }
  assert.notEqual(await fs.readFile(path.join(directory, 'keep.js'), 'utf8'), unformatted);
  assert.notEqual(
    await fs.readFile(path.join(directory, 'nested', 'keep.js'), 'utf8'),
    unformatted,
  );
});

test('직접 지정한 build 폴더와 min.js는 검사하고 node_modules는 직접 지정해도 건너뛴다', async (t) => {
  const root = path.join(await workspace(t), 'build');
  await fs.mkdir(path.join(root, 'node_modules'), { recursive: true });
  for (const name of ['min.js', 'lib.min.js', 'node_modules/dep.js']) {
    await fs.writeFile(path.join(root, name), unformatted);
  }
  const result = run(root, ['--check', '.']);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /[\\/]min\.js$/m);
  assert.doesNotMatch(result.stdout, /lib\.min\.js|dep\.js/);
  const dependencies = run(root, ['--check', 'node_modules']);
  assert.equal(dependencies.status, 0, dependencies.stderr);
  assert.equal(dependencies.stdout, '');
  assert.match(dependencies.stderr, /처리할 파일이 없습니다/);
});

test('상위 .gitignore는 저장소 루트까지만 읽고 저장소 밖에서는 계속 적용한다', async (t) => {
  const outer = await workspace(t);
  const repo = path.join(outer, 'repo');
  await fs.mkdir(path.join(repo, '.git'), { recursive: true });
  await fs.mkdir(path.join(repo, 'src', 'gen'), { recursive: true });
  await fs.mkdir(path.join(outer, 'other'));
  await fs.writeFile(path.join(outer, '.gitignore'), '*.js\n');
  await fs.writeFile(path.join(repo, '.gitignore'), 'src/skip.js\nsrc/gen/\n');
  for (const relative of [
    'repo/src/app.js',
    'repo/src/skip.js',
    'repo/src/gen/out.js',
    'other/x.js',
  ]) {
    await fs.writeFile(path.join(outer, relative), unformatted);
  }
  for (const target of ['.', 'src', 'src/app.js']) {
    const result = run(repo, ['--check', target]);
    assert.equal(result.status, 1, target + result.stderr);
    assert.match(result.stdout, /app\.js/, target);
    assert.doesNotMatch(result.stdout, /skip\.js|out\.js/, target);
  }
  for (const [cwd, target] of [
    [repo, 'src/skip.js'],
    [repo, 'src/gen'],
    [outer, 'other'],
    [outer, 'other/x.js'],
  ]) {
    const result = run(cwd, ['--check', target]);
    assert.equal(result.status, 0, target + result.stderr);
    assert.equal(result.stdout, '', target);
  }
});

test('env·venv 폴더는 가상 환경 표식이 있을 때만 건너뛴다', async (t) => {
  const directory = await workspace(t);
  const files = {
    'src/env/config.js': unformatted,
    'env/pyvenv.cfg': 'home = C:\\Python\n',
    'env/Lib/site.js': unformatted,
    'venv/conda-meta/history': '',
    'venv/tool.js': unformatted,
  };
  for (const [relative, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(directory, relative)), { recursive: true });
    await fs.writeFile(path.join(directory, relative), content);
  }
  const result = run(directory, ['--check', '.']);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /config\.js/);
  assert.doesNotMatch(result.stdout, /site\.js|tool\.js/);
  const explicit = run(directory, ['--check', 'env']);
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.equal(explicit.stdout, '');
});

test(
  '하위 폴더를 읽지 못해도 나머지 파일을 처리하고 오류를 보고한다',
  { skip: process.platform !== 'win32' && 'Windows ACL로 읽기 거부를 재현한다' },
  async (t) => {
    const directory = await workspace(t);
    // a-only가 b.js보다 먼저 순회되어야 오류 뒤에도 계속 처리하는지 확인할 수 있다.
    const locked = path.join(directory, 'a-only', 'locked');
    await fs.mkdir(locked, { recursive: true });
    await fs.writeFile(path.join(locked, 'inner.js'), unformatted);
    await fs.writeFile(path.join(directory, 'b.js'), unformatted);
    // Everyone(S-1-1-0)의 폴더 목록 읽기를 거부한다. 정리 전에 반드시 되돌려야 삭제할 수 있다.
    const icacls = (...args) => spawnSync('icacls', [locked, ...args], { windowsHide: true });
    assert.equal(icacls('/deny', '*S-1-1-0:(RD)').status, 0);
    try {
      const result = run(directory, ['--check', '.']);
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /locked/);
      assert.match(result.stdout, /b\.js/);
      const onlyLocked = run(directory, ['--check', 'a-only']);
      assert.equal(onlyLocked.status, 2, onlyLocked.stderr);
      assert.doesNotMatch(onlyLocked.stderr, /처리할 파일이 없습니다/);
    } finally {
      icacls('/remove:d', '*S-1-1-0');
    }
  },
);

test('stdin은 전달한 경로의 파일을 읽지 않고 정렬 결과만 반환한다', async (t) => {
  const directory = await workspace(t);
  const filename = path.join(directory, 'missing.js');
  const result = run(directory, ['--stdin-filepath', filename], unformatted);
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(result.stdout, unformatted);
  assert.match(result.stdout, /answer/);
  await assert.rejects(fs.stat(filename), { code: 'ENOENT' });
  const second = run(directory, ['--stdin-filepath', filename], result.stdout);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.stdout, result.stdout);
});

test('잘못된 UTF-8, NUL, 구문 오류는 오류를 반환하고 원본을 보존한다', async (t) => {
  const directory = await workspace(t);
  const samples = new Map([
    ['invalid-utf8.js', Buffer.from([0x63, 0xff, 0xfe])],
    ['nul.js', Buffer.from('const value=1;\0\n')],
    ['syntax.js', Buffer.from('const = ;\n')],
  ]);
  for (const [name, bytes] of samples) {
    await fs.writeFile(path.join(directory, name), bytes);
    const result = run(directory, ['--write', name]);
    assert.equal(result.status, 2, name);
    assert.notEqual(result.stderr, '');
    assert.deepEqual(await fs.readFile(path.join(directory, name)), bytes);
  }
  assert.equal(run(directory, ['--stdin-filepath', 'input.js'], Buffer.from([0xff])).status, 2);
});

test('데이터를 포함하는 구문과 혼합 줄바꿈은 쓰기 시 원본 바이트를 보존한다', async (t) => {
  const directory = await workspace(t);
  const samples = {
    'data.rb': 'puts DATA.read.bytesize\n__END__\nabc',
    'data.php': '<?php __halt_compiler();DATA',
    'concat.sql': "SELECT 'abc'\r\n  'def';",
    'mixed.php': '<?php echo 1;?>\r\na\nb',
    'lone-cr.php': '<?php\n$a = <<<EOT\nx\ry\nEOT;\n',
  };
  for (const [name, input] of Object.entries(samples)) {
    const file = path.join(directory, name);
    await fs.writeFile(file, input);
    const result = run(directory, ['--write', name]);
    assert.equal(result.status, 2, name);
    assert.deepEqual(await fs.readFile(file), Buffer.from(input));
  }
});

test('미리보기 diff와 오류문은 파일 속 제어 문자를 글자로 바꿔 출력한다', async (t) => {
  const directory = await workspace(t);
  await fs.writeFile(path.join(directory, 'escape.js'), 'const a="\x1b[2J\x9b";\n');
  await fs.writeFile(path.join(directory, 'broken.js'), 'const = "\x1b[2J";\n');
  const result = run(directory, ['escape.js', 'broken.js']);
  assert.equal(result.status, 2, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /[\x1b\x9b]/);
  assert.match(result.stdout, /\\x1b\[2J\\x9b/);
  assert.match(result.stderr, /\\x1b\[2J/);
});

test(
  '쓰기 후에도 인터넷에서 받은 파일 표시를 유지한다',
  { skip: process.platform !== 'win32' && 'NTFS 대체 데이터 스트림을 사용한다' },
  async (t) => {
    const directory = await workspace(t);
    const filename = path.join(directory, 'download.js');
    const zone = '[ZoneTransfer]\r\nZoneId=3\r\n';
    await fs.writeFile(filename, unformatted);
    await fs.writeFile(`${filename}:Zone.Identifier`, zone);
    const result = run(directory, ['--write', 'download.js']);
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(await fs.readFile(filename, 'utf8'), unformatted);
    assert.equal(await fs.readFile(`${filename}:Zone.Identifier`, 'utf8'), zone);
  },
);

test('도움말, 버전, 목록, 설정 생성과 잘못된 옵션을 처리한다', async (t) => {
  const directory = await workspace(t);
  assert.match(run(directory).stdout, /사용법/);
  assert.equal(run(directory, ['--version']).stdout.trim(), '0.1.0');
  const list = run(directory, ['--list']);
  assert.equal(list.status, 0, list.stderr);
  assert.notEqual(list.stdout.trim(), '');
  assert.equal(run(directory, ['--init']).status, 0);
  const configFile = path.join(directory, '.fixfmt.json');
  const initial = await fs.readFile(configFile, 'utf8');
  assert.deepEqual(JSON.parse(initial), {
    preset: 'google',
    languages: {
      javascript: { singleQuote: true, semi: true },
      python: { indentSize: 4 },
    },
  });
  assert.equal(run(directory, ['--init']).status, 2);
  assert.equal(await fs.readFile(configFile, 'utf8'), initial);
  for (const args of [
    ['--write'],
    ['--check'],
    ['--unknown'],
    ['--preset'],
    ['--preset', 'unknown', '.'],
    ['--check', '--write', '.'],
    ['--stdin-filepath', 'input.js', '--write'],
    ['missing.js'],
  ]) {
    assert.equal(run(directory, args).status, 2, JSON.stringify(args));
  }
});

test('명시적 preset을 전달하고 여러 파일을 중복 없이 처리한다', async (t) => {
  const directory = await workspace(t);
  await fs.writeFile(path.join(directory, 'first.js'), unformatted);
  await fs.writeFile(path.join(directory, 'second.js'), unformatted);
  const result = run(directory, [
    '--write',
    '--preset',
    'standard',
    'first.js',
    'second.js',
    'first.js',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split('\n').length, 2);
  const first = await fs.readFile(path.join(directory, 'first.js'), 'utf8');
  assert.notEqual(first, unformatted);
  assert.equal(
    run(directory, ['--check', '--preset', 'standard', 'first.js', 'second.js']).status,
    0,
  );
});

test('하드링크 쓰기를 거부하고 심링크를 건너뛴다', async (t) => {
  const directory = await workspace(t);
  const source = path.join(directory, 'source.js');
  const hardlink = path.join(directory, 'hardlink.js');
  await fs.writeFile(source, unformatted);
  await fs.link(source, hardlink);
  const result = run(directory, ['--write', 'hardlink.js']);
  assert.equal(result.status, 2, result.stderr);
  assert.equal(await fs.readFile(source, 'utf8'), unformatted);
  assert.equal(await fs.readFile(hardlink, 'utf8'), unformatted);
  const symlink = path.join(directory, 'symlink.js');
  try {
    await fs.symlink(source, symlink, 'file');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.diagnostic('Windows 심링크 생성 권한이 없어 심링크 부분은 생략했습니다.');
      return;
    }
    throw error;
  }
  assert.equal(run(directory, ['--write', 'symlink.js']).status, 0);
  assert.equal(await fs.readFile(source, 'utf8'), unformatted);
});
