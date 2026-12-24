import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { extensions, formatText, languageList } from '../src/core.mjs';

const examples = {
  javascript: 'const answer={x:1}',
  typescript: 'const answer:number=42',
  vue: '<template><div   class="answer">hi</div></template>',
  html: '<div   id="answer">Hi</div>',
  css: 'div{color:red}',
  scss: '$x:red;div{color:$x}',
  less: '@x:red;div{color:@x}',
  json: '{"answer":42}',
  jsonc: '{/* 답 */"answer":42}',
  json5: '{answer:42}',
  yaml: 'answer:    42',
  markdown: '##   Hello',
  mdx: '#   Hello',
  graphql: 'query A{user{id name}}',
  xml: '<a    attr="1"   />',
  python: 'def answer(x):return x+42',
  java: 'class A{int answer(){return 42;}}',
  c: 'int answer(void){return 42;}',
  cpp: 'int answer(){return 42;}',
  csharp: 'class A{public int Answer(){return 42;}}',
  objcpp: 'int answer(){return 42;}',
  protobuf: 'message Answer{int32 value=1;}',
  go: 'package demo\nfunc answer()int{return 42}',
  rust: 'fn answer()->i32{42}',
  kotlin: 'fun answer():Int{return 42}',
  swift: 'func answer()->Int{return 42}',
  ruby: 'def answer(x)\nx+42\nend',
  php: '<?php function answer(){return 42;}',
  dart: 'int answer(){return 42;}',
  lua: 'function answer()return 42 end',
  shell: 'if true;then echo 42;fi',
  sql: 'select a,b from t where a=42;',
  toml: 'answer=42',
  zig: 'fn answer() i32 {return 42;}',
};
async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'fixfmt 한글 '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('전체 확장자에서 서식을 바꾸고 두 번째 결과는 동일하다', async (t) => {
  const dir = await workspace(t);
  const originalFiles = new Map();
  for (const row of languageList.split('\n')) {
    const [id, ...suffixes] = row.split(/\s+/);
    for (const ext of suffixes) {
      const path = join(dir, 'sample.' + ext);
      const input = examples[id];
      assert.ok(input, id);
      const expected = await formatText(input, path);
      assert.notEqual(expected.trim(), input, ext);
      assert.equal(await formatText(expected, path), expected, ext);
      originalFiles.set(path, expected);
      await writeFile(path, input);
    }
  }
  assert.equal(originalFiles.size, extensions.length);
  if (process.env.FIXFMT_TEST_EXE) {
    const exe = resolve(process.env.FIXFMT_TEST_EXE);
    const run = (arg) => spawnSync(exe, [arg, dir], { encoding: 'utf8', cwd: dir });
    const result = run('--write');
    assert.equal(result.status, 0, result.stderr);
    for (const [path, expected] of originalFiles)
      assert.equal(await readFile(path, 'utf8'), expected, path);
    const check = run('--check');
    assert.equal(check.status, 0, check.stderr + check.stdout);
  }
});

