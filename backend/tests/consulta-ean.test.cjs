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
