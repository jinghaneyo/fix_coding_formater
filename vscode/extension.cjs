'use strict';

const vscode = require('vscode');
const path = require('node:path');
const { spawn } = require('node:child_process');
const extensions = require('./extensions.json');

const TIMEOUT_MS = 30_000;
const supportedExtensions = new Set(extensions.map((extension) => extension.toLowerCase()));

function runFormatter(executable, filePath, text, token, running) {
  return new Promise((resolve, reject) => {
    let child;
    let timer;
    let cancellation;
    let settled = false;
    let stdout = '';
    let stderr = '';
    let inputError;

    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cancellation?.dispose();
      running.delete(stop);
      if (error) reject(error);
      else resolve(result);
    }

    function stop(error) {
      if (settled) return;
      finish(error, null);
      try {
        child?.kill();
      } catch {
        // 이미 종료된 프로세스는 다시 중단할 필요가 없다.
      }
    }

    try {
      child = spawn(executable, ['--stdin-filepath', filePath], {
        cwd: path.dirname(filePath),
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish(new Error(`FixFmt 실행 실패: ${error.message}`));
      return;
    }

    running.add(stop);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (!settled) stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      if (!settled) stderr += chunk;
    });
    child.on('error', (error) => stop(new Error(`FixFmt 실행 실패: ${error.message}`)));
    child.stdin.on('error', (error) => {
      inputError = error;
    });
    child.on('close', (code, signal) => {
      if (code !== 0) {
        finish(new Error(stderr.trim() || `FixFmt 종료 오류: ${signal || code}`));
      } else if (inputError) {
        finish(new Error(`FixFmt 입력 전송 실패: ${inputError.message}`));
      } else {
        finish(null, stdout);
      }
    });
    timer = setTimeout(
      () => stop(new Error('FixFmt 서식 지정 시간이 30초를 초과했습니다.')),
      TIMEOUT_MS,
    );
    cancellation = token.onCancellationRequested(() => stop());
    if (token.isCancellationRequested) {
      stop();
      return;
    }
    child.stdin.end(text, 'utf8');
  });
}

function activate(context) {
  const executable = context.asAbsolutePath(path.join('bin', 'fixfmt.exe'));
  const running = new Set();
  const selector = extensions.map((extension) => ({
    scheme: 'file',
    pattern: `**/*.${extension.replace(/[a-z]/gi, (letter) => `[${letter.toLowerCase()}${letter.toUpperCase()}]`)}`,
  }));
  const provider = {
    async provideDocumentFormattingEdits(document, _options, token) {
      const filePath = document.uri.fsPath;
      const extension = path.extname(filePath).slice(1).toLowerCase();
      if (
        document.uri.scheme !== 'file' ||
        !path.isAbsolute(filePath) ||
        !supportedExtensions.has(extension) ||
        token.isCancellationRequested
      )
        return [];

      const version = document.version;
      const original = document.getText();
      try {
        const formatted = await runFormatter(executable, filePath, original, token, running);
        if (
          formatted === null ||
          token.isCancellationRequested ||
          document.isClosed ||
          document.version !== version ||
          formatted === original
        )
          return [];
        const range = new vscode.Range(
          document.positionAt(0),
          document.positionAt(original.length),
        );
        return [vscode.TextEdit.replace(range, formatted)];
      } catch (error) {
        if (!token.isCancellationRequested) {
          // 알림은 [글자](command:…)를 클릭 시 실행되는 링크로 그린다. 파일 내용이 섞인 오류문에서 링크 문법을 끊는다.
          void vscode.window.showErrorMessage(`FixFmt: ${error.message.replaceAll('](', '] (')}`);
        }
        return [];
      }
    },
  };
  context.subscriptions.push(
    vscode.languages.registerDocumentFormattingEditProvider(selector, provider),
    {
      dispose: () => {
        for (const stop of running) stop();
      },
    },
  );
}

module.exports = { activate };
