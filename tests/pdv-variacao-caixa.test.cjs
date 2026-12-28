const {test}=require('node:test');
const assert=require('node:assert/strict');

test('variação do fundo é somente dinheiro final menos inicial',async()=>{
  const {calcularVariacaoCaixa,exibirVariacaoCaixa}=await import('../frontend/src/services/variacaoCaixaPdv.ts');
  assert.equal(calcularVariacaoCaixa(100,'150.00'),50);
  assert.equal(calcularVariacaoCaixa(100,60),-40);
  assert.equal(calcularVariacaoCaixa(100,100),0);
  assert.equal(calcularVariacaoCaixa(100,0),-100);
  assert.equal(calcularVariacaoCaixa(0.10,0.30),0.20);
  assert.equal(calcularVariacaoCaixa(100,''),null);
  assert.equal(calcularVariacaoCaixa(100,null),null);
  assert.equal(calcularVariacaoCaixa(100,'abc'),null);
  assert.equal(exibirVariacaoCaixa(null),'—');
  assert.match(exibirVariacaoCaixa(50),/^\+/);
  assert.match(exibirVariacaoCaixa(-50),/^-/);
});
