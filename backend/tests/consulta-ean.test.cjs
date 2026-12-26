const {test}=require('node:test');
const assert=require('node:assert/strict');
const {consultarNomeProdutoExterno}=require('../dist/services/consulta-ean.service');
test('consulta EAN sugere nome em português sem enviar informações da venda',async()=>{
  let chamado=0;
  const nome=await consultarNomeProdutoExterno('7891234567890',async (url,opts)=>{
    chamado++;
    assert.equal(url.hostname,'world.openfoodfacts.org');
    assert.equal(url.pathname,'/api/v2/product/7891234567890.json');
    assert.ok(opts.headers['User-Agent']);
    return {ok:true,json:async()=>({status:1,product:{product_name_pt:'Produto teste',product_name:'Other'}})};
  });
  assert.equal(nome,'Produto teste');assert.equal(chamado,1);
  assert.equal(await consultarNomeProdutoExterno('123',async()=>{throw Error('não deveria chamar');}),null);
  assert.equal(await consultarNomeProdutoExterno('7891234567890',async()=>{throw Error('sem conexão');}),null);
  assert.equal(await consultarNomeProdutoExterno('7891234567890',async()=>({ok:true,json:async()=>({status:0})})),null);
});

test('redirecionamento oficial para produtos de higiene e fallback com EAN exato',async()=>{
  const {consultarProdutoExterno}=require('../dist/services/consulta-ean.service');
  const ean='7891234567890';
  let n=0;
  const nome=await consultarProdutoExterno(ean,async (url,opts)=>{
    n++;assert.equal(opts.redirect,'manual');
    if(n===1)return {status:302,ok:false,headers:{get:()=> 'https://world.openbeautyfacts.org/api/v2/product/'+ean+'.json'}};
    assert.equal(url.hostname,'world.openbeautyfacts.org');
    return {ok:true,json:async()=>({status:1,code:ean,product:{product_name_pt:'Sabonete teste'}})};
  });
  assert.deepEqual(nome,{nome:'Sabonete teste',origem:'Open Beauty Facts'});
  const fallback=await consultarProdutoExterno(ean,async url=>url.hostname==='world.openfoodfacts.org'?{ok:false,status:404}:{ok:true,json:async()=>({items:[{ean:'7890000000000',title:'Errado'},{ean,title:'Produto alternativo'}]})});
  assert.deepEqual(fallback,{nome:'Produto alternativo',origem:'UPCitemdb'});
  const incorreto=await consultarProdutoExterno(ean,async url=>url.hostname==='world.openfoodfacts.org'?{ok:false,status:404}:{ok:true,json:async()=>({items:[{ean:'7890000000000',title:'Errado'}]})});
  assert.equal(incorreto,null);
});

test('referência do fabricante identifica o EAN informado no caixa, sem depender da rede',async()=>{
  const {consultarProdutoExterno}=require('../dist/services/consulta-ean.service');
  const consulta=async()=>{throw Error('A referência confirmada não precisa de rede');};
  const esperado={nome:'Batata Palito Canção Tradicional 400 g',origem:'Catálogo oficial Canção Alimentos'};
  assert.deepEqual(await consultarProdutoExterno('7897200607695',consulta),esperado);
  assert.deepEqual(await consultarProdutoExterno('07897200607695',consulta),esperado);
});

test('consulta direta bases especializadas e inclui marca e tamanho quando ausentes',async()=>{
  const {consultarProdutoExterno}=require('../dist/services/consulta-ean.service');
  const ean='7891234567890';
  const r=await consultarProdutoExterno(ean,async url=>url.hostname==='world.openpetfoodfacts.org'
    ?{ok:true,json:async()=>({status:1,code:ean,product:{product_name_pt:'Ração adultos',brands:'Marca Teste',quantity:'1 kg'}})}
    :{ok:false,status:404});
  assert.deepEqual(r,{nome:'Ração adultos Marca Teste 1 kg',origem:'Open Pet Food Facts'});
});

test('Cosmos opcional usa credenciais apenas no servidor e aceita apenas código correspondente',async()=>{
  const {consultarProdutoExterno}=require('../dist/services/consulta-ean.service');
  const token=process.env.COSMOS_API_TOKEN,agent=process.env.COSMOS_API_USER_AGENT;
  try{
    process.env.COSMOS_API_TOKEN='credencial-de-teste';
    process.env.COSMOS_API_USER_AGENT='agente-de-teste';
    const ean='7891234567890';
    const r=await consultarProdutoExterno(ean,async (url,opts)=>{
      assert.equal(url.hostname,'api.cosmos.bluesoft.com.br');
      assert.equal(url.pathname,'/gtins/'+ean+'.json');
      assert.equal(opts.headers['X-Cosmos-Token'],'credencial-de-teste');
      assert.equal(opts.headers['User-Agent'],'agente-de-teste');
      assert.equal(opts.redirect,'error');
      return {ok:true,json:async()=>({gtin:Number(ean),description:'Produto brasileiro',price:100})};
    });
    assert.deepEqual(r,{nome:'Produto brasileiro',origem:'Bluesoft Cosmos'});
    const errado=await consultarProdutoExterno(ean,async(url,opts)=>{
      if(url.hostname==='api.cosmos.bluesoft.com.br')return {ok:true,json:async()=>({gtin:7890000000000,description:'Errado'})};
      assert.equal(opts.headers['X-Cosmos-Token'],undefined);
      return {ok:false,status:404};
    });
    assert.equal(errado,null);
  }finally{
    for(const [k,v] of [['COSMOS_API_TOKEN',token],['COSMOS_API_USER_AGENT',agent]])v===undefined?delete process.env[k]:process.env[k]=v;
  }
});
