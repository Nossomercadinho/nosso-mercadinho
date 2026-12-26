// Uma nova leitura sobe o item para a primeira posição, preservando a ordem
// relativa dos demais produtos e mantendo apenas uma linha por produto.
export function colocarItemNoTopo<T extends {produtoId: number}>(itens: readonly T[], item: T): T[] {
  return [item, ...itens.filter(anterior => anterior.produtoId !== item.produtoId)];
}
