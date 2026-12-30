const {test}=require('node:test');
const assert=require('node:assert/strict');
const {horarioConferenciaPendente,modoTestePdv}=require('../dist/domain/pdv-operacao');
test('conferência pelo horário de Brasília: abertura cobre o horário corrente e próxima janela exige nova confirmação',()=>{
 const abertura='2026-12-28T12:01:00.000Z';
 const now=(h)=>new Date('2026-12-28T'+h+':00.000Z');
 assert.equal(horarioConferenciaPendente(abertura,null,now('15:59')),null);
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('16:00')),{dia:'2026-12-28',horario:'13:00'});
 assert.equal(horarioConferenciaPendente(abertura,{dia:'2026-12-28',horario:'13:00'},now('16:59')),null);
 assert.equal(horarioConferenciaPendente(abertura,{dia:'2026-12-28',horario:'13:00'},now('17:00')),null);
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('21:00')),{dia:'2026-12-28',horario:'18:00'});
 assert.deepEqual(horarioConferenciaPendente(abertura,null,now('22:00')),{dia:'2026-12-28',horario:'18:00'});
 assert.equal(horarioConferenciaPendente('2026-12-28T11:58:00.000Z',null,now('12:00')),null);
 assert.equal(horarioConferenciaPendente(abertura,null,new Date('2026-12-29T12:00:00Z')),null);
});


test('escala semanal: confirmação nos horários definidos e nenhuma no sábado e domingo',()=>{
 const escala = [
  ['2026-12-28',['13:00','18:00']],
  ['2026-12-29',['14:00','19:00']],
  ['2026-12-30',['14:00','17:00','19:00']],
  ['2026-12-31',['14:00','19:00']],
  ['2027-01-01',['14:00','19:00']],
  ['2027-01-02',[]],
  ['2027-01-03',[]],
 ];
 for (const [dia, horarios] of escala) {
  const abertura=dia+'T11:00:00Z';
  let ultimo=null;
  for (let h=8;h<22;h++) {
   const horario=String(h).padStart(2,'0')+':00';
   const agora=new Date(dia+'T'+String(h+3).padStart(2,'0')+':00:00Z');
   const pendente=horarioConferenciaPendente(abertura,ultimo,agora);
   const esperado=horarios.includes(horario)?{dia,horario}:null;
   assert.deepEqual(pendente,esperado,dia+' '+horario);
   if (pendente) {
    ultimo=pendente;
    assert.equal(horarioConferenciaPendente(abertura,ultimo,agora),null);
   }
  }
 }
});

test('modo teste termina na virada de 31/12 para 01/01, horário de Brasília',()=>{
 assert.equal(modoTestePdv('2026-12-31T23:59:00Z'),true);
 assert.equal(modoTestePdv('2027-01-01T02:59:59.999Z'),true);
 assert.equal(modoTestePdv('2027-01-01T03:00:00.000Z'),false);
 assert.equal(modoTestePdv('2027-01-02T12:00:00Z'),false);
});
