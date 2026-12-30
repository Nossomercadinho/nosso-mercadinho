export const FORMAS_PDV = ['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO', 'DEBITO_LARANJA', 'CREDITO_LARANJA', 'DEBITO_AMARELA', 'CREDITO_AMARELA', 'VALE_ALIMENTACAO', 'A_PRAZO'];
export const TIPOS_MOVIMENTO = ['SUPRIMENTO', 'SANGRIA', 'TROCA', 'DESPESA'];
export const ORIGEM_FECHAMENTO_PDV = '[PDV-AUTOMATICO]';
const fuso = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
export const diaPdv = (data: string | Date = new Date()) => fuso.format(typeof data === 'string' ? new Date(data) : data);
// Implantação assistida da Matriz: histórico operacional, não faturamento.
// A data é a do expediente, no fuso de Brasília, mesmo se fechado após meia-noite.
export const FIM_TESTE_PDV = '2026-12-31';
export const modoTestePdv = (abertoEm: string | Date = new Date()) => diaPdv(abertoEm) <= FIM_TESTE_PDV;
// O registro de abertura identifica o novo PDV, sem reclassificar vendas legadas.
// aberto_em é UTC ISO; meia-noite de 01/01 em São Paulo = 03:00 UTC.
export const vendaTesteSql = (alias: 'v' = 'v') => `EXISTS (
  SELECT 1 FROM caixas_sessoes cs_teste
  JOIN auditoria_operacoes a_teste ON a_teste.entidade_id=cs_teste.id
  WHERE cs_teste.id=${alias}.caixa_sessao_id
    AND a_teste.modulo='PDV' AND a_teste.acao='ABERTURA_PDV_MATRIZ' AND a_teste.entidade='caixas_sessoes'
    AND REPLACE(cs_teste.aberto_em,' ','T') < '2027-01-01T03:00:00'
)`;
export const centavosPdv = (n: number) => Math.round((n + Number.EPSILON) * 100);
export function operadorValido(valor: unknown, operadores?: string[]) {
  if (typeof valor !== 'string' || !valor.trim() || (operadores && !operadores.includes(valor))) throw new Error('Selecione quem está operando o caixa da Matriz.');
  return String(valor);
}
export function saldoMovimento(tipo: string, valor: number) {
  return tipo === 'SUPRIMENTO' ? valor : ['SANGRIA', 'DESPESA'].includes(tipo) ? -valor : 0;
}
export function somarFormas(formas: { formaPagamento: string; total: number }[]) {
  const valores = { dinheiro: 0, pix: 0, debito: 0, credito: 0, aPrazo: 0, outros: 0 };
  for (const f of formas) {
    const chave = f.formaPagamento === 'DINHEIRO' ? 'dinheiro' : f.formaPagamento === 'PIX' ? 'pix' :
      f.formaPagamento.startsWith('DEBITO') ? 'debito' : f.formaPagamento.startsWith('CREDITO') ? 'credito' : f.formaPagamento === 'A_PRAZO' ? 'aPrazo' : 'outros';
    valores[chave] += centavosPdv(Number(f.total));
  }
  return Object.fromEntries(Object.entries(valores).map(([k,v]) => [k,v / 100])) as typeof valores;
}

// Produção: frente de caixa exclusiva da Matriz. O opt-in explícito mantém
// testes de compatibilidade de instalações multiloja anteriores.
export const pdvExclusivoMatriz = () => process.env.PDV_PERMITIR_FILIAIS !== '1';
// Dias da semana no calendário da Matriz: 0=domingo, 1=segunda, ... 6=sábado.
// Abertura normal do caixa continua exigindo seleção de operador em todos os dias.
export const HORARIOS_CONFERENCIA_PDV: readonly (readonly string[])[] = [
  [],                                    // Domingo
  ['13:00', '18:00'],   // Segunda
  ['14:00', '19:00'],            // Terça
  ['14:00', '17:00', '19:00'],   // Quarta
  ['14:00', '19:00'],            // Quinta
  ['14:00', '19:00'],            // Sexta
  [],                                    // Sábado
];
const relogioPdv = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function horarioConferenciaPendente(abertoEm: string, ultimo: { dia: string; horario: string } | null, agora = new Date()) {
  const aberto = new Date(abertoEm);
  const dia = diaPdv(agora);
  if (!Number.isFinite(aberto.getTime()) || diaPdv(aberto) !== dia) return null;
  const hora = relogioPdv.format(agora), horaAbertura = relogioPdv.format(aberto);
  // Usa o dia civil de São Paulo, inclusive quando o UTC já virou o dia.
  const diaSemana = new Date(dia + 'T00:00:00Z').getUTCDay();
  const horario = [...(HORARIOS_CONFERENCIA_PDV[diaSemana] || [])].reverse().find(h => h <= hora && h > horaAbertura);
  return horario && !(ultimo?.dia === dia && ultimo.horario >= horario) ? { dia, horario } : null;
}

// O nome selecionado no momento da venda está preservado na auditoria privada.
export function operadorVendaAuditada(descricao: unknown) {
  if (typeof descricao !== 'string') return null;
  const m = descricao.match(/ Operador: (.+)\.$/s);
  return m && m[1] !== 'login' ? m[1] : null;
}

// Códigos internos não comerciais. Somente estes itens aceitam valor total livre.
export const HORTIFRUTI_PDV = ['Batata','Limão','Laranja','Tomate','Alho','Cebola','Mussarela','Presunto','Bacon','Linguiça','Mortadela','Salsichão','Salsicha'].map((nome,i)=>({nome,ean:'991'+String(i+1).padStart(16,'0')}));
export const hortifrutiPdv = (ean:unknown) => HORTIFRUTI_PDV.find(p=>p.ean===String(ean)) || (/^992\d{16}$/.test(String(ean)) ? {ean:String(ean),nome:''} : undefined);
export function podeCadastrarClientePdv(operador:unknown) {
  const nome=String(operador||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/^\s*\d+\s*[-–.]\s*/,'').trim().toUpperCase();
  return nome==='MARCOS' || nome==='ANA FLAVIA';
}
