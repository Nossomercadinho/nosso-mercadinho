const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../backend/node_modules/typescript');
const { outputText } = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../backend/src/domain/baixa-financeira.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const mod = { exports: {} };
new Function('exports', 'module', outputText)(mod.exports, mod);
const { validarBaixaFinanceira } = mod.exports;

test('quitação de conta com juros preserva valor efetivamente pago e data', () => {
  assert.deepEqual(validarBaixaFinanceira('SAIDA', 106.23, 100, '2026-12-26'),
    { valor: 106.23, acrescimo: 6.23, quitado: true });
});
test('baixa integral sem acréscimo e parcial permanecem válidas', () => {
  assert.deepEqual(validarBaixaFinanceira('SAIDA', 100, 100, '2026-12-26'),
    { valor: 100, acrescimo: 0, quitado: true });
  assert.deepEqual(validarBaixaFinanceira('SAIDA', 40.15, 100, '2026-12-26'),
    { valor: 40.15, acrescimo: 0, quitado: false });
});
test('não aceita baixa duplicada, valor inválido, recebimento excedente ou data inexistente', () => {
  assert.throws(() => validarBaixaFinanceira('SAIDA', 101, 0, '2026-12-26'), /totalmente baixado/);
  assert.throws(() => validarBaixaFinanceira('SAIDA', 1.235, 100, '2026-12-26'), /valor de baixa/);
  assert.throws(() => validarBaixaFinanceira('ENTRADA', 101, 100, '2026-12-26'), /maior que o saldo/);
  assert.throws(() => validarBaixaFinanceira('SAIDA', 100, 100, '2026-02-30'), /data/);
});
