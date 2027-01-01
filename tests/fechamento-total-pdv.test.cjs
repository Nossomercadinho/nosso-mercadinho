const {test}=require('node:test');
const assert=require('node:assert/strict');
const carregar=()=>import('../frontend/src/services/movimentosCaixa.ts');
test('total conferido soma recebimentos e retira o fundo de troco',async()=>{
  const {calcularTotalConferidoCaixa,totaisMovimentosCaixa}=await carregar();
  assert.equal(calcularTotalConferidoCaixa(432.50,'428.57','400','245.97','1525.30',totaisMovimentosCaixa()),2167.34);
});
test('sangria e despesa são recompostas e suprimento é excluído, sem duplicar retirada',async()=>{
  const {calcularTotalConferidoCaixa,totaisMovimentosCaixa}=await carregar();
  const movimentos=totaisMovimentosCaixa([{tipo:'SANGRIA',valor:100},{tipo:'DESPESA',valor:20},{tipo:'SUPRIMENTO',valor:50}]);
  assert.equal(calcularTotalConferidoCaixa(100,'50','200','80','120',movimentos),420);
  assert.equal(calcularTotalConferidoCaixa(100,'50','','80','120',movimentos),null);
  assert.equal(calcularTotalConferidoCaixa(100,'50','0','abc','120',movimentos),null);
});
