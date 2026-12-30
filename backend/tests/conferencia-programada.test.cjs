const {test}=require('node:test');
const assert=require('node:assert/strict');
const {horarioConferenciaPendente,modoTestePdv}=require('../dist/domain/pdv-operacao');
test('conferência pelo horário de Brasília: abertura cobre o horário corrente e próxima janela exige nova confirmação',()=>{
 const abertura='2026-12-28T12:01:00.000Z';
 const now=(h)=>new Date('2026-12-28T'+h+':00.000Z');
 assert.equal(horarioConferenciaPendente(abertura,null,now('15:59')),null);
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('16:00')),{dia:'2026-12-28',horario:'13:00'});
 assert.equal(horarioConferenciaPendente(abertura,{dia:'2026-12-28',horario:'13:00'},now('16:59')),null);
 assert.deepEqual(horarioConferenciaPendente(abertura,{dia:'2026-12-28',horario:'13:00'},now('17:00')),{dia:'2026-12-28',horario:'14:00'});
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('21:00')),{dia:'2026-12-28',horario:'18:00'});
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('22:00')),{dia:'2026-12-28',horario:'19:00'});
 assert.deepEqual(horarioConferenciaPendente('2026-12-28T11:58:00.000Z',null,now('12:00')),{dia:'2026-12-28',horario:'09:00'});
 assert.equal(horarioConferenciaPendente(abertura,null,new Date('2026-12-29T12:00:00Z')),null);
});


test('13h exige confirmação exclusivamente às segundas-feiras; os demais horários continuam todos os dias',()=>{
 // Segunda a domingo, incluindo a passagem de mês/ano no fuso da Matriz.
 for (const dia of ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03']) {
  const abertura=dia+'T12:01:00Z';
  const now=h=>new Date(dia+'T'+h+':00Z');
  const segunda=dia==='2026-12-28';
  assert.deepEqual(horarioConferenciaPendente(abertura,null,now('16:00')),segunda?{dia,horario:'13:00'}:null,dia);
  assert.deepEqual(horarioConferenciaPendente(abertura,null,now('16:59')),segunda?{dia,horario:'13:00'}:null,dia);
  assert.deepEqual(horarioConferenciaPendente(abertura,null,now('17:00')),{dia,horario:'14:00'},dia);
  assert.deepEqual(horarioConferenciaPendente(abertura,null,now('21:00')),{dia,horario:'18:00'},dia);
  assert.deepEqual(horarioConferenciaPendente(abertura,null,now('22:00')),{dia,horario:'19:00'},dia);
  assert.deepEqual(horarioConferenciaPendente(dia+'T11:58:00Z',null,now('12:00')),{dia,horario:'09:00'},dia);
 }
});

test('modo teste termina na virada de 31/12 para 01/01, horário de Brasília',()=>{
 assert.equal(modoTestePdv('2026-12-31T23:59:00Z'),true);
 assert.equal(modoTestePdv('2027-01-01T02:59:59.999Z'),true);
 assert.equal(modoTestePdv('2027-01-01T03:00:00.000Z'),false);
 assert.equal(modoTestePdv('2027-01-02T12:00:00Z'),false);
});
