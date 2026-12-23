const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../backend/node_modules/typescript');

const arquivo = path.resolve(__dirname, '../frontend/src/services/financeiroVencimentos.ts');
const { outputText } = ts.transpileModule(fs.readFileSync(arquivo, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const mod = { exports: {} };
new Function('exports', 'module', outputText)(mod.exports, mod);
const { dataSaoPaulo, contaVencida, saldoPendenteCentavos, statusFinanceiroVisual, resumirContasVencidas } = mod.exports;

const hoje = '2026-12-23';
const conta = (mudancas = {}) => ({ tipo: 'SAIDA', status: 'PENDENTE', descricao: 'Mercadorias',
  data_vencimento: '2026-12-22', valor_original: 100, valor_baixado: 0, ...mudancas });

test('identifica somente contas a pagar vencidas e com saldo aberto', () => {
  assert.equal(contaVencida(conta(), hoje), true);
  for (const item of [
    conta({ status: 'PAGO' }), conta({ status: 'CANCELADO' }),
    conta({ tipo: 'ENTRADA' }), conta({ descricao: 'FECHAMENTO DE CAIXA' }),
    conta({ data_vencimento: hoje }), conta({ data_vencimento: '2026-12-24' }),
    conta({ data_vencimento: '' }), conta({ valor_baixado: 100 }),
  ]) assert.equal(contaVencida(item, hoje), false);
});

test('contas parcialmente pagas entram pelo saldo, sem duplicar valor já baixado', () => {
  const parcial = conta({ valor_original: '100.15', valor_baixado: '40.10' });
  assert.equal(saldoPendenteCentavos(parcial), 6005);
  assert.deepEqual(resumirContasVencidas([parcial, conta({ valor_original: 20.01 }), conta({ status: 'PAGO' })], hoje),
    { quantidade: 2, saldo: 80.06 });
});

test('status visual acompanha a data local e ignora marcação antiga do servidor', () => {
  const antesMeiaNoite = new Date('2026-12-23T02:59:00Z');
  const meiaNoite = new Date('2026-12-23T03:00:00Z');
  assert.equal(dataSaoPaulo(antesMeiaNoite), '2026-12-22');
  assert.equal(dataSaoPaulo(meiaNoite), hoje);
  assert.equal(statusFinanceiroVisual(conta({ status_visual: 'ATRASADO' }), dataSaoPaulo(antesMeiaNoite)), 'VENCE_HOJE');
  assert.equal(statusFinanceiroVisual(conta({ status_visual: 'PENDENTE' }), hoje), 'ATRASADO');
  assert.equal(statusFinanceiroVisual(conta({ status: 'PAGO', status_visual: 'ATRASADO' }), hoje), 'PAGO');
  assert.equal(statusFinanceiroVisual(conta({ status: 'CANCELADO', status_visual: 'ATRASADO' }), hoje), 'CANCELADO');
});
