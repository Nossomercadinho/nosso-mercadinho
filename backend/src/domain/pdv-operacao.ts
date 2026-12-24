export const FORMAS_PDV = ['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO', 'DEBITO_LARANJA', 'CREDITO_LARANJA', 'DEBITO_AMARELA', 'CREDITO_AMARELA', 'VALE_ALIMENTACAO', 'A_PRAZO'];
export const TIPOS_MOVIMENTO = ['SUPRIMENTO', 'SANGRIA', 'TROCA', 'DESPESA'];
export const ORIGEM_FECHAMENTO_PDV = '[PDV-AUTOMATICO]';
const fuso = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
export const diaPdv = (data: string | Date = new Date()) => fuso.format(typeof data === 'string' ? new Date(data) : data);
export const centavosPdv = (n: number) => Math.round((n + Number.EPSILON) * 100);
export function operadorValido(valor: unknown, operadores?: string[]) {
  if (typeof valor !== 'string' || !valor.trim() || (operadores && !operadores.includes(valor))) throw new Error('Selecione quem está operando o caixa da Matriz.');
  return String(valor);
}
export function saldoMovimento(tipo: string, valor: number) {
  return tipo === 'SUPRIMENTO' ? valor : ['SANGRIA', 'DESPESA'].includes(tipo) ? -valor : 0;
}
export function somarFormas(formas: { formaPagamento: string; total: number }[]) {
  const valores = { dinheiro: 0, pix: 0, debito: 0, credito: 0, aPrazo: 0, outros: 0 };
  for (const f of formas) {
    const chave = f.formaPagamento === 'DINHEIRO' ? 'dinheiro' : f.formaPagamento === 'PIX' ? 'pix' :
      f.formaPagamento.startsWith('DEBITO') ? 'debito' : f.formaPagamento.startsWith('CREDITO') ? 'credito' : f.formaPagamento === 'A_PRAZO' ? 'aPrazo' : 'outros';
    valores[chave] += centavosPdv(Number(f.total));
  }
  return Object.fromEntries(Object.entries(valores).map(([k,v]) => [k,v / 100])) as typeof valores;
}
