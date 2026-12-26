const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:esperar}=require('node:timers/promises');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};

test('leituras rápidas durante consulta lenta preservam ordem, repetições e falhas', async()=>{
  const {filaVazia,enfileirarLeitura,concluirLeitura,resolverFalhaLeitura,iniciarConsultaLeitura}=await import('../frontend/src/services/filaLeiturasPdv.ts');
  let fila=filaVazia(), chamadas=[], adicionados=[];
  const primeira=deferred();
  const buscar=async codigo=>{chamadas.push(codigo);if(chamadas.length===1)return primeira.promise;if(codigo==='7890000000003'&&chamadas.length===4)throw new Error('Rede indisponível');return {ean:codigo}};
  const executar=()=>iniciarConsultaLeitura(fila.pendentes[0],buscar,(l,p)=>{adicionados.push(p.ean);fila=concluirLeitura(fila,l.id)},(l,m)=>{fila=concluirLeitura(fila,l.id,m)});
  fila=enfileirarLeitura(fila,{id:1,codigo:'7890000000001'});
  executar();await esperar(0);
  // Enquanto a primeira consulta ainda espera resposta, o leitor envia mais três EANs.
  for(const [id,codigo] of [[2,'7890000000002'],[3,'7890000000002'],[4,'7890000000003']])fila=enfileirarLeitura(fila,{id,codigo});
  assert.equal(fila.pendentes.length,4);
  assert.deepEqual(chamadas,['7890000000001']);
  primeira.resolve({ean:'7890000000001'});await esperar(0);
  assert.deepEqual(fila.pendentes.map(l=>l.id),[2,3,4]);
  for(let i=0;i<3;i++){executar();await esperar(0)}
  assert.deepEqual(adicionados,['7890000000001','7890000000002','7890000000002']);
  assert.equal(fila.pendentes.length,0);assert.equal(fila.falhas[0].leitura.id,4);
  assert.equal(fila.falhas[0].mensagem,'Rede indisponível');
  fila=resolverFalhaLeitura(fila,4,true);executar();await esperar(0);
  assert.equal(fila.falhas.length,0);assert.equal(fila.pendentes.length,0);
  assert.deepEqual(adicionados,['7890000000001','7890000000002','7890000000002','7890000000003']);
  // Resposta atrasada de uma leitura cancelada não deve adicionar item.
  const lenta=deferred();let efeitos=0;
  const parar=iniciarConsultaLeitura({id:5,codigo:'7890000000005'},()=>lenta.promise,()=>efeitos++,()=>efeitos++);
  await esperar(0);parar();lenta.resolve({ean:'7890000000005'});await esperar(0);assert.equal(efeitos,0);
  // Timeout torna a falha visível e não bloqueia novas leituras.
  let falhou=false;
  iniciarConsultaLeitura({id:6,codigo:'7890000000006'},()=>new Promise(()=>{}),()=>assert.fail(),()=>{falhou=true},10);
  await esperar(30);assert.equal(falhou,true);
});
test('sangrias são somadas em centavos e separadas de suprimentos, despesas e trocas',async()=>{
  const {totaisMovimentosCaixa}=await import('../frontend/src/services/movimentosCaixa.ts');
  const totais=totaisMovimentosCaixa([{tipo:'SANGRIA',valor:50.10},{tipo:'SANGRIA',valor:7.45},{tipo:'SUPRIMENTO',valor:100},{tipo:'DESPESA',valor:5.20},{tipo:'TROCA',valor:70}]);
  assert.deepEqual(totais,{sangrias:57.55,suprimentos:100,despesas:5.2});
  assert.deepEqual(totaisMovimentosCaixa(),{sangrias:0,suprimentos:0,despesas:0});
});

