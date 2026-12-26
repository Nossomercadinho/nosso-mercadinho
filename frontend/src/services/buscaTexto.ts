// Ignora acentos e caixa somente na comparação; mantém a grafia no cadastro.
export function normalizarBusca(valor: unknown): string {
  return String(valor ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
