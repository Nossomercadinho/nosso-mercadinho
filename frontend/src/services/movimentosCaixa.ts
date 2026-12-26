export type MovimentoCaixa = { tipo: string; valor: number; motivo?: string; operador?: string; data?: string; usuarioId?: number };
// Os valores já vêm do histórico de movimentos do caixa. Soma em centavos
// apenas para exibição; o saldo esperado continua vindo do servidor.
export function totaisMovimentosCaixa(movimentos: MovimentoCaixa[] = []) {
  const soma = (tipo: string) => movimentos.filter(m => m.tipo === tipo).reduce((total, m) => total + Math.round(Number(m.valor) * 100), 0) / 100;
  return { sangrias: soma('SANGRIA'), suprimentos: soma('SUPRIMENTO'), despesas: soma('DESPESA') };
}
