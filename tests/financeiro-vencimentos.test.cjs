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
const { aplicarBaixaConfirmada, contaNoPeriodo, totalBaixasNoPeriodoCentavos, dataSaoPaulo, contaVencida, saldoPendenteCentavos, statusFinanceiroVisual, resumirContasVencidas } = mod.exports;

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


test('baixa integral confirmada sai imediatamente das vencidas e preserva histórico e anexos', () => {
  const original = conta({ id: 10, status_visual: 'ATRASADO', total_anexos: 2 });
  const outra = conta({ id: 11 });
  const atualizadas = aplicarBaixaConfirmada([original, outra], 10, { id: 10, status: 'PAGO', valor_baixado: 100 });
  assert.equal(statusFinanceiroVisual(atualizadas[0], hoje), 'PAGO');
  assert.equal(contaVencida(atualizadas[0], hoje), false);
  assert.equal(atualizadas[0].total_anexos, 2);
  assert.equal(atualizadas[1], outra);
  assert.deepEqual(resumirContasVencidas(atualizadas, hoje), { quantidade: 1, saldo: 100 });
  assert.equal(original.status, 'PENDENTE');
});

test('baixa parcial confirmada mantém a conta vencida pelo saldo restante', () => {
  const [parcial] = aplicarBaixaConfirmada([conta({ id: 10 })], 10, { id: 10, status: 'PENDENTE', valor_baixado: '40.15' });
  assert.equal(statusFinanceiroVisual(parcial, hoje), 'ATRASADO');
  assert.equal(saldoPendenteCentavos(parcial), 5985);
  assert.deepEqual(resumirContasVencidas([parcial], hoje), { quantidade: 1, saldo: 59.85 });
});

test('resposta ausente, inválida ou de outra conta não marca o pagamento', () => {
  const lista = [conta({ id: 10 })];
  for (const retorno of [null, {}, { id: 11, status: 'PAGO', valor_baixado: 100 },
    { id: 10, status: 'PAGO' }, { id: 10, status: 'PAGO', valor_baixado: 'erro' }]) {
    assert.equal(aplicarBaixaConfirmada(lista, 10, retorno), lista);
  }
});

test('baixa com acréscimo fica paga com data efetiva e valor pago maior que o original', () => {
  const [paga] = aplicarBaixaConfirmada([conta({ id: 20 })], 20, {
    id: 20, status: 'PAGO', valor_baixado: 106.23, data_ultima_baixa: '2026-12-26'
  });
  assert.equal(paga.valor_original, 100);
  assert.equal(paga.valor_baixado, 106.23);
  assert.equal(paga.data_ultima_baixa, '2026-12-26');
  assert.equal(saldoPendenteCentavos(paga), 0);
  assert.equal(statusFinanceiroVisual(paga, hoje), 'PAGO');
});

test('boletos pagos hoje são encontrados pela data efetiva, mesmo com vencimento anterior', () => {
  const paga = conta({ status: 'PAGO', data_vencimento: '2026-12-03', valor_original: 100, valor_baixado: 104.30,
    baixas_por_data: [{ data: '2026-12-28', valor: 104.30 }] });
  const hoje = '2026-12-28';
  assert.equal(contaNoPeriodo(paga, hoje, hoje, 'AUTOMATICO'), true);
  assert.equal(contaNoPeriodo(paga, hoje, hoje, 'BAIXA'), true);
  assert.equal(contaNoPeriodo(paga, hoje, hoje, 'VENCIMENTO'), false);
  assert.equal(totalBaixasNoPeriodoCentavos(paga, hoje, hoje), 10430);
  assert.equal(contaNoPeriodo(paga, '2026-12-26', '2026-12-26', 'BAIXA'), false);
});

test('baixas parciais em datas diferentes contam somente o movimento de cada dia', () => {
  const paga = conta({ status: 'PAGO', valor_original: 100, valor_baixado: 105,
    baixas_por_data: [{ data: '2026-12-26', valor: 40 }, { data: '2026-12-28', valor: 65 }] });
  assert.equal(totalBaixasNoPeriodoCentavos(paga, '2026-12-26', '2026-12-26'), 4000);
  assert.equal(totalBaixasNoPeriodoCentavos(paga, '2026-12-28', '2026-12-28'), 6500);
  assert.equal(totalBaixasNoPeriodoCentavos(paga, '2026-12-26', '2026-12-28'), 10500);
  assert.equal(contaNoPeriodo(paga, '2026-12-26', '2026-12-26', 'BAIXA'), true);
  const parcial = { ...paga, status: 'PENDENTE', valor_baixado: 40, baixas_por_data: [{ data: '2026-12-26', valor: 40 }] };
  assert.equal(contaNoPeriodo(parcial, '2026-12-26', '2026-12-26', 'BAIXA'), true);
  assert.equal(saldoPendenteCentavos(parcial), 6000);
  assert.equal(totalBaixasNoPeriodoCentavos({ ...paga, status: 'CANCELADO' }, '', ''), 0);
});
test('conta em aberto só aparece pela data de vencimento; baixa confirmada atualiza o filtro instantaneamente', () => {
  const dia = '2026-12-28';
  const pendente = conta({ id: 1, data_vencimento: dia });
  assert.equal(contaNoPeriodo(pendente, dia, dia, 'AUTOMATICO'), true);
  assert.equal(contaNoPeriodo(pendente, dia, dia, 'BAIXA'), false);
  const [paga] = aplicarBaixaConfirmada([pendente], 1, {
    id: 1, status: 'PAGO', valor_baixado: 105, data_ultima_baixa: dia,
    baixas_por_data: [{ data: dia, valor: 105 }]
  });
  assert.equal(contaNoPeriodo(paga, dia, dia, 'BAIXA'), true);
  assert.equal(totalBaixasNoPeriodoCentavos(paga, dia, dia), 10500);
});
