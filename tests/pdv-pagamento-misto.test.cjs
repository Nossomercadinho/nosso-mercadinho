const {test}=require('node:test');
const assert=require('node:assert/strict');
const carregar=()=>import('../frontend/src/services/pagamentosPdv.ts');

test('pagamento misto totalmente distribuído não exige valor extra nem envia parcela zero',async()=>{
  const {calcularPagamentoPdv}=await carregar();
  const parcelas=[{forma:'DEBITO_AMARELA',valor:'8,47'},{forma:'DINHEIRO',valor:'15.00'}];
  for(const principal of ['PIX','DINHEIRO','DEBITO_AMARELA','DEBITO_LARANJA']) {
    const r=calcularPagamentoPdv(23.47,principal,parcelas);
    assert.equal(r.erro,'');
    assert.equal(r.restante,0);
    assert.equal(r.dinheiro,15);
    assert.deepEqual(r.pagamentos,[{forma:'DEBITO_AMARELA',valor:8.47},{forma:'DINHEIRO',valor:15}]);
  }
});
test('saldo positivo vai para a forma selecionada e valores da mesma forma são consolidados',async()=>{
  const {calcularPagamentoPdv}=await carregar();
  const r=calcularPagamentoPdv(10,'DINHEIRO',[{forma:'DEBITO_AMARELA',valor:'3.33'},{forma:'DINHEIRO',valor:'1.11'}]);
  assert.equal(r.erro,'');
  assert.equal(r.restante,5.56);
  assert.equal(r.dinheiro,6.67);
  assert.deepEqual(r.pagamentos,[{forma:'DEBITO_AMARELA',valor:3.33},{forma:'DINHEIRO',valor:6.67}]);
  const s=calcularPagamentoPdv(0.1+0.2,'PIX',[{forma:'DINHEIRO',valor:'0.10'},{forma:'DINHEIRO',valor:'0.20'}]);
  assert.equal(s.erro,'');assert.deepEqual(s.pagamentos,[{forma:'DINHEIRO',valor:.3}]);
});
test('pagamentos maiores que o total, vazios, negativos, inválidos ou misturados a crédito a prazo são barrados',async()=>{
  const {calcularPagamentoPdv}=await carregar();
  for(const valor of ['10.01','','0','-1','abc','Infinity']){
    const r=calcularPagamentoPdv(10,'PIX',[{forma:'DINHEIRO',valor}]);
    assert.ok(r.erro);assert.deepEqual(r.pagamentos,[]);
  }
  assert.ok(calcularPagamentoPdv(10,'A_PRAZO',[{forma:'DINHEIRO',valor:'1'}]).erro);
  assert.ok(calcularPagamentoPdv(10,'PIX',[{forma:'A_PRAZO',valor:'1'}]).erro);
});
test('pagamento simples e venda a prazo permanecem válidos',async()=>{
  const {calcularPagamentoPdv}=await carregar();
  for(const forma of ['PIX','DINHEIRO','A_PRAZO']){
    const r=calcularPagamentoPdv(17.49,forma,[]);
    assert.equal(r.erro,'');
    assert.deepEqual(r.pagamentos,[{forma,valor:17.49}]);
    assert.equal(r.dinheiro,forma==='DINHEIRO'?17.49:0);
  }
});
