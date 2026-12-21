const ts = require('typescript');
const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', { noImplicitAny: true },
  { ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw new Error(String(d.messageText)); } });
const program = ts.createProgram(config.fileNames, config.options);
for (const d of ts.getPreEmitDiagnostics(program)) {
  const f = d.file && d.file.fileName;
  if (f && /scripts\/(fixtures\.test|docs-screenshots)\.ts$/.test(f)) {
    const { line } = d.file.getLineAndCharacterOfPosition(d.start);
    console.log(`DIAG ${f}:${line + 1} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
}
