const {test}=require('node:test');
const assert=require('node:assert/strict');
const {horarioConferenciaPendente}=require('../dist/domain/pdv-operacao');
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