test('último produto bipado permanece no topo, inclusive quando repetido', async()=>{
  const {colocarItemNoTopo}=await import('../frontend/src/services/carrinhoPdv.ts');
  const {filaVazia,enfileirarLeitura,concluirLeitura,iniciarConsultaLeitura}=await import('../frontend/src/services/filaLeiturasPdv.ts');
  let itens=[], fila=filaVazia();
  const primeira=deferred();
  const produtos={A:{produtoId:1,precoUnitario:2.50},B:{produtoId:2,precoUnitario:3.25},C:{produtoId:3,precoUnitario:5.10}};
  for(const [id,codigo] of ['A','B','C','A'].entries()) fila=enfileirarLeitura(fila,{id:id+1,codigo});
  const aplicar=(leitura,produto)=>{
    const existente=itens.find(i=>i.produtoId===produto.produtoId);
    itens=colocarItemNoTopo(itens,{...produto,quantidade:(existente?.quantidade||0)+1});
    fila=concluirLeitura(fila,leitura.id);
  };
  iniciarConsultaLeitura(fila.pendentes[0],()=>primeira.promise,aplicar,()=>assert.fail());
  primeira.resolve(produtos.A);await esperar(0);
  for(let i=0;i<3;i++){
    iniciarConsultaLeitura(fila.pendentes[0],async codigo=>produtos[codigo],aplicar,()=>assert.fail());
    await esperar(0);
  }
  assert.deepEqual(itens.map(i=>i.produtoId),[1,3,2]);
  assert.deepEqual(itens.map(i=>i.quantidade),[2,1,1]);
  assert.equal(Math.round(itens.reduce((s,i)=>s+i.quantidade*i.precoUnitario,0)*100),1335);
  const anterior=itens;
  itens=colocarItemNoTopo(itens,{...produtos.B,quantidade:1,precoUnitario:4.00,precoVariavel:true});
  assert.deepEqual(itens.map(i=>i.produtoId),[2,1,3]);
  assert.deepEqual(anterior.map(i=>i.produtoId),[1,3,2]);
});

test('venda suspensa não se mistura com outro atendimento e permanece no mesmo caixa após recarregar', async()=>{
  const {chaveVendaEmEspera,lerVendaEmEspera,guardarVendaEmEspera,retirarVendaEmEspera}=await import('../frontend/src/services/vendaEmEsperaPdv.ts');
  const mapa=new Map(), storage={getItem:k=>mapa.get(k)??null,setItem:(k,v)=>mapa.set(k,v),removeItem:k=>mapa.delete(k)};
  const chave=chaveVendaEmEspera(1,2,3), outra=chaveVendaEmEspera(2,2,3);
  const venda={itens:[{produtoId:1,quantidade:2,precoUnitario:4.5}],observacao:'Observação de teste',operador:'Operador de teste',aguardandoDesde:'2026-01-01T12:00:00Z'};
  guardarVendaEmEspera(storage,chave,venda);
  venda.itens[0].quantidade=99;
  let atendimentoAtual=[{produtoId:2,quantidade:1,precoUnitario:7}];
  assert.equal(lerVendaEmEspera(storage,chave).itens[0].quantidade,2);
  assert.equal(lerVendaEmEspera(storage,outra),null);
  assert.throws(()=>guardarVendaEmEspera(storage,chave,venda),/Já existe/);
  assert.equal(atendimentoAtual[0].produtoId,2);
  atendimentoAtual=[]; // próximo cliente concluiu antes de retomar
  atendimentoAtual=retirarVendaEmEspera(storage,chave).itens;
  assert.deepEqual(atendimentoAtual,[{produtoId:1,quantidade:2,precoUnitario:4.5}]);
  assert.equal(lerVendaEmEspera(storage,chave),null);
  assert.equal(retirarVendaEmEspera(storage,chave),null);
  assert.throws(()=>guardarVendaEmEspera(storage,chave,{...venda,itens:[]}),/Adicione produtos/);
});

test('máscara de centavos mantém vírgula e dois dígitos, sem converter entrada inválida',async()=>{
  const {valorDigitado,exibirValorMonetario}=await import('../frontend/src/services/valorMonetarioPdv.ts');
  let valor='';
  for(const digito of '1499') valor=valorDigitado(exibirValorMonetario(valor)+digito);
  assert.equal(valor,'14.99');
  assert.equal(exibirValorMonetario(valor),'14,99');
  assert.equal(valorDigitado('0'),'0.00');
  assert.equal(valorDigitado('005'),'0.05');
  assert.equal(valorDigitado(''),'');
  assert.equal(valorDigitado('150,00'),'150.00');
  assert.equal(exibirValorMonetario('150,00'),'150,00');
  assert.equal(valorDigitado('-14,99'),null);
  assert.equal(valorDigitado('x14,99'),null);
  assert.equal(Number(valorDigitado('0,99')),0.99);
});
