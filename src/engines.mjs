// 각 엔진은 실제 사용 시에만 불러온다. 입력 파일 경로로 외부 플러그인을 찾지 않는다.
export async function render(text, id, ext, options) {
  const { preset, indentSize, lineWidth, useTabs, singleQuote, semi, braceStyle } = options;
  const path = 'source.' + ext;
  const layout = {
    indent_style: useTabs ? 'tab' : 'space',
    indent_width: indentSize,
    line_width: lineWidth,
  };
  switch (id) {
    case 'c':
    case 'cpp':
    case 'java':
    case 'csharp':
    case 'objcpp':
    case 'protobuf': {
      const style = {
        BasedOnStyle: preset === 'google' ? 'Google' : id === 'csharp' ? 'Microsoft' : 'LLVM',
        IndentWidth: indentSize,
        TabWidth: indentSize,
        ColumnLimit: lineWidth,
        UseTab: useTabs ? 'ForIndentation' : 'Never',
        SortIncludes: 'Never',
        SortUsingDeclarations: 'Never',
        BreakStringLiterals: false,
      };
      if (braceStyle) {
        style.BreakBeforeBraces = braceStyle === 'next-line' ? 'Allman' : 'Attach';
        style.AllowShortFunctionsOnASingleLine = 'None';
        style.AllowShortIfStatementsOnASingleLine = 'Never';
      }
      return (await import('@wasm-fmt/clang-format')).format(text, path, JSON.stringify(style));
    }
    case 'python':
      return (await import('@wasm-fmt/ruff_fmt')).format(text, path, {
        ...layout,
        quote_style: singleQuote ? 'single' : 'double',
      });
    case 'go':
      return (await import('@wasm-fmt/gofmt')).format(text, path);
    case 'rust':
      return (await import('@scalar/rust-fmt')).format(text, {
        maxWidth: lineWidth,
        tabSpaces: indentSize,
        hardTabs: useTabs,
        edition: '2024',
        reorderImports: false,
        reorderModules: false,
      });
    case 'ruby':
      return (await import('@scalar/ruby-fmt')).format(text, { printWidth: lineWidth });
    case 'kotlin':
      return (await import('@scalar/kotlin-fmt')).format(text, {
        style: preset === 'google' ? 'google' : 'kotlinlang',
        maxWidth: lineWidth,
        blockIndent: indentSize,
        removeUnusedImports: false,
      });
    case 'swift':
      return (await import('@scalar/swift-fmt')).format(text, {
        lineLength: lineWidth,
        indentation: useTabs ? { tabs: 1 } : { spaces: indentSize },
        tabWidth: indentSize,
        rules: { OrderedImports: false },
      });
    case 'php':
      return (await import('@wasm-fmt/mago_fmt')).format(text, path, {
        'print-width': lineWidth,
        'tab-width': indentSize,
        'use-tabs': useTabs,
        'single-quote': singleQuote,
        'sort-uses': false,
        'sort-class-methods': false,
        'remove-trailing-close-tag': false,
        ...(braceStyle && {
          'classlike-brace-style': braceStyle,
          'function-brace-style': braceStyle,
          'method-brace-style': braceStyle,
          'control-brace-style': braceStyle,
        }),
      });
    case 'dart':
      return (await import('@wasm-fmt/dart_fmt')).format(text, path, { line_width: lineWidth });
    case 'lua':
      return (await import('@wasm-fmt/lua_fmt')).format(text, {
        ...layout,
        quote_style: singleQuote ? 'AutoPreferSingle' : 'AutoPreferDouble',
      });
    case 'shell':
      return (await import('@wasm-fmt/shfmt')).format(text, path, {
        indent: useTabs ? 0 : indentSize,
      });
    case 'sql':
      return (await import('sql-formatter')).format(text, { tabWidth: indentSize, useTabs });
    case 'toml':
      return (await import('@wasm-fmt/taplo_fmt')).format(text, path, {
        column_width: lineWidth,
        indent_string: useTabs ? '\t' : ' '.repeat(indentSize),
      });
    case 'zig':
      return (await import('@wasm-fmt/zig_fmt')).format(text, path);
    default: {
      const parser = { javascript: 'babel', json: 'json-stringify' }[id] ?? id;
      const plugins = id === 'xml' ? [(await import('@prettier/plugin-xml')).default] : [];
      return (await import('prettier')).format(text, {
        parser,
        plugins,
        filepath: path,
        printWidth: lineWidth,
        tabWidth: indentSize,
        useTabs,
        singleQuote,
        semi,
        endOfLine: 'lf',
        ...(id === 'jsonc' && { trailingComma: 'none' }),
        embeddedLanguageFormatting: ['html', 'vue'].includes(id) ? 'auto' : 'off',
      });
    }
  }
}
