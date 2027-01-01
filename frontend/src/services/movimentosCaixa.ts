export type MovimentoCaixa = { tipo: string; valor: number; motivo?: string; operador?: string; data?: string; usuarioId?: number };
// Os valores já vêm do histórico de movimentos do caixa. Soma em centavos
// apenas para exibição; o saldo esperado continua vindo do servidor.
export function totaisMovimentosCaixa(movimentos: MovimentoCaixa[] = []) {
  const soma = (tipo: string) => movimentos.filter(m => m.tipo === tipo).reduce((total, m) => total + Math.round(Number(m.valor) * 100), 0) / 100;
  return { sangrias: soma('SANGRIA'), suprimentos: soma('SUPRIMENTO'), despesas: soma('DESPESA') };
}

// Reconstitui os recebimentos conferidos (não o saldo da gaveta). Sangrias e
// despesas retiraram dinheiro; suprimentos adicionaram dinheiro não vendido.
export function calcularTotalConferidoCaixa(
  inicial: number, contado: string, retirada: string, laranja: string, amarela: string,
  movimentos: ReturnType<typeof totaisMovimentosCaixa>,
): number | null {
  const valores = [contado,retirada,laranja,amarela];
  if (valores.some(v=>!v.trim() || !Number.isFinite(Number(v.replace(',','.'))) || Number(v.replace(',','.'))<0)) return null;
  const centavos=(v:number|string)=>Math.round(Number(String(v).replace(',','.'))*100);
  if (![inicial,movimentos.sangrias,movimentos.suprimentos,movimentos.despesas].every(v=>Number.isFinite(Number(v)))) return null;
  return (valores.reduce((s,v)=>s+centavos(v),0)-centavos(inicial)+centavos(movimentos.sangrias)+centavos(movimentos.despesas)-centavos(movimentos.suprimentos))/100;
}