test('가장 가까운 설정과 언어별 설정을 우선하고 UTF-8 BOM과 CRLF를 유지한다', async (t) => {
  const dir = await workspace(t);
  await writeFile(join(dir, '.fixfmt.json'), '{"preset":"readable"}');
  const sub = join(dir, 'app');
  await mkdir(sub);
  const target = join(sub, 'test.JS');
  const input = '\uFEFFfunction f(){return "한글  한글"}\r\n';
  assert.equal(
    await formatText(input, target),
    "\uFEFFfunction f() {\r\n    return '한글  한글';\r\n}\r\n",
  );
  await writeFile(
    join(sub, '.fixfmt.json'),
    JSON.stringify({
      preset: 'standard',
      indentSize: 4,
      languages: { javascript: { indentSize: 2, semi: false } },
    }),
  );
  assert.equal(
    await formatText(input, target),
    '\uFEFFfunction f() {\r\n  return "한글  한글"\r\n}\r\n',
  );
  assert.match(await formatText(input, target, { preset: 'google' }), /return '/);
});

test('Java 중괄호 배치를 적용하고 JSX 및 TSX 주석을 보존한다', async (t) => {
  const dir = await workspace(t);
  const result = await formatText('class A{int f(){return 1;}}', join(dir, 'A.java'), {
    preset: 'readable',
  });
  assert.match(result, /class A\n\{\n    int f\(\)\n    \{/);
  for (const ext of ['jsx', 'tsx']) {
    const code = '// 제목\nconst Hello=()=> <b>안녕</b>';
    assert.match(
      await formatText(code, join(dir, 'A.' + ext)),
      /\/\/ 제목\nconst Hello = \(\) => <b>안녕<\/b>;/,
    );
  }
});

test('Vue 내부의 TypeScript와 주석이 있는 프로젝트 설정을 처리한다', async (t) => {
  const dir = await workspace(t);
  const vue = '<script setup lang="ts">const n:number=42</script>';
  assert.match(await formatText(vue, join(dir, 'App.vue')), /const n: number = 42;/);
  const json = '{\n// 주석\n"strict":true,\n}';
  for (const name of ['tsconfig.app.json', '.vscode/settings.json', 'devcontainer.json']) {
    assert.match(await formatText(json, join(dir, name)), /\/\/ 주석\n  "strict": true\n/);
  }
  // 이름으로 JSONC를 알 수 없는 .json은 주석이 있어도 json 언어 설정을 따른다.
  const sub = join(dir, 'json4');
  await mkdir(sub);
  await writeFile(join(sub, '.fixfmt.json'), '{"languages":{"json":{"indentSize":4}}}');
  assert.match(await formatText(json, join(sub, 'a.json')), /\/\/ 주석\n    "strict": true\n/);
  assert.equal(await formatText('{"a":1}', join(dir, 'plain.json')), '{\n  "a": 1\n}\n');
});

test('clang-format이 깨뜨리는 C#·Java 구문은 거부하고 같은 문자가 보존되면 정렬한다', async (t) => {
  const dir = await workspace(t);
  for (const [name, code] of [
    ['raw.cs', 'class A{string s="""x  "q"  y""";}'],
    ['interpolated.cs', 'class A{string s=$$"""{{a}}  x""";}'],
    ['utf8.cs', 'class A{var s="a"u8;}'],
    ['Sealed.java', 'sealed interface S permits A{}\nnon-sealed class A implements S{}'],
  ]) {
    await assert.rejects(formatText(code, join(dir, name)), /손상/, name);
  }
  const verbatim = await formatText(
    'class A{string s=@"say ""hi""";string u="u8";}',
    join(dir, 'ok.cs'),
  );
  assert.match(verbatim, /@"say ""hi"""/);
  assert.match(verbatim, /"u8"/);
});

test('PHP 닫는 태그 뒤의 출력에 공백과 개행을 더하거나 빼지 않는다', async (t) => {
  const dir = await workspace(t);
  for (const tail of ['안녕', '안녕   ', '안녕\n\n', '   ', '']) {
    const source = '<?php echo 1;?>' + tail;
    const result = await formatText(source, join(dir, 'page.php'));
    assert.ok(result.endsWith('?>' + tail), JSON.stringify(result));
  }
});

test('잘못된 설정과 지원하지 않는 확장자는 거부한다', async (t) => {
  const dir = await workspace(t);
  await assert.rejects(formatText('x', join(dir, 'x.txt')), /지원하지 않는/);
  for (const raw of [
    '{',
    '[]',
    '{"preset":"toString"}',
    '{"indentSize":0}',
    '{"lineWidth":"80"}',
    '{"semi":1}',
    '{"languages":{"javscript":{}}}',
    '{"languages":{"java":{"unknown":true}}}',
  ]) {
    await writeFile(join(dir, '.fixfmt.json'), raw);
    await assert.rejects(formatText('x', join(dir, 'x.js')), /\.fixfmt\.json/);
  }
});
