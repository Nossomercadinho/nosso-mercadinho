// Normalização exclusiva para pesquisa: nunca altera nomes armazenados.
export function normalizarBusca(valor: unknown): string {
  return String(valor ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
