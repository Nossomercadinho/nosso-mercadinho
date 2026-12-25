const {test}=require('node:test');
const assert=require('node:assert/strict');
const {horarioConferenciaPendente,modoTestePdv}=require('../dist/domain/pdv-operacao');
test('conferência pelo horário de Brasília: abertura cobre o horário corrente e próxima janela exige nova confirmação',()=>{
 const abertura='2026-12-25T12:01:00.000Z';
 const now=(h)=>new Date('2026-12-25T'+h+':00.000Z');
 assert.equal(horarioConferenciaPendente(abertura,null,now('15:59')),null);
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('16:00')),{dia:'2026-12-25',horario:'13:00'});
 assert.equal(horarioConferenciaPendente(abertura,{dia:'2026-12-25',horario:'13:00'},now('16:59')),null);
 assert.deepEqual(horarioConferenciaPendente(abertura,{dia:'2026-12-25',horario:'13:00'},now('17:00')),{dia:'2026-12-25',horario:'14:00'});
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('21:00')),{dia:'2026-12-25',horario:'18:00'});
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('22:00')),{dia:'2026-12-25',horario:'19:00'});
 assert.deepEqual(horarioConferenciaPendente('2026-12-25T11:58:00.000Z',null,now('12:00')),{dia:'2026-12-25',horario:'09:00'});
 assert.equal(horarioConferenciaPendente(abertura,null,new Date('2026-12-26T12:00:00Z')),null);
});

test('modo teste termina na virada de 31/12 para 01/01, horário de Brasília',()=>{
 assert.equal(modoTestePdv('2026-12-31T23:59:00Z'),true);
 assert.equal(modoTestePdv('2027-01-01T02:59:59.999Z'),true);
 assert.equal(modoTestePdv('2027-01-01T03:00:00.000Z'),false);
 assert.equal(modoTestePdv('2027-01-02T12:00:00Z'),false);
});
