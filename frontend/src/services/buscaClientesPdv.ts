// Prioriza o início do nome e de sobrenomes; não altera os registros retornados.
export function ordenarClientesBuscaPdv<T extends {nome: string}>(clientes: T[], termo: string): T[] {
  const normalizar = (valor: string) => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const q = normalizar(termo);
  const prioridade = (nome: string) => {
    const n = normalizar(nome);
    return n.startsWith(q) ? 0 : n.split(/\s+/).some(palavra => palavra.startsWith(q)) ? 1 : 2;
  };
  return [...clientes].sort((a,b) => prioridade(a.nome) - prioridade(b.nome) || a.nome.localeCompare(b.nome,'pt-BR',{sensitivity:'base'}));
}
