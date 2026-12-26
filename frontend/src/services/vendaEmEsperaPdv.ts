export type VendaEmEspera<T> = {
  itens: T[];
  observacao: string;
  operador: string;
  aguardandoDesde: string;
};

type Armazenamento = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function chaveVendaEmEspera(caixaId: number, usuarioId: number, lojaId: number) {
  return `pdv:espera:v1:${lojaId}:${caixaId}:${usuarioId}`;
}
export function lerVendaEmEspera<T>(storage: Armazenamento, chave: string): VendaEmEspera<T> | null {
  const texto = storage.getItem(chave);
  if (texto === null) return null;
  const venda = JSON.parse(texto);
  if (!venda || !Array.isArray(venda.itens) || venda.itens.length === 0 || typeof venda.observacao !== 'string' || typeof venda.operador !== 'string' || typeof venda.aguardandoDesde !== 'string') {
    throw new Error('Venda em espera inválida.');
  }
  return venda;
}
export function guardarVendaEmEspera<T>(storage: Armazenamento, chave: string, venda: VendaEmEspera<T>) {
  if (!venda.itens.length) throw new Error('Adicione produtos antes de colocar em espera.');
  if (lerVendaEmEspera<T>(storage, chave)) throw new Error('Já existe uma venda em espera.');
  storage.setItem(chave, JSON.stringify(venda));
}
export function retirarVendaEmEspera<T>(storage: Armazenamento, chave: string): VendaEmEspera<T> | null {
  const venda = lerVendaEmEspera<T>(storage, chave);
  if (venda) storage.removeItem(chave);
  return venda;
}
