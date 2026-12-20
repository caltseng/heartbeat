import path from 'node:path';
import ts from 'typescript';
import { REPO_ROOT } from '../src/contacts/core/lib.ts';

// Lower this cap whenever the count drops; never raise it.
const IMPLICIT_ANY_CAP = 673;
const MAX_EXPORTED_PARAMETERS = 5;
// Files that must have zero type errors under noImplicitAny; add files as they are fixed.
const STRICT_FILES = [
  'src/contacts/core/lib.ts',
  'src/contacts/core/types.ts',
  'src/contacts/core/collection-store.ts',
  'src/contacts/preview/private-refresh.ts',
  'src/contacts/preview/private-refresh-browser.ts',
  'src/contacts/preview/private-refresh-config.ts',
  'src/contacts/preview/private-refresh-publish.ts',
  'src/contacts/preview/private-refresh.test.ts',
  'scripts/fixtures.ts',
  'scripts/check-private-boundary.test.ts',
  'scripts/check-private-boundary.ts',
  'scripts/gwscli-contract.test.ts',
  'src/contacts/dev/fake-gwscli.ts',
  'src/contacts/model/sheet-tables.ts',
  'src/contacts/sheet/friendship-tags.test.ts',
  'src/contacts/sheet/friendship-tags.ts',
  'src/contacts/sheet/refresh-sheet.test.ts',
  'src/contacts/sheet/refresh-sheet.ts',
  'src/contacts/sheet/triage-sync.test.ts',
  'src/contacts/sheet/triage-sync.ts',
];

function load(root: string) {
  const file = path.join(root, 'tsconfig.json');
  const config = ts.getParsedCommandLineOfConfigFile(file, { noImplicitAny: true }, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); },
  });
  return ts.createProgram(config.fileNames, config.options);
}

function wideExports(program: ts.Program) {
  const checker = program.getTypeChecker(), found: string[] = [];
  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile || program.isSourceFileFromExternalLibrary(source)) continue;
    const module = checker.getSymbolAtLocation(source);
    for (const symbol of module ? checker.getExportsOfModule(module) : []) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      for (const declaration of target.declarations ?? []) {
        const fn = ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
        if (fn && ts.isFunctionLike(fn) && fn.parameters.length > MAX_EXPORTED_PARAMETERS) {
          const { line } = source.getLineAndCharacterOfPosition(fn.getStart());
          found.push(`${path.relative(program.getCurrentDirectory(), source.fileName)}:${line + 1} ${symbol.name} (${fn.parameters.length})`);
        }
      }
    }
  }
  return found;
}

function checkTypes(root = REPO_ROOT) {
  const program = load(root);
  const errors = ts.getPreEmitDiagnostics(program).filter(row => row.category === ts.DiagnosticCategory.Error);
  const strict = new Set(STRICT_FILES.map(file => path.resolve(root, file)));
  const missing = [...strict].filter(file => !program.getSourceFile(file)).map(file => path.relative(root, file));
  const strictErrors = errors.filter(row => row.file && strict.has(path.resolve(row.file.fileName))).map(row => {
    const { line } = row.file.getLineAndCharacterOfPosition(row.start ?? 0);
    return `${path.relative(root, row.file.fileName)}:${line + 1} ${ts.flattenDiagnosticMessageText(row.messageText, '\n')}`;
  });
  return { implicitAny: errors.length, strictErrors, missing, wideExports: wideExports(program) };
}

if (require.main === module) {
  if (process.argv.length > 2) {
    process.stderr.write('Usage: check:types (no arguments)\n');
    process.exit(1);
  }
  const { implicitAny, strictErrors, missing, wideExports: wide } = checkTypes();
  const failures = [
    ...(implicitAny > IMPLICIT_ANY_CAP ? [`noImplicitAny errors: ${implicitAny} exceeds the cap of ${IMPLICIT_ANY_CAP}.`] : []),
    ...missing.map(file => `Strict file is not in the project: ${file}`),
    ...strictErrors.map(row => `Strict file has a noImplicitAny error: ${row}`),
    ...wide.map(row => `Exported function takes more than ${MAX_EXPORTED_PARAMETERS} parameters; use an options object: ${row}`),
  ];
  for (const failure of failures) process.stderr.write(failure + '\n');
  if (!failures.length) process.stdout.write(`Type ratchet ok: ${implicitAny}/${IMPLICIT_ANY_CAP} noImplicitAny errors.\n`);
  process.exitCode = failures.length ? 1 : 0;
}
