// Distribui o total em centavos para não criar diferenças de arredondamento.
// As parcelas informadas explicitamente têm prioridade; somente o que faltar
// é destinado à forma principal. Não envia parcelas de valor zero.
export function calcularPagamentoPdv<F extends string>(
  total: number,
  formaPrincipal: F,
  parcelas: readonly {forma:F;valor:string}[],
) {
  const totalCentavos = Math.round(total*100);
  const centavosPorForma = new Map<F,number>();
  let erro = '';
  let informadoCentavos = 0;
  for (const parcela of parcelas) {
    const valor = Number(parcela.valor.replace(',','.'));
    const centavos = Math.round(valor*100);
    if (!parcela.valor.trim() || !Number.isSafeInteger(centavos) || centavos<=0) {
      erro ||= 'Informe um valor positivo em cada parcela do pagamento misto.';
      continue;
    }
    if (parcela.forma==='A_PRAZO' || formaPrincipal==='A_PRAZO') {
      erro ||= 'Venda a prazo não pode ser combinada com outras formas de pagamento.';
    }
    informadoCentavos += centavos;
    centavosPorForma.set(parcela.forma,(centavosPorForma.get(parcela.forma)||0)+centavos);
  }
  const restanteCentavos = totalCentavos-informadoCentavos;
  if (restanteCentavos<0) erro ||= 'O valor informado nas parcelas ultrapassa o total da venda.';
  if (!Number.isSafeInteger(totalCentavos) || totalCentavos<=0) erro ||= 'Adicione produtos à venda.';
  if (restanteCentavos>0) {
    centavosPorForma.set(formaPrincipal,(centavosPorForma.get(formaPrincipal)||0)+restanteCentavos);
  }
  return {
    erro,
    informado: informadoCentavos/100,
    restante: restanteCentavos/100,
    dinheiro: ([...centavosPorForma].find(([forma])=>forma==='DINHEIRO')?.[1]||0)/100,
    pagamentos: erro ? [] : [...centavosPorForma].map(([forma,centavos])=>({forma,valor:centavos/100})),
  };
}
