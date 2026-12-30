const dataPdv = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', weekday: 'short',
  day: '2-digit', month: '2-digit', year: 'numeric',
});
const horaPdv = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23',
});

// Mesmo fuso utilizado pelas vendas e conferências programadas da Matriz.
export function formatarRelogioPdv(agora: Date) {
  return { data: dataPdv.format(agora), horario: horaPdv.format(agora) };
}
