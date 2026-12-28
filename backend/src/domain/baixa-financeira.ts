/** Valores monetários são comparados em centavos para evitar erros de ponto flutuante. */
export function validarBaixaFinanceira(tipo: string, valorInformado: unknown, saldoInformado: unknown, data: unknown) {
  const valor = Number(valorInformado);
  const saldo = Number(saldoInformado);
  const centavos = Math.round(valor * 100);
  const saldoCentavos = Math.round(saldo * 100);
  if (!Number.isSafeInteger(centavos) || centavos <= 0 || !Number.isFinite(valor) ||
      Math.abs(valor * 100 - centavos) > 0.000001) {
    throw new Error('Informe um valor de baixa válido, com até duas casas decimais.');
  }
  if (!Number.isSafeInteger(saldoCentavos) || saldoCentavos <= 0) {
    throw new Error('Este lançamento já está totalmente baixado.');
  }
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    throw new Error('Informe a data do pagamento/recebimento.');
  }
  const dataVerificada = new Date(data + 'T00:00:00Z');
  if (!Number.isFinite(dataVerificada.getTime()) || dataVerificada.toISOString().slice(0, 10) !== data) {
    throw new Error('Informe uma data de pagamento/recebimento válida.');
  }
  const acrescimoCentavos = Math.max(0, centavos - saldoCentavos);
  if (acrescimoCentavos > 0 && tipo !== 'SAIDA') {
    throw new Error(`O valor informado é maior que o saldo em aberto de R$ ${(saldoCentavos / 100).toFixed(2)}.`);
  }
  return { valor: centavos / 100, acrescimo: acrescimoCentavos / 100, quitado: centavos >= saldoCentavos };
}
