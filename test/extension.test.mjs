import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../vscode/extension.cjs', import.meta.url), 'utf8');

function setup(spawnImplementation) {
  const calls = [];
  const errors = [];
  const children = [];
  const cancellationListeners = new Set();
  const timers = new Set();
  const token = {
    isCancellationRequested: false,
    onCancellationRequested(listener) {
      cancellationListeners.add(listener);
      return { dispose: () => cancellationListeners.delete(listener) };
    },
  };
  let registration;
  const fakeSpawn = (...args) => {
    calls.push(args);
    if (spawnImplementation) return spawnImplementation(...args);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.input = '';
    child.stdin = new Writable({
      write(chunk, _encoding, callback) {
        child.input += chunk.toString('utf8');
        callback();
      },
    });
    child.kill = () => {
      child.killed = true;
      return true;
    };
    children.push(child);
    return child;
  };
  const vscode = {
    languages: {
      registerDocumentFormattingEditProvider(selector, provider) {
        registration = { selector, provider, disposed: false };
        return {
          dispose: () => {
            registration.disposed = true;
          },
        };
      },
    },
    Range: class Range {
      constructor(start, end) {
        this.start = start;
        this.end = end;
      }
    },
    TextEdit: { replace: (range, newText) => ({ range, newText }) },
    window: {
      showErrorMessage: (message) => {
        errors.push(message);
        return Promise.resolve();
      },
    },
  };
  const sandbox = {
    module: { exports: {} },
    require(name) {
      if (name === 'vscode') return vscode;
      if (name === 'node:path') return path;
      if (name === 'node:child_process') return { spawn: fakeSpawn };
      if (name === './extensions.json') return ['js', 'ts', 'py'];
      throw new Error(`예상하지 못한 모듈: ${name}`);
    },
    setTimeout(callback, milliseconds) {
      const timer = { callback, milliseconds };
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer) => timers.delete(timer),
  };
  vm.runInNewContext(source, sandbox, { filename: 'extension.cjs' });
  const context = {
    subscriptions: [],
    asAbsolutePath: (relative) => path.resolve('vscode', relative),
  };
  sandbox.module.exports.activate(context);
  return {
    calls,
    children,
    errors,
    token,
    timers,
    context,
    get registration() {
      return registration;
    },
    format: (document) => registration.provider.provideDocumentFormattingEdits(document, {}, token),
    cancel() {
      token.isCancellationRequested = true;
      for (const listener of cancellationListeners) listener();
    },
    listenerCount: () => cancellationListeners.size,
  };
}

function document(text = 'const 답=1', filePath = path.resolve('작업 폴더', 'hello.JS')) {
  return {
    uri: { scheme: 'file', fsPath: filePath },
    version: 1,
    isClosed: false,
    getText: () => text,
    positionAt: (offset) => ({ line: 0, character: offset }),
  };
}

function close(child, output, code = 0, stderr = '') {
  child.stdout.end(output);
  child.stderr.end(stderr);
  child.emit('close', code, null);
}

test('확장자 선택기와 고정 실행 경로를 등록하고 편집 중 UTF-8 텍스트를 전달한다', async () => {
  const harness = setup();
  const doc = document();
  const result = harness.format(doc);
  const child = harness.children[0];
  assert.equal(harness.registration.selector[0].scheme, 'file');
  assert.equal(harness.registration.selector[0].pattern, '**/*.[jJ][sS]');
  const [executable, args, options] = harness.calls[0];
  assert.equal(executable, path.resolve('vscode', 'bin', 'fixfmt.exe'));
  assert.deepEqual(Array.from(args), ['--stdin-filepath', doc.uri.fsPath]);
  assert.equal(options.shell, false);
  assert.equal(options.windowsHide, true);
  assert.equal(options.cwd, path.dirname(doc.uri.fsPath));
  assert.equal(child.input, doc.getText());
  const output = 'const 답 = 1;\n';
  const bytes = Buffer.from(output);
  child.stdout.write(bytes.subarray(0, 7));
  close(child, bytes.subarray(7));
  const edits = await result;
  assert.equal(edits.length, 1);
  assert.equal(edits[0].newText, output);
  assert.equal(edits[0].range.start.character, 0);
  assert.equal(edits[0].range.end.character, doc.getText().length);
  assert.equal(harness.listenerCount(), 0);
  assert.equal(harness.timers.size, 0);
});

test('동일 텍스트, 문서 버전 변경, 닫힌 문서에는 편집을 반환하지 않는다', async () => {
  for (const state of ['same', 'changed', 'closed']) {
    const harness = setup();
    const doc = document();
    const result = harness.format(doc);
    if (state === 'changed') doc.version += 1;
    if (state === 'closed') doc.isClosed = true;
    close(harness.children[0], state === 'same' ? doc.getText() : '새 내용\n');
    assert.equal((await result).length, 0);
    assert.equal(harness.errors.length, 0);
  }
});

