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
