// Variação física do fundo: dinheiro remanescente menos o fundo de abertura.
// Não inclui retirada final e não representa a divergência de conferência.
export function calcularVariacaoCaixa(inicial: number, final: number | string | null | undefined): number | null {
  if (final == null || (typeof final === 'string' && !final.trim())) return null;
  const inicio = Number(inicial), fim = Number(final);
  if (!Number.isFinite(inicio) || !Number.isFinite(fim)) return null;
  return (Math.round(fim * 100) - Math.round(inicio * 100)) / 100;
}
export function exibirVariacaoCaixa(valor: number | null): string {
  return valor === null ? '—' : valor.toLocaleString('pt-BR', { style:'currency', currency:'BRL', signDisplay:'exceptZero' });
}
