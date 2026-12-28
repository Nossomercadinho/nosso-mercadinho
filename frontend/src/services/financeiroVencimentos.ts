/** Accounts are due according to the local business calendar, not UTC. */
export function dataSaoPaulo(agora = new Date()): string {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(agora);
  const obter = (tipo: string) => partes.find(parte => parte.type === tipo)?.value;
  return `${obter('year')}-${obter('month')}-${obter('day')}`;
}

export type ContaVencimento = {
  tipo: string;
  status: string;
  status_visual?: string;
  descricao?: string;
  data_vencimento: string;
  valor_original: number | string;
  valor_baixado?: number | string | null;
  baixas_por_data?: { data: string; valor: number }[];
};

function centavos(valor: number | string | null | undefined): number {
  const numero = Number(valor ?? 0);
  return Number.isFinite(numero) ? Math.round(numero * 100) : 0;
}

function saidaReal(conta: ContaVencimento): boolean {
  return conta.tipo === 'SAIDA' &&
    !String(conta.descricao || '').trim().toUpperCase().startsWith('FECHAMENTO DE CAIXA');
}

export function saldoPendenteCentavos(conta: ContaVencimento): number {
  if (!saidaReal(conta) || conta.status !== 'PENDENTE') return 0;
  return Math.max(0, centavos(conta.valor_original) - centavos(conta.valor_baixado));
}

export function contaVencida(conta: ContaVencimento, hoje = dataSaoPaulo()): boolean {
  const vencimento = String(conta.data_vencimento || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(vencimento) &&
    vencimento < hoje && saldoPendenteCentavos(conta) > 0;
}

/** Preserve the API status for non-payables, but do not trust a stale
 * overdue flag on paid, cancelled, today's or future bills. */
export function statusFinanceiroVisual(conta: ContaVencimento, hoje = dataSaoPaulo()): string {
  if (!saidaReal(conta)) return conta.status_visual || conta.status;
  if (conta.status !== 'PENDENTE') return conta.status;
  if (contaVencida(conta, hoje)) return 'ATRASADO';
  if (String(conta.data_vencimento || '').slice(0, 10) === hoje && saldoPendenteCentavos(conta) > 0) return 'VENCE_HOJE';
  return 'PENDENTE';
}

export function resumirContasVencidas(contas: ContaVencimento[], hoje = dataSaoPaulo()) {
  let quantidade = 0;
  let saldo = 0;
  for (const conta of contas) {
    if (!contaVencida(conta, hoje)) continue;
    quantidade++;
    saldo += saldoPendenteCentavos(conta);
  }
  return { quantidade, saldo: saldo / 100 };
}

export type ResumoContasVencidas = ReturnType<typeof resumirContasVencidas>;


/** A baixa só muda a lista depois de confirmada pelo servidor.
 * Preserva campos da listagem que não existem no retorno de detalhe. */
export function aplicarBaixaConfirmada<T extends ContaVencimento & { id: number; valor_baixado?: number; data_ultima_baixa?: string | null }>(
  contas: T[], id: number, confirmado: unknown,
): T[] {
  if (!confirmado || typeof confirmado !== 'object') return contas;
  const baixa = confirmado as Record<string, unknown>;
  const status = baixa.status;
  const valorBaixado = baixa.valor_baixado;
  if (Number(baixa.id) !== id ||
      (status !== 'PENDENTE' && status !== 'PAGO' && status !== 'RECEBIDO') ||
      (typeof valorBaixado !== 'number' && typeof valorBaixado !== 'string') ||
      String(valorBaixado).trim() === '' || !Number.isFinite(Number(valorBaixado)) ||
      Number(valorBaixado) < 0) return contas;
  return contas.map(conta => conta.id === id ? {
    ...conta,
    status,
    status_visual: status,
    valor_baixado: Number(valorBaixado),
    data_ultima_baixa: typeof baixa.data_ultima_baixa === 'string' ? baixa.data_ultima_baixa : conta.data_ultima_baixa,
    baixas_por_data: Array.isArray(baixa.baixas_por_data) ? baixa.baixas_por_data.filter(item => item && typeof item.data === 'string' && Number.isFinite(Number(item.valor))).map(item => ({ data: item.data, valor: Number(item.valor) })) : conta.baixas_por_data
  } : conta);
}

export type CriterioPeriodoFinanceiro = 'AUTOMATICO' | 'BAIXA' | 'VENCIMENTO';

export function dataNoPeriodo(data: string | null | undefined, inicio: string, fim: string): boolean {
  const dia = String(data || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) && (!inicio || dia >= inicio) && (!fim || dia <= fim);
}

export function baixasNoPeriodo(conta: ContaVencimento, inicio: string, fim: string) {
  if (conta.status === 'CANCELADO') return [];
  return (conta.baixas_por_data || []).filter(baixa => dataNoPeriodo(baixa.data, inicio, fim));
}

export function totalBaixasNoPeriodoCentavos(conta: ContaVencimento, inicio: string, fim: string): number {
  return baixasNoPeriodo(conta, inicio, fim).reduce((total, baixa) => total + centavos(baixa.valor), 0);
}

export function contaNoPeriodo(conta: ContaVencimento, inicio: string, fim: string, criterio: CriterioPeriodoFinanceiro): boolean {
  const vencimento = dataNoPeriodo(conta.data_vencimento, inicio, fim);
  if (criterio === 'VENCIMENTO') return vencimento;
  const houveBaixa = baixasNoPeriodo(conta, inicio, fim).some(baixa => centavos(baixa.valor) > 0);
  if (criterio === 'BAIXA') return houveBaixa;
  if (!inicio && !fim) return true; // histórico completo conserva até registros legados sem data de baixa.
  return houveBaixa || ((conta.status === 'PENDENTE' || conta.status === 'CANCELADO') && vencimento);
}
