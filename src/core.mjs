import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { render } from './engines.mjs';

// 언어별 설정 키와 확장자 목록을 CLI와 편집기 빌드에서 함께 사용한다.
const languages = {
  javascript: 'js cjs mjs jsx',
  typescript: 'ts cts mts tsx',
  vue: 'vue',
  html: 'html htm',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  jsonc: 'jsonc',
  json5: 'json5',
  yaml: 'yaml yml',
  markdown: 'md markdown',
  mdx: 'mdx',
  graphql: 'graphql gql',
  xml: 'xml',
  python: 'py pyi pyw',
  java: 'java',
  c: 'c h',
  cpp: 'cpp cc cxx c++ hpp hh hxx inl',
  csharp: 'cs',
  objcpp: 'mm',
  protobuf: 'proto',
  go: 'go',
  rust: 'rs',
  kotlin: 'kt kts',
  swift: 'swift',
  ruby: 'rb',
  php: 'php',
  dart: 'dart',
  lua: 'lua',
  shell: 'sh bash',
  sql: 'sql',
  toml: 'toml',
  zig: 'zig',
};
const byExtension = new Map();
for (const [id, list] of Object.entries(languages)) {
  for (const ext of list.split(' ')) byExtension.set(ext, id);
}
export const extensions = [...byExtension.keys()];
export const languageList = Object.entries(languages)
  .map(([id, list]) => id.padEnd(14) + list)
  .join('\n');
const suffix = (filename) => extname(filename).slice(1).toLowerCase();
export const supports = (filename) => byExtension.has(suffix(filename));

