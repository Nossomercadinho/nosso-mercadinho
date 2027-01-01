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
test('pagamentos maiores que o total, vazios, negativos ou inválidos são barrados',async()=>{
  const {calcularPagamentoPdv}=await carregar();
  for(const valor of ['10.01','','0','-1','abc','Infinity']){
    const r=calcularPagamentoPdv(10,'PIX',[{forma:'DINHEIRO',valor}]);
    assert.ok(r.erro);assert.deepEqual(r.pagamentos,[]);
  }
  assert.ok(calcularPagamentoPdv(10,'PIX',[{forma:'A_PRAZO',valor:'11'}]).erro);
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

test('A prazo no misto: parcela explícita, saldo restante, agrupamento e ausência de parcela zero',async()=>{
  const {calcularPagamentoPdv}=await carregar();
  const a=calcularPagamentoPdv(100,'PIX',[{forma:'A_PRAZO',valor:'30'},{forma:'DINHEIRO',valor:'20'}]);
  assert.equal(a.erro,'');assert.equal(a.dinheiro,20);assert.deepEqual(a.pagamentos,[{forma:'A_PRAZO',valor:30},{forma:'DINHEIRO',valor:20},{forma:'PIX',valor:50}]);
  const b=calcularPagamentoPdv(100,'A_PRAZO',[{forma:'PIX',valor:'70'},{forma:'A_PRAZO',valor:'10'}]);
  assert.equal(b.erro,'');assert.deepEqual(b.pagamentos,[{forma:'PIX',valor:70},{forma:'A_PRAZO',valor:30}]);
  const c=calcularPagamentoPdv(100,'A_PRAZO',[{forma:'PIX',valor:'100'}]);
  assert.equal(c.erro,'');assert.deepEqual(c.pagamentos,[{forma:'PIX',valor:100}]);
});


test('misto mantém o primeiro meio escolhido e exige seleção explícita dos próximos',async()=>{
  const {calcularPagamentoPdv,prepararProximaParcelaPdv}=await carregar();
  assert.equal(prepararProximaParcelaPdv(100,null,[]),null);
  const primeira=prepararProximaParcelaPdv(100,'DINHEIRO',[]);
  assert.equal(primeira.formaPrincipal,null);
  assert.deepEqual(primeira.parcelas,[{forma:'DINHEIRO',valor:''}]);
  primeira.parcelas[0].valor='37,45';
  const pendente=calcularPagamentoPdv(100,primeira.formaPrincipal,primeira.parcelas);
  assert.equal(pendente.restante,62.55);assert.equal(pendente.faltaForma,true);assert.ok(pendente.erro);assert.deepEqual(pendente.pagamentos,[]);
  const resultado=calcularPagamentoPdv(100,'PIX',primeira.parcelas);
  assert.equal(resultado.restante,62.55);assert.deepEqual(resultado.pagamentos,[{forma:'DINHEIRO',valor:37.45},{forma:'PIX',valor:62.55}]);
  assert.deepEqual(calcularPagamentoPdv(100,'A_PRAZO',primeira.parcelas).pagamentos,[{forma:'DINHEIRO',valor:37.45},{forma:'A_PRAZO',valor:62.55}]);
  const terceira=prepararProximaParcelaPdv(100,'PIX',primeira.parcelas);
  assert.equal(terceira.formaPrincipal,null);assert.equal(terceira.parcelas[1].valor,'62,55');
  terceira.parcelas[1].valor='20';
  assert.equal(calcularPagamentoPdv(100,null,terceira.parcelas).restante,42.55);
  assert.deepEqual(calcularPagamentoPdv(100,null,terceira.parcelas).pagamentos,[]);
  assert.equal(calcularPagamentoPdv(100,'DEBITO_AMARELA',terceira.parcelas).restante,42.55);
  assert.equal(prepararProximaParcelaPdv(100,'PIX',[{forma:'DINHEIRO',valor:'100'}]),null);
  assert.equal(prepararProximaParcelaPdv(100,'PIX',[{forma:'DINHEIRO',valor:'101'}]),null);
  assert.equal(prepararProximaParcelaPdv(100,'PIX',[{forma:'DINHEIRO',valor:''}]),null);
});
test('sem forma escolhida não conclui, exceto quando toda a venda já foi explicitamente distribuída',async()=>{
  const {calcularPagamentoPdv}=await carregar();
  const simples=calcularPagamentoPdv(27.60,null,[]);assert.equal(simples.faltaForma,true);assert.ok(simples.erro);assert.deepEqual(simples.pagamentos,[]);
  const misto=calcularPagamentoPdv(27.60,null,[{forma:'DEBITO_LARANJA',valor:'10'}]);assert.equal(misto.restante,17.60);assert.ok(misto.erro);assert.deepEqual(misto.pagamentos,[]);
  const completo=calcularPagamentoPdv(27.60,null,[{forma:'DINHEIRO',valor:'10'},{forma:'A_PRAZO',valor:'17.60'}]);assert.equal(completo.erro,'');assert.equal(completo.faltaForma,false);assert.deepEqual(completo.pagamentos,[{forma:'DINHEIRO',valor:10},{forma:'A_PRAZO',valor:17.6}]);
});
