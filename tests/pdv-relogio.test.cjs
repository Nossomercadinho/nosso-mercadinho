const {test}=require('node:test');
const assert=require('node:assert/strict');
test('relógio do PDV exibe data e hora de Brasília, inclusive na virada de dia e ano',async()=>{
  const {formatarRelogioPdv}=await import('../frontend/src/services/relogioPdv.ts');
  const antes=formatarRelogioPdv(new Date('2027-01-01T02:59:59Z'));
  assert.match(antes.data,/31\/12\/2026/);
  assert.equal(antes.horario,'23:59:59');
  const depois=formatarRelogioPdv(new Date('2027-01-01T03:00:00Z'));
  assert.match(depois.data,/01\/01\/2027/);
  assert.equal(depois.horario,'00:00:00');
  const dia=formatarRelogioPdv(new Date('2026-12-30T22:32:54Z'));
  assert.match(dia.data,/qua.*30\/12\/2026/i);
  assert.equal(dia.horario,'19:32:54');
});
