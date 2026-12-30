const {test}=require('node:test');
const assert=require('node:assert/strict');
test('busca a prazo prioriza primeira letra do nome ou sobrenome, sem exigir acentos',async()=>{
  const {ordenarClientesBuscaPdv}=await import('../frontend/src/services/buscaClientesPdv.ts');
  const clientes=[{id:1,nome:'Rafael'},{id:2,nome:'Álvaro'},{id:3,nome:'João Alves'},{id:4,nome:'Ana'}];
  assert.deepEqual(ordenarClientesBuscaPdv(clientes,'a').map(c=>c.id),[2,4,3,1]);
  assert.deepEqual(clientes.map(c=>c.id),[1,2,3,4]);
  assert.deepEqual(ordenarClientesBuscaPdv([{nome:'Maria João'},{nome:'João Silva'}],'joao').map(c=>c.nome),['João Silva','Maria João']);
});
test('a pesquisa conserva os dados de crédito e as restrições do cliente',async()=>{
  const {ordenarClientesBuscaPdv}=await import('../frontend/src/services/buscaClientesPdv.ts');
  const cliente={nome:'Ágata',creditoBloqueado:1,limiteCredito:0,saldoDevedorGlobal:120};
  assert.equal(ordenarClientesBuscaPdv([cliente],'ag')[0],cliente);
});
