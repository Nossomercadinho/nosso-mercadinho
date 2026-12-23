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
