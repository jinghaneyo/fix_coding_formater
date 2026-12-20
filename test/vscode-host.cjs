const assert = require('node:assert/strict');
const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

exports.run = async function () {
  const extension = vscode.extensions.getExtension('local.fixfmt');
  assert.ok(extension);
  await extension.activate();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fixfmt-host-'));
  try {
    await fs.writeFile(path.join(dir, '.fixfmt.json'), '{"indentSize":3}');
    const file = path.join(dir, '문서.PY');
    await fs.writeFile(file, 'def f(x):return x+1\n');
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const edits = await vscode.commands.executeCommand(
      'vscode.executeFormatDocumentProvider',
      document.uri,
      { tabSize: 2, insertSpaces: true },
    );
    assert.ok(edits?.length, 'Python 서식 제공자 결과 없음');
    const edit = new vscode.WorkspaceEdit();
    edit.set(document.uri, edits);
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.equal(document.getText().replaceAll('\r\n', '\n'), 'def f(x):\n   return x + 1\n');
    assert.equal(await fs.readFile(file, 'utf8'), 'def f(x):return x+1\n');
    await document.save();
    console.log('FixFmt 편집기 통합 시험 통과');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
};
