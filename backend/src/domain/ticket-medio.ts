import { centavosPdv } from './pdv-operacao';

export type PeriodoTicket = 'dia'|'semana'|'mes';
export type TotaisTicket = { quantidade: number; total: number; ticketMedio: number|null };
const dataIso = (d: Date) => d.toISOString().slice(0,10);
export function intervaloTicket(data: unknown, modo: unknown) {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error('Informe uma data válida.');
  const referencia = new Date(data+'T12:00:00.000Z');
  if (!Number.isFinite(referencia.getTime()) || dataIso(referencia)!==data) throw new Error('Informe uma data válida.');
  if (modo!=='dia' && modo!=='semana' && modo!=='mes') throw new Error('Escolha dia, semana ou mês.');
  const inicio = new Date(referencia);
  if (modo==='semana') inicio.setUTCDate(inicio.getUTCDate() - (inicio.getUTCDay()+6)%7);
  if (modo==='mes') inicio.setUTCDate(1);
  const fim = new Date(inicio);
  if (modo==='mes') fim.setUTCMonth(fim.getUTCMonth()+1);
  else fim.setUTCDate(fim.getUTCDate()+(modo==='semana'?7:1));
  const dias:string[]=[];
  for (const d=new Date(inicio);d<fim;d.setUTCDate(d.getUTCDate()+1)) dias.push(dataIso(d));
  // O PDV entrou em operação no horário padrão de São Paulo, UTC-3.
  const inicioUtc=(dia:string)=>dia+'T03:00:00';
  return {periodo:modo as PeriodoTicket,inicio:dataIso(inicio),fim:dias[dias.length-1],inicioUtc:inicioUtc(dataIso(inicio)),fimUtc:inicioUtc(dataIso(fim)),dias,limites:dias.slice(1).map(inicioUtc)};
}
export function calcularTicketMedio(quantidade: number,total: number): TotaisTicket {
  const totalCentavos=centavosPdv(total);
  return {quantidade,total:totalCentavos/100,ticketMedio:quantidade>0?Math.round(totalCentavos/quantidade)/100:null};
}
export function resumirTicketDias(dias: string[], linhas:{dia:string;teste:number;quantidade:number;total:number}[]) {
  const registros=dias.map(dia=>{
    const somar=(teste:number)=>{
      const valores=linhas.filter(l=>l.dia===dia && Number(l.teste)===teste);
      return calcularTicketMedio(valores.reduce((s,v)=>s+Number(v.quantidade),0),valores.reduce((s,v)=>s+centavosPdv(Number(v.total)),0)/100);
    };
    return {dia,real:somar(0),teste:somar(1)};
  });
  const agregar=(tipo:'real'|'teste')=>calcularTicketMedio(registros.reduce((s,r)=>s+r[tipo].quantidade,0),registros.reduce((s,r)=>s+centavosPdv(r[tipo].total),0)/100);
  return {dias:registros,real:agregar('real'),teste:agregar('teste')};
}