const presets = {
  google: { lineWidth: 80, singleQuote: true },
  standard: { lineWidth: 100, singleQuote: false },
  readable: { indentSize: 4, lineWidth: 100, singleQuote: true, braceStyle: 'next-line' },
};
const validators = {
  indentSize: (n) => Number.isInteger(n) && n >= 1 && n <= 8,
  lineWidth: (n) => Number.isInteger(n) && n >= 40 && n <= 320,
  useTabs: (b) => typeof b === 'boolean',
  singleQuote: (b) => typeof b === 'boolean',
  semi: (b) => typeof b === 'boolean',
  braceStyle: (s) => ['same-line', 'next-line'].includes(s),
};
// clang-format이 이 구문을 여러 토큰으로 쪼개 공백을 넣으면 컴파일되지 않는 코드가 된다.
const fragileSyntax = { csharp: /"""|"u8\b/gi, java: /\bnon-sealed\b/g };
function validate(options, scope = '') {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error((scope || '설정') + ' 값은 JSON 객체여야 합니다.');
  }
  for (const [key, value] of Object.entries(options)) {
    if (!scope && key === 'languages') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('languages는 언어별 설정 객체여야 합니다.');
      }
      for (const [id, fields] of Object.entries(value)) {
        if (!Object.hasOwn(languages, id)) throw new Error('지원하지 않는 언어 설정 키 ' + id);
        validate(fields, 'languages.' + id + '.');
      }
    } else if (!scope && key === 'preset') {
      if (typeof value !== 'string' || !Object.hasOwn(presets, value)) {
        throw new Error('preset은 google, standard, readable 중 하나여야 합니다.');
      }
    } else if (!Object.hasOwn(validators, key) || !validators[key](value)) {
      throw new Error('설정 이름 또는 값이 잘못되었습니다. ' + scope + key);
    }
  }
}

async function findConfig(filename) {
  for (let dir = dirname(resolve(filename)); ; dir = dirname(dir)) {
    const path = join(dir, '.fixfmt.json');
    let raw;
    try {
      raw = await readFile(path, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      if (dir === dirname(dir)) return {};
      continue;
    }
    try {
      const config = JSON.parse(raw.replace(/^\uFEFF/, ''));
      validate(config);
      return config;
    } catch (err) {
      throw new Error(path + ' — ' + (err instanceof SyntaxError ? 'JSON 구문 오류' : err.message));
    }
  }
}

export async function formatText(source, filename, overrides = {}) {
  const ext = suffix(filename);
  const jsonWithComments =
    /^[jt]sconfig(?:\.[^.]+)*\.json$/i.test(basename(filename)) ||
    (basename(dirname(filename)) === '.vscode' && ext === 'json');
  const id = jsonWithComments ? 'jsonc' : byExtension.get(ext);
  if (!id) throw new Error('지원하지 않는 확장자입니다. ' + filename);
  if (source.includes('\0')) throw new Error('바이너리 입력을 처리할 수 없습니다.');
  validate(overrides);
  const config = await findConfig(filename);
  const preset = overrides.preset ?? config.preset ?? 'google';
  const options = {
    indentSize: ['python', 'rust', 'php', 'csharp', 'swift'].includes(id) ? 4 : 2,
    useTabs: false,
    semi: true,
    ...presets[preset],
    ...config,
    ...config.languages?.[id],
    ...overrides,
    preset,
  };
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const input = source.slice(bom.length);
  if (!input.trim()) return source;
  // 코드 뒤에 붙은 데이터는 공백 하나나 시작 위치가 달라져도 의미가 바뀔 수 있다.
  if (id === 'ruby' && /^__END__$/m.test(input)) {
    throw new Error('Ruby __END__ 이후의 데이터를 보호하기 위해 정렬하지 않습니다.');
  }
  if (id === 'php' && /\b__halt_compiler\b/i.test(input)) {
    throw new Error('PHP __halt_compiler 이후의 데이터를 보호하기 위해 정렬하지 않습니다.');
  }
  if (id === 'sql' && /'[ \t]*\r?\n\s*'/.test(input)) {
    throw new Error('SQL 문자열 사이의 줄바꿈을 보호하기 위해 정렬하지 않습니다.');
  }
  if (input.includes('\r\n') && /(?<!\r)\n/.test(input)) {
    throw new Error('LF와 CRLF가 섞여 있어 원본 보호를 위해 정렬하지 않습니다.');
  }
  // 단독 CR은 엔진마다 줄바꿈이나 문자열 데이터로 달리 해석해 값이 바뀔 수 있다.
  if (/\r(?!\n)/.test(input)) {
    throw new Error('단독 CR 줄바꿈이 있어 원본 보호를 위해 정렬하지 않습니다.');
  }
  const eol = input.match(/\r?\n/)?.[0] ?? '\n';
  const normalize = (s) => s.replaceAll('\r\n', '\n');
  let parser = id;
  const once = async (text) => {
    const result = await render(text, parser, ext, options);
    if (!result?.trim() || result.includes('\0'))
      throw new Error('엔진 출력이 비어 있거나 올바르지 않습니다.');
    const lf = normalize(result);
    // PHP 템플릿 끝의 공백과 개행은 실제 응답에 포함될 수 있다.
    if (id === 'php' && (text.includes('?>') || !text.includes('<?'))) {
      return lf.trimEnd() + text.slice(text.trimEnd().length);
    }
    return lf.endsWith('\n') ? lf : lf + '\n';
  };
  const original = normalize(input);
  let formatted;
  try {
    formatted = await once(original);
  } catch (error) {
    // 주석이 든 일반 .json은 주석을 보존하는 JSONC 방식으로 다시 정렬한다. 설정은 json 언어 설정을 그대로 쓴다.
    if (id !== 'json' || !/^Comment is not allowed in JSON/.test(error.message)) throw error;
    parser = 'jsonc';
    formatted = await once(original);
  }
  const fragile = fragileSyntax[id];
  if (fragile && original.match(fragile)?.length !== formatted.match(fragile)?.length) {
    throw new Error(
      'C# 원시 문자열·u8 문자열이나 Java non-sealed 구문이 손상되어 정렬하지 않습니다.',
    );
  }
  if (original !== formatted && (await once(formatted)) !== formatted) {
    throw new Error('반복 포맷 결과가 달라 변경을 중단했습니다.');
  }
  return bom + (eol === '\n' ? formatted : formatted.replaceAll('\n', eol));
}
