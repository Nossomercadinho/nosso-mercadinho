// Distribui o total em centavos para não criar diferenças de arredondamento.
// As parcelas informadas explicitamente têm prioridade; somente o que faltar
// é destinado à forma principal. Não envia parcelas de valor zero.
export function calcularPagamentoPdv<F extends string>(
  total: number,
  formaPrincipal: F | null,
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
    informadoCentavos += centavos;
    centavosPorForma.set(parcela.forma,(centavosPorForma.get(parcela.forma)||0)+centavos);
  }
  const restanteCentavos = totalCentavos-informadoCentavos;
  if (restanteCentavos<0) erro ||= 'O valor informado nas parcelas ultrapassa o total da venda.';
  if (!Number.isSafeInteger(totalCentavos) || totalCentavos<=0) erro ||= 'Adicione produtos à venda.';
  const faltaForma = restanteCentavos>0 && !formaPrincipal;
  if (faltaForma) erro ||= 'Escolha a forma de pagamento para o valor restante.';
  if (restanteCentavos>0 && formaPrincipal) {
    centavosPorForma.set(formaPrincipal,(centavosPorForma.get(formaPrincipal)||0)+restanteCentavos);
  }
  return {
    erro,
    faltaForma,
    informado: informadoCentavos/100,
    restante: restanteCentavos/100,
    dinheiro: ([...centavosPorForma].find(([forma])=>forma==='DINHEIRO')?.[1]||0)/100,
    pagamentos: erro ? [] : [...centavosPorForma].map(([forma,centavos])=>({forma,valor:centavos/100})),
  };
}

// A forma escolhida vira uma parcela editável; a próxima deve ser escolhida
// pelo operador, sem sugerir ou selecionar automaticamente nenhum meio.
export function prepararProximaParcelaPdv<F extends string>(
  total: number,
  formaPrincipal: F | null,
  parcelas: readonly {forma:F;valor:string}[],
) {
  if (!formaPrincipal) return null;
  const atual = calcularPagamentoPdv(total,formaPrincipal,parcelas);
  if (atual.erro || atual.restante<=0 || parcelas.length>=5) return null;
  return {
    formaPrincipal:null,
    parcelas:[...parcelas,{forma:formaPrincipal,valor:parcelas.length ? atual.restante.toFixed(2).replace('.',',') : ''}],
  };
}
