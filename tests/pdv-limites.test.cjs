const {test}=require('node:test');
const assert=require('node:assert/strict');
test('botão de limite: Marcos pode liberar bloqueio temporário, mas bloqueio definitivo permanece protegido',async()=>{
  const {motivoLimiteIndisponivelPdv}=await import('../frontend/src/services/creditoPdv.ts');
  const temp={creditoBloqueado:0,limiteAposQuitacao:150};
  const definitivo={creditoBloqueado:1,limiteAposQuitacao:null};
  assert.equal(motivoLimiteIndisponivelPdv(true,'01 - MARCOS',temp),'');
  assert.match(motivoLimiteIndisponivelPdv(true,'05 - ANA FLÁVIA',temp),/Apenas Marcos/);
  assert.match(motivoLimiteIndisponivelPdv(true,'01 - MARCOS',definitivo),/NÃO VENDER MAIS FIADO/);
  assert.match(motivoLimiteIndisponivelPdv(true,'01 - MARCOS',{...temp,creditoBloqueado:1}),/NÃO VENDER MAIS FIADO/);
  assert.match(motivoLimiteIndisponivelPdv(false,'03 - LUCIA',temp),/Somente Marcos e Ana/);
  assert.equal(motivoLimiteIndisponivelPdv(true,'05 - ANA FLÁVIA',{creditoBloqueado:0,limiteAposQuitacao:null}),'');
  assert.equal(motivoLimiteIndisponivelPdv(true,'01 - MARCOS',null),'');
});