test('지원하지 않는 확장자, file 이외의 URI, 상대 경로 및 사전 취소는 실행하지 않는다', async () => {
  for (const state of ['extension', 'scheme', 'relative', 'cancelled']) {
    const harness = setup();
    const doc = document();
    if (state === 'extension') doc.uri.fsPath = path.resolve('file.unknown');
    if (state === 'scheme') doc.uri.scheme = 'untitled';
    if (state === 'relative') doc.uri.fsPath = 'relative.js';
    if (state === 'cancelled') harness.cancel();
    assert.equal((await harness.format(doc)).length, 0);
    assert.equal(harness.calls.length, 0);
  }
});

test('종료 코드 2의 stderr 오류를 표시하고 편집을 반환하지 않는다', async () => {
  const harness = setup();
  const result = harness.format(document());
  close(harness.children[0], '부분 출력', 2, '구문 오류: 1행\n');
  assert.equal((await result).length, 0);
  assert.deepEqual(harness.errors, ['FixFmt: 구문 오류: 1행']);
});

test('오류 알림에 섞인 파일 내용이 실행 가능한 명령 링크가 되지 않는다', async () => {
  const harness = setup();
  const result = harness.format(document());
  const frame = '> 1 | x [자세히](command:workbench.action.terminal.sendSequence?%7B%7D)\n';
  close(harness.children[0], '', 2, frame);
  assert.equal((await result).length, 0);
  assert.equal(harness.errors.length, 1);
  // VS Code 알림이 링크를 인식하는 정규식이다.
  assert.doesNotMatch(harness.errors[0], /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)/i);
});

test('비정상 종료와 프로세스 실행 오류를 처리한다', async () => {
  for (const state of ['exit', 'signal', 'error', 'throw', 'stdin']) {
    const harness = setup(
      state === 'throw'
        ? () => {
            throw new Error('ENOENT');
          }
        : undefined,
    );
    const result = harness.format(document());
    const child = harness.children[0];
    if (state === 'exit') close(child, '', 1);
    if (state === 'signal') child.emit('close', null, 'SIGTERM');
    if (state === 'error') child.emit('error', new Error('ENOENT'));
    if (state === 'stdin') {
      child.stdin.emit('error', new Error('EPIPE'));
      close(child, '부분 출력');
    }
    assert.equal((await result).length, 0);
    assert.equal(harness.errors.length, 1);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.listenerCount(), 0);
  }
});

test('실행 중 취소는 프로세스를 중단하고 오류 알림 없이 끝난다', async () => {
  const harness = setup();
  const result = harness.format(document());
  harness.cancel();
  assert.equal((await result).length, 0);
  assert.equal(harness.children[0].killed, true);
  assert.equal(harness.errors.length, 0);
  close(harness.children[0], '늦은 결과', 2, '늦은 오류');
  assert.equal(harness.errors.length, 0);
});

test('30초 제한과 확장 종료는 프로세스를 중단한다', async () => {
  for (const state of ['timeout', 'dispose']) {
    const harness = setup();
    const result = harness.format(document());
    if (state === 'timeout') {
      const [timer] = harness.timers;
      assert.equal(timer.milliseconds, 30_000);
      timer.callback();
    } else {
      for (const subscription of harness.context.subscriptions) subscription.dispose();
      assert.equal(harness.registration.disposed, true);
    }
    assert.equal((await result).length, 0);
    assert.equal(harness.children[0].killed, true);
    assert.equal(harness.errors.length, state === 'timeout' ? 1 : 0);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.listenerCount(), 0);
  }
});

test(
  '실제 exe로 저장 전 텍스트를 정렬하고 디스크 파일을 보존한다',
  {
    skip: process.env.FIXFMT_TEST_EXE ? false : 'FIXFMT_TEST_EXE 미지정: API 대역 시험만 실행',
  },
  async () => {
    const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'fixfmt-extension-'));
    try {
      const filePath = path.join(temporaryDirectory, 'sample.js');
      const diskText = 'const disk=0';
      await writeFile(filePath, diskText, 'utf8');
      await writeFile(
        path.join(temporaryDirectory, '.fixfmt.json'),
        JSON.stringify({ preset: 'google', semi: true }),
        'utf8',
      );
      const harness = setup((_executable, args, options) =>
        spawn(path.resolve(process.env.FIXFMT_TEST_EXE), args, options),
      );
      const edits = await harness.format(document('const answer=42', filePath));
      assert.deepEqual(harness.errors, []);
      assert.equal(edits.length, 1);
      assert.match(edits[0].newText, /const answer = 42;/);
      assert.equal(await readFile(filePath, 'utf8'), diskText);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  },
);
