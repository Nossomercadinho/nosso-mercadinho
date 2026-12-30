import { calcularTicketMedio, intervaloTicket, resumirTicketDias } from '../domain/ticket-medio';
import db from '../database/database';
import { randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { TIPOS_MOVIMENTO, operadorValido, saldoMovimento, somarFormas, diaPdv, ORIGEM_FECHAMENTO_PDV, centavosPdv, horarioConferenciaPendente, pdvExclusivoMatriz, operadorVendaAuditada, modoTestePdv, vendaTesteSql } from '../domain/pdv-operacao';
import { buscarFechamento, salvarFechamento } from './fechamento-diario.service';
import { UsuarioAcesso, lojaPermitida, listarLojasPermitidas, obterUsuarioAcesso } from './acessos.service';

function run(sql: string, params: any[] = []) {
  return new Promise<{ lastID: number; changes: number }>((resolve, reject) => {
    db.run(sql, params, function (err) { err ? reject(err) : resolve({ lastID: this.lastID, changes: this.changes }); });
  });
}
function get<T = any>(sql: string, params: any[] = []) {
  return new Promise<T | undefined>((resolve, reject) => {
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(row as T | undefined));
  });
}
function all<T = any>(sql: string, params: any[] = []) {
  return new Promise<T[]>((resolve, reject) => {
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows as T[]));
  });
}
const arredondar = (valor: number) => Math.round((valor + Number.EPSILON) * 100) / 100;

let estrutura: Promise<void> | undefined;
export function garantirEstruturaCaixas() {
  if (!estrutura) estrutura = prepararEstrutura().catch(error => { estrutura = undefined; throw error; });
  return estrutura;
}
async function prepararEstrutura() {
  await run(`CREATE TABLE IF NOT EXISTS pdv_cancelamento_autorizacao (
    loja_id INTEGER PRIMARY KEY REFERENCES lojas(id),
    senha_hash TEXT NOT NULL,
    tentativas INTEGER NOT NULL DEFAULT 0,
    bloqueado_ate TEXT,
    atualizado_em TEXT NOT NULL
  )`);
  await run(`CREATE TABLE IF NOT EXISTS vendas_correcoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venda_id INTEGER NOT NULL REFERENCES vendas(id),
    usuario_id INTEGER REFERENCES usuarios(id),
    motivo TEXT NOT NULL, dados_antes TEXT NOT NULL, dados_depois TEXT NOT NULL,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_vendas_correcoes_venda ON vendas_correcoes(venda_id)');

  await run(`CREATE TABLE IF NOT EXISTS contas_receber (
    id INTEGER PRIMARY KEY AUTOINCREMENT, venda_id INTEGER UNIQUE REFERENCES vendas(id),
    cliente_id INTEGER NOT NULL REFERENCES clientes(id), valor_original REAL NOT NULL,
    valor_pago REAL NOT NULL DEFAULT 0, saldo REAL NOT NULL, status TEXT NOT NULL DEFAULT 'ABERTO',
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    loja_id INTEGER REFERENCES lojas(id), origem TEXT
  )`);
  const colunasContas=await all<any>('PRAGMA table_info(contas_receber)');
  if (!colunasContas.some(c=>c.name==='loja_id')) await run('ALTER TABLE contas_receber ADD COLUMN loja_id INTEGER REFERENCES lojas(id)');
  if (!colunasContas.some(c=>c.name==='origem')) await run('ALTER TABLE contas_receber ADD COLUMN origem TEXT');

  await run(`
    CREATE TABLE IF NOT EXISTS contas_receber_recebimentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conta_receber_id INTEGER NOT NULL,
      cliente_id INTEGER NOT NULL,
      venda_id INTEGER,
      valor REAL NOT NULL,
      forma_pagamento TEXT NOT NULL,
      executor_id INTEGER,
      usuario_id INTEGER,
      observacao TEXT,
      recebido_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (conta_receber_id) REFERENCES contas_receber(id),
      FOREIGN KEY (cliente_id) REFERENCES clientes(id),
      FOREIGN KEY (venda_id) REFERENCES vendas(id),
      FOREIGN KEY (executor_id) REFERENCES executores(id),
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    )
  `);
  await run(`CREATE TABLE IF NOT EXISTS caixas_sessoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    loja_id INTEGER NOT NULL REFERENCES lojas(id),
    local_id INTEGER NOT NULL REFERENCES locais_estoque(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    loja_nome TEXT NOT NULL, local_nome TEXT NOT NULL, usuario_nome TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ABERTO' CHECK(status IN ('ABERTO', 'FECHADO')),
    aberto_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    fechado_em TEXT, fechado_por_id INTEGER REFERENCES usuarios(id), fechado_por_nome TEXT,
    saldo_inicial REAL NOT NULL CHECK(saldo_inicial >= 0),
    valor_contado REAL, valor_esperado REAL, diferenca REAL,
    quantidade_vendas INTEGER, total_vendas REAL, resumo_json TEXT,
    observacao_abertura TEXT, observacao_fechamento TEXT
  )`);
  await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_caixas_usuario_aberto ON caixas_sessoes(usuario_id) WHERE status = 'ABERTO'");
  await run('CREATE INDEX IF NOT EXISTS idx_caixas_loja_abertura ON caixas_sessoes(loja_id, aberto_em)');
  const colunasVendas = await all<any>('PRAGMA table_info(vendas)');
  if (!colunasVendas.some(c => c.name === 'caixa_sessao_id')) {
    await run('ALTER TABLE vendas ADD COLUMN caixa_sessao_id INTEGER REFERENCES caixas_sessoes(id)');
  }
  await run('CREATE INDEX IF NOT EXISTS idx_vendas_caixa_sessao ON vendas(caixa_sessao_id)');
  const colunasFinanceiro = await all<any>('PRAGMA table_info(financeiro_lancamentos)');
  if (!colunasFinanceiro.some(c => c.name === 'caixa_sessao_id')) await run('ALTER TABLE financeiro_lancamentos ADD COLUMN caixa_sessao_id INTEGER REFERENCES caixas_sessoes(id)');
  await run('CREATE UNIQUE INDEX IF NOT EXISTS idx_financeiro_caixa_sessao ON financeiro_lancamentos(caixa_sessao_id) WHERE caixa_sessao_id IS NOT NULL');
  const colunasExecutores = await all<any>('PRAGMA table_info(executores)');
  if (!colunasExecutores.some(c => c.name === 'usuario_id')) {
    await run('ALTER TABLE executores ADD COLUMN usuario_id INTEGER REFERENCES usuarios(id)');
  }
  await run('CREATE UNIQUE INDEX IF NOT EXISTS idx_executor_usuario ON executores(usuario_id) WHERE usuario_id IS NOT NULL');
}

// A single SQLite connection must not interleave a sale and its cash closing.
// The queue also protects against double clicks and parallel barcode submissions.
let fila: Promise<unknown> = Promise.resolve();
const contextoBloqueio = new AsyncLocalStorage<{ transacao: boolean }>();
export async function comBloqueioBanco<T>(acao: () => Promise<T>): Promise<T> {
  if (contextoBloqueio.getStore()) return acao();
  const anterior = fila;
  let liberar!: () => void;
  fila = new Promise<void>(resolve => { liberar = resolve; });
  await anterior;
  try { return await contextoBloqueio.run({ transacao: false }, acao); }
  finally { liberar(); }
}
export async function transacaoCaixa<T>(acao: () => Promise<T>): Promise<T> {
  return comBloqueioBanco(async () => {
    const contexto = contextoBloqueio.getStore()!;
    if (contexto.transacao) return acao();
    await run('BEGIN IMMEDIATE TRANSACTION');
    contexto.transacao = true;
    try { const resultado = await acao(); await run('COMMIT'); return resultado; }
    catch (error) { try { await run('ROLLBACK'); } catch {} throw error; }
    finally { contexto.transacao = false; }
  });
}

const selecao = `SELECT cs.id, cs.loja_id AS lojaId, cs.local_id AS localId,
  cs.usuario_id AS usuarioId, cs.loja_nome AS lojaNome, cs.local_nome AS localNome,
  cs.usuario_nome AS usuarioNome, cs.status, cs.aberto_em AS abertoEm,
  cs.fechado_em AS fechadoEm, cs.fechado_por_id AS fechadoPorId,
  cs.fechado_por_nome AS fechadoPorNome, cs.saldo_inicial AS saldoInicial,
  cs.valor_contado AS valorContado, cs.valor_esperado AS valorEsperado,
  cs.diferenca, cs.quantidade_vendas AS quantidadeVendas, cs.total_vendas AS totalVendas,
  (SELECT fl.id FROM financeiro_lancamentos fl WHERE fl.caixa_sessao_id = cs.id LIMIT 1) AS financeiroLancamentoId,
  cs.observacao_abertura AS observacaoAbertura, cs.observacao_fechamento AS observacaoFechamento
  FROM caixas_sessoes cs`;

export async function obterSessaoAberta(usuarioId: number) {
  await garantirEstruturaCaixas();
  return (await get<any>(`${selecao} WHERE cs.usuario_id = ? AND cs.status = 'ABERTO'`, [usuarioId])) || null;
}
async function matriz(lojaId: number) {
  return (await get<any>('SELECT tipo FROM lojas WHERE id = ?', [lojaId]))?.tipo === 'MATRIZ';
}
export async function operadoresMatriz(lojaId: number) {
  const config = await get<any>("SELECT descricao FROM auditoria_operacoes WHERE modulo='PDV' AND acao='CONFIG_OPERADORES_PDV' AND entidade='lojas' AND entidade_id=? ORDER BY id DESC LIMIT 1", [lojaId]);
  if (config) return JSON.parse(config.descricao) as string[];
  return (process.env.PDV_OPERADORES_MATRIZ || '').split('|').map(nome=>nome.trim()).filter(Boolean);
}
export async function loginCaixaMatriz(lojaId: number) {
  const config = await get<any>("SELECT descricao FROM auditoria_operacoes WHERE modulo='PDV' AND acao='CONFIG_LOGIN_PDV' AND entidade='lojas' AND entidade_id=? ORDER BY id DESC LIMIT 1",[lojaId]);
  if (!config) return null;
  const id=Number(JSON.parse(config.descricao).usuarioId);
  const conta=await get<any>('SELECT id,email,ativo FROM usuarios WHERE id=?',[id]);
  return { id, email: conta?.email || 'Conta do caixa indisponível', ativa: Number(conta?.ativo)===1 };
}
export async function exigirLoginCaixa(lojaId:number, usuarioId:number) {
  const conta=await loginCaixaMatriz(lojaId);
  if (conta && (!conta.ativa || conta.id!==usuarioId)) throw new Error('Este PDV só pode operar com o login '+conta.email+'. Use a conta do caixa.');
}
export async function configurarOperadores(usuario: UsuarioAcesso, lojaId: number, nomes: unknown, loginCaixa?: unknown) {
  if (!usuario.permissoes.includes('usuarios') || !usuario.permissoes.includes('pdv') || !lojaPermitida(usuario,lojaId) || !await matriz(lojaId)) throw new Error('Apenas administração autorizada pode configurar operadores da Matriz.');
  if (!Array.isArray(nomes) || nomes.length < 1 || nomes.length > 30 || nomes.some(n=>typeof n !== 'string' || !n.trim() || n.trim().length>80)) throw new Error('Informe nomes válidos de operadores.');
  const lista = [...new Set(nomes.map(n=>String(n).trim()))];
  return transacaoCaixa(async()=>{
    let contaNova: UsuarioAcesso | null = null;
    if (loginCaixa !== undefined) {
      if (typeof loginCaixa !== 'string' || !loginCaixa.trim()) throw new Error('Informe o login fixo do caixa.');
      const linha=await get<any>('SELECT id FROM usuarios WHERE LOWER(email)=? AND ativo=1',[loginCaixa.trim().toLowerCase()]);
      contaNova=linha ? await obterUsuarioAcesso(Number(linha.id)) : null;
      if (!contaNova || !contaNova.permissoes.includes('pdv') || !lojaPermitida(contaNova,lojaId) || contaNova.permissoes.some(p=>['usuarios','financeiro','contas'].includes(p))) throw new Error('Escolha uma conta ativa do PDV da Matriz, sem acesso administrativo ou financeiro.');
      const atual=await loginCaixaMatriz(lojaId);
      if (atual?.id!==contaNova.id && await get("SELECT id FROM caixas_sessoes WHERE loja_id=? AND status='ABERTO' LIMIT 1",[lojaId])) throw new Error('Encerre o caixa em andamento antes de trocar o login fixo.');
    }
    const executor = await obterExecutorUsuario(usuario);
    if (contaNova) await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','CONFIG_LOGIN_PDV','lojas',?,?)",[executor.id,usuario.id,lojaId,JSON.stringify({usuarioId:contaNova.id})]);
    await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','CONFIG_OPERADORES_PDV','lojas',?,?)", [executor.id,usuario.id,lojaId,JSON.stringify(lista)]);
    return lista;
  });
}
async function caixaNovoPdv(id: number) {
  return Boolean(await get("SELECT id FROM auditoria_operacoes WHERE modulo='PDV' AND acao='ABERTURA_PDV_MATRIZ' AND entidade='caixas_sessoes' AND entidade_id=? LIMIT 1",[id]));
}
export async function operadorSessao(id: number) {
  const r = await get<any>("SELECT descricao FROM auditoria_operacoes WHERE modulo = 'PDV' AND acao = 'OPERADOR_CAIXA' AND entidade = 'caixas_sessoes' AND entidade_id = ? ORDER BY id DESC LIMIT 1", [id]);
  return r?.descricao || null;
}
async function auditarCaixa(usuario: UsuarioAcesso, id: number, acao: string, descricao: string) {
  const executor = await obterExecutorUsuario(usuario);
  await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV',?,'caixas_sessoes',?,?)", [executor.id, usuario.id, acao, id, descricao]);
}
async function ultimaConferencia(id: number) {
  const r = await get<any>("SELECT descricao FROM auditoria_operacoes WHERE modulo='PDV' AND acao='CONFERENCIA_PROGRAMADA' AND entidade='caixas_sessoes' AND entidade_id=? ORDER BY id DESC LIMIT 1", [id]);
  return r ? JSON.parse(r.descricao) : null;
}
export async function conferenciaPendente(id: number, abertoEm: string) {
  return horarioConferenciaPendente(abertoEm, await ultimaConferencia(id));
}
export async function exigirConferenciaEmDia(id: number, abertoEm: string) {
  const pendente = await conferenciaPendente(id, abertoEm);
  if (pendente) throw new Error('Confirmação obrigatória das ' + pendente.horario + '. Confirme quem está operando antes de continuar.');
}
export async function statusConferencia(usuario: UsuarioAcesso, id: number) {
  const sessao = await obterSessaoAberta(usuario.id);
  if (!sessao || Number(sessao.id) !== id || !lojaPermitida(usuario, Number(sessao.lojaId)) || !await matriz(Number(sessao.lojaId))) throw new Error('Caixa não disponível.');
  return { pendente: await conferenciaPendente(id, sessao.abertoEm), caixaAnterior: diaPdv(sessao.abertoEm) !== diaPdv() };
}
export async function conferirCaixaProgramado(usuario: UsuarioAcesso, id: number, dados: any) {
  return transacaoCaixa(async () => {
    const sessao = await obterSessaoAberta(usuario.id);
    if (!sessao || Number(sessao.id) !== id || !lojaPermitida(usuario, Number(sessao.lojaId)) || !await matriz(Number(sessao.lojaId)) || !await caixaNovoPdv(id)) throw new Error('Caixa inválido.');
    const pendente = await conferenciaPendente(id,sessao.abertoEm);
    if (!pendente) throw new Error('Não existe confirmação obrigatória pendente. Atualize a tela.');
    if (dados.dia !== pendente.dia || dados.horario !== pendente.horario) throw new Error('O horário da confirmação mudou. Atualize a tela.');
    const operador = operadorValido(dados.operador, await operadoresMatriz(Number(sessao.lojaId)));
    await auditarCaixa(usuario,id,'OPERADOR_CAIXA',operador);
    await auditarCaixa(usuario,id,'CONFERENCIA_PROGRAMADA',JSON.stringify({...pendente,operador}));
    return { sessao: await comResumo(sessao), conferido: pendente };
  });
}
export async function selecionarOperadorCaixa(usuario: UsuarioAcesso, id: number, operador: unknown) {
  return transacaoCaixa(async () => {
    const sessao = await obterSessaoAberta(usuario.id);
    if (!sessao || Number(sessao.id) !== id || !lojaPermitida(usuario, Number(sessao.lojaId))) throw new Error('Caixa não pertence ao seu acesso.');
    if (!await matriz(Number(sessao.lojaId))) throw new Error('Seleção de operador exclusiva da Matriz.');
    await auditarCaixa(usuario, id, 'OPERADOR_CAIXA', operadorValido(operador, await operadoresMatriz(Number(sessao.lojaId))));
    return comResumo(sessao);
  });
}
export async function exigirSessaoAberta(usuario: UsuarioAcesso) {
  const sessao = await obterSessaoAberta(usuario.id);
  if (!sessao) throw new Error('Abra o caixa da Matriz antes de iniciar uma venda.');
  if (!lojaPermitida(usuario, Number(sessao.lojaId))) throw new Error('Você não tem mais acesso ao mercado deste caixa. Solicite à administração o encerramento do acesso.');
  const local = await get<any>(`SELECT le.id FROM locais_estoque le JOIN lojas l ON l.id = le.loja_id
    WHERE le.id = ? AND le.loja_id = ? AND le.ativo = 1 AND le.permite_venda = 1 AND l.ativo = 1`, [sessao.localId, sessao.lojaId]);
  if (!local) throw new Error('O mercado ou local deste caixa está desativado para vendas.');
  const ehMatriz = await matriz(Number(sessao.lojaId));
  if (pdvExclusivoMatriz() && !ehMatriz) throw new Error('PDV exclusivo da Matriz. Encerre o caixa legado sem novas vendas.');
  if (ehMatriz) {
    if (!await caixaNovoPdv(sessao.id)) throw new Error('Caixa anterior à implantação. Encerre-o sem gerar novo fechamento diário.');
    await exigirLoginCaixa(Number(sessao.lojaId),usuario.id);
    if (diaPdv(sessao.abertoEm) !== diaPdv()) throw new Error('O caixa é de outro dia. Encerre-o antes de vender.');
    operadorValido(await operadorSessao(sessao.id));
    await exigirConferenciaEmDia(sessao.id, sessao.abertoEm);
  }
  return { ...sessao, matriz: ehMatriz };
}

export type ResumoCaixa = {
  quantidadeVendas: number; totalVendas: number; ticketMedio?:number|null;
  porForma: { formaPagamento: string; total: number }[];
  entradasPorForma?: { formaPagamento:string;total:number }[]; recebimentosPorForma?: { formaPagamento:string;total:number }[]; totalEntradas?:number; totalAPrazo?:number; maquininhaLaranja?:number; maquininhaAmarela?:number;
  dinheiro: number; valorEsperado: number; movimentos?: { tipo: string; valor: number; motivo: string; operador: string; data: string; usuarioId: number }[]; conferidos?: Record<string, number>; conferidosMaquinas?: {laranja:number;amarela:number}; retiradaFinal?:number; saldoAposRetirada?:number; valorEsperadoAntesRetirada?:number;
};
const dataSql=(d:string)=>d.replace('T',' ').slice(0,19);
async function recebimentosPeriodo(lojaId:number,inicio:string,fim:string){
  const linhas=await all<any>(`SELECT r.forma_pagamento AS formaPagamento, SUM(r.valor) AS total
    FROM contas_receber_recebimentos r JOIN contas_receber cr ON cr.id=r.conta_receber_id LEFT JOIN vendas v ON v.id=cr.venda_id
    WHERE COALESCE(cr.loja_id,v.loja_id)=? AND (cr.venda_id IS NULL OR v.status='CONCLUIDA') AND SUBSTR(REPLACE(r.recebido_em,'T',' '),1,19)>=? AND SUBSTR(REPLACE(r.recebido_em,'T',' '),1,19)<?
    GROUP BY r.forma_pagamento`,[lojaId,dataSql(inicio),dataSql(fim)]);
  return linhas.map(p=>({formaPagamento:String(p.formaPagamento),total:arredondar(Number(p.total))}));
}
function juntarEntradas(...listas:{formaPagamento:string;total:number}[][]){
  const formas=new Map<string,number>();
  for(const f of listas.flat())if(f.formaPagamento!=='A_PRAZO')formas.set(f.formaPagamento,(formas.get(f.formaPagamento)||0)+centavosPdv(f.total));
  return [...formas].map(([formaPagamento,centavos])=>({formaPagamento,total:centavos/100}));
}
function totaisMaquinas(formas:{formaPagamento:string;total:number}[]){
  const somar=(chaves:string[])=>arredondar(formas.filter(f=>chaves.includes(f.formaPagamento)).reduce((s,f)=>s+f.total,0));
  return {maquininhaLaranja:somar(['PIX','DEBITO_LARANJA','CREDITO_LARANJA']),maquininhaAmarela:somar(['DEBITO_AMARELA','CREDITO_AMARELA','VALE_ALIMENTACAO'])};
}
export async function resumoSessao(sessao: any): Promise<ResumoCaixa> {
  if (sessao.status === 'FECHADO') {
    const salvo = await get<any>('SELECT resumo_json FROM caixas_sessoes WHERE id = ?', [sessao.id]);
    if (salvo?.resumo_json) {const r=JSON.parse(salvo.resumo_json) as ResumoCaixa;return {...r,ticketMedio:calcularTicketMedio(r.quantidadeVendas,r.totalVendas).ticketMedio};}
  }
  const vendas = await get<any>(`SELECT COUNT(*) AS quantidade, COALESCE(SUM(valor_total),0) AS total
    FROM vendas WHERE caixa_sessao_id = ? AND status = 'CONCLUIDA'`, [sessao.id]);
  const formas = await all<any>(`SELECT vp.forma_pagamento AS formaPagamento, COALESCE(SUM(vp.valor),0) AS total
    FROM venda_pagamentos vp JOIN vendas v ON v.id = vp.venda_id
    WHERE v.caixa_sessao_id = ? AND v.status = 'CONCLUIDA'
    GROUP BY vp.forma_pagamento ORDER BY vp.forma_pagamento`, [sessao.id]);
  const porForma = formas.map(p => ({ formaPagamento: String(p.formaPagamento), total: arredondar(Number(p.total)) }));
  const recebimentosPorForma=await matriz(Number(sessao.lojaId)) && await caixaNovoPdv(sessao.id)
    ?await recebimentosPeriodo(Number(sessao.lojaId),sessao.abertoEm,sessao.fechadoEm||new Date(Date.now()+1000).toISOString()):[];
  const entradasPorForma=juntarEntradas(porForma,recebimentosPorForma);
  const dinheiro = entradasPorForma.filter(p => p.formaPagamento === 'DINHEIRO').reduce((s, p) => s + p.total, 0);
  const registros = await all<any>("SELECT descricao, criado_em AS data, usuario_sessao_id AS usuarioId FROM auditoria_operacoes WHERE modulo = 'PDV' AND acao = 'MOVIMENTO_CAIXA' AND entidade = 'caixas_sessoes' AND entidade_id = ? ORDER BY id", [sessao.id]);
  const movimentos = registros.map(r => ({ ...JSON.parse(r.descricao), data: r.data, usuarioId: Number(r.usuarioId) }));
  const saldo = movimentos.reduce((total, m) => total + centavosPdv(saldoMovimento(m.tipo, m.valor)), 0) / 100;
  return { quantidadeVendas: Number(vendas?.quantidade || 0), totalVendas: arredondar(Number(vendas?.total || 0)), ticketMedio:calcularTicketMedio(Number(vendas?.quantidade||0),Number(vendas?.total||0)).ticketMedio,
    porForma, recebimentosPorForma, entradasPorForma, totalEntradas:arredondar(entradasPorForma.reduce((s,p)=>s+p.total,0)),
    totalAPrazo:arredondar(porForma.filter(p=>p.formaPagamento==='A_PRAZO').reduce((s,p)=>s+p.total,0)), ...totaisMaquinas(entradasPorForma),
    dinheiro: arredondar(dinheiro), valorEsperado: arredondar(Number(sessao.saldoInicial) + dinheiro + saldo), ...(movimentos.length ? { movimentos } : {}) };
}
async function comResumo(sessao: any) {
  const resumo = await resumoSessao(sessao);
  const ehMatriz = await matriz(Number(sessao.lojaId));
  return { ...sessao, operador: await operadorSessao(sessao.id), conferenciaPendente: ehMatriz && sessao.status === 'ABERTO' ? await conferenciaPendente(sessao.id, sessao.abertoEm) : null, matriz: ehMatriz, modoTeste: ehMatriz && await caixaNovoPdv(sessao.id) && modoTestePdv(sessao.abertoEm), legado: ehMatriz && !await caixaNovoPdv(sessao.id), diaOperacional: diaPdv(sessao.abertoEm), caixaAnterior: diaPdv(sessao.abertoEm) !== diaPdv(), quantidadeVendas: resumo.quantidadeVendas, totalVendas: resumo.totalVendas, ticketMedio:resumo.ticketMedio, valorEsperado: resumo.valorEsperado, totalEntradas:resumo.totalEntradas, totalAPrazo:resumo.totalAPrazo, maquininhaLaranja:resumo.maquininhaLaranja, maquininhaAmarela:resumo.maquininhaAmarela, conferidosMaquinas:resumo.conferidosMaquinas, retiradaFinal:resumo.retiradaFinal, saldoAposRetirada:resumo.saldoAposRetirada };
}
function permiteHistoricoCompleto(usuario: UsuarioAcesso) { return usuario.permissoes.includes('caixas'); }
async function idsLojasHistorico(usuario: UsuarioAcesso) {
  const lojas = await all<{ id: number }>(usuario.acessoTodasLojas
    ? 'SELECT id FROM lojas'
    : 'SELECT l.id FROM lojas l JOIN usuario_lojas ul ON ul.loja_id = l.id WHERE ul.usuario_id = ?',
    usuario.acessoTodasLojas ? [] : [usuario.id]);
  return lojas.map(loja => Number(loja.id));
}
async function podeLerSessao(usuario: UsuarioAcesso, sessao: any) {
  // An owner must still be able to count and close a cash drawer if the store
  // was deactivated while they were working. Other history stays store-scoped.
  if (sessao.status === 'ABERTO' && Number(sessao.usuarioId) === usuario.id) return true;
  return (await idsLojasHistorico(usuario)).includes(Number(sessao.lojaId))
    && (Number(sessao.usuarioId) === usuario.id || permiteHistoricoCompleto(usuario));
}
export async function contextoCaixas(usuario: UsuarioAcesso) {
  await garantirEstruturaCaixas();
  const lojasPermitidas = await listarLojasPermitidas(usuario);
  const lojas = [];
  for (const loja of lojasPermitidas) {
    const ehMatriz = await matriz(loja.id);
    if (pdvExclusivoMatriz() && !ehMatriz) continue;
    const locais = await all<any>(`SELECT id,nome FROM locais_estoque WHERE loja_id = ? AND ativo = 1 AND permite_venda = 1 ORDER BY nome COLLATE NOCASE`, [loja.id]);
    if (locais.length) lojas.push({ id: loja.id, nome: loja.nome, matriz: ehMatriz, locais });
  }
  const aberta = await obterSessaoAberta(usuario.id);
  // Keep one's own open session visible if access was removed, so it can be closed.
  const lojaMatriz = lojas.find(l=>l.matriz);
  const conta=lojaMatriz ? await loginCaixaMatriz(lojaMatriz.id) : null;
  return { lojas, loginCaixa: conta ? {email:conta.email, autorizado:conta.ativa && usuario.id===conta.id} : null, operadores: lojaMatriz ? await operadoresMatriz(lojaMatriz.id) : [], podeConfigurarOperadores: usuario.permissoes.includes('usuarios') && usuario.permissoes.includes('pdv'), sessao: aberta ? await comResumo(aberta) : null };
}
export async function listarSessoesCaixa(usuario: UsuarioAcesso, lojaId?: number) {
  await garantirEstruturaCaixas();
  const ids = await idsLojasHistorico(usuario);
  if (lojaId && !ids.includes(lojaId)) throw new Error('Você não tem acesso a este mercado.');
  if (!ids.length) return [];
  const where = [`cs.loja_id IN (${ids.map(() => '?').join(',')})`];
  const params: any[] = [...ids];
  if (lojaId) { where.push('cs.loja_id = ?'); params.push(lojaId); }
  if (!permiteHistoricoCompleto(usuario)) { where.push('cs.usuario_id = ?'); params.push(usuario.id); }
  const sessoes = await all<any>(`${selecao} WHERE ${where.join(' AND ')} ORDER BY cs.aberto_em DESC, cs.id DESC LIMIT 500`, params);
  return Promise.all(sessoes.map(comResumo));
}
// Indicador comercial, somente leitura: não usa entradas financeiras, baixas
// de fiado, pagamentos, lançamentos manuais ou movimentações do caixa.
export async function relatorioTicketMedioPdv(usuario:UsuarioAcesso, lojaId:number, data:unknown=diaPdv(), periodo:unknown='dia') {
  await garantirEstruturaCaixas();
  if (!Number.isSafeInteger(lojaId) || lojaId<1 || !(await idsLojasHistorico(usuario)).includes(lojaId) || !await matriz(lojaId)) throw new Error('Relatório disponível somente para a Matriz autorizada.');
  const intervalo=intervaloTicket(data,periodo);
  const horario="SUBSTR(REPLACE(v.criado_em,' ','T'),1,19)";
  // Limites UTC explícitos evitam depender do fuso do servidor SQLite/Postgres.
  const casos=intervalo.limites.map(()=>`WHEN ${horario} < ? THEN ?`);
  const agrupamento=casos.length ? `CASE ${casos.join(' ')} ELSE ? END` : '?';
  const parametrosDias=intervalo.limites.flatMap((limite,i)=>[limite,intervalo.dias[i]]);
  parametrosDias.push(intervalo.fim);
  const parametros:any[]=[...parametrosDias,lojaId,intervalo.inicioUtc,intervalo.fimUtc];
  const restricao=permiteHistoricoCompleto(usuario)?'':' AND cs.usuario_id=?';
  if(restricao)parametros.push(usuario.id);
  const linhas=await all<{dia:string;teste:number;quantidade:number;total:number}>(`
    WITH classificadas AS (
      SELECT ${agrupamento} AS dia, CASE WHEN ${vendaTesteSql()} THEN 1 ELSE 0 END AS teste, v.valor_total AS valor
      FROM vendas v JOIN caixas_sessoes cs ON cs.id=v.caixa_sessao_id AND cs.loja_id=v.loja_id
      WHERE v.loja_id=? AND v.status='CONCLUIDA' AND ${horario}>=? AND ${horario}<?${restricao}
        AND EXISTS (SELECT 1 FROM auditoria_operacoes a WHERE a.modulo='PDV' AND a.acao='ABERTURA_PDV_MATRIZ' AND a.entidade='caixas_sessoes' AND a.entidade_id=cs.id)
    )
    SELECT dia,teste,COUNT(*) AS quantidade,COALESCE(SUM(valor),0) AS total FROM classificadas GROUP BY dia,teste
  `,parametros);
  return {periodo:intervalo.periodo,inicio:intervalo.inicio,fim:intervalo.fim,...resumirTicketDias(intervalo.dias,linhas)};
}

// Consulta somente de leitura, por dia civil de São Paulo e exclusivamente da Matriz.
export async function historicoVendasPdv(usuario: UsuarioAcesso, data: unknown = diaPdv(), pagina: unknown = 1) {
  await garantirEstruturaCaixas();
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error('Informe uma data válida.');
  const inicio = new Date(data + 'T00:00:00-03:00');
  if (!Number.isFinite(inicio.getTime()) || diaPdv(inicio) !== data) throw new Error('Informe uma data válida.');
  const numeroPagina = Number(pagina);
  if (!Number.isSafeInteger(numeroPagina) || numeroPagina < 1 || numeroPagina > 100000) throw new Error('Página inválida.');
  const limite = 50;
  const ids = await idsLojasHistorico(usuario);
  const vazio = { data, pagina: numeroPagina, totalPaginas: 1, quantidade: 0, realTotal: 0, testeTotal: 0, totalDespesas:0, despesas:[], vendas: [] };
  if (!ids.length) return vazio;
  const fim = new Date(inicio.getTime() + 86400000);
  const where = [`v.loja_id IN (${ids.map(() => '?').join(',')})`,
    "REPLACE(v.criado_em,' ','T') >= ?", "REPLACE(v.criado_em,' ','T') < ?"];
  const params: any[] = [...ids, inicio.toISOString().slice(0,19), fim.toISOString().slice(0,19)];
  if (!permiteHistoricoCompleto(usuario)) { where.push('cs.usuario_id = ?'); params.push(usuario.id); }
  const base = `FROM vendas v JOIN lojas l ON l.id=v.loja_id AND l.tipo='MATRIZ'
    JOIN caixas_sessoes cs ON cs.id=v.caixa_sessao_id AND cs.loja_id=v.loja_id WHERE ${where.join(' AND ')}`;
  // As despesas são movimentos físicos já descontados por resumoSessao.
  // O histórico diário consulta o mesmo registro, sem criar outra saída.
  const movimentos=await all<any>(`SELECT a.id,a.entidade_id AS caixaId,a.descricao,a.criado_em AS data
    FROM auditoria_operacoes a JOIN caixas_sessoes cs ON cs.id=a.entidade_id
    JOIN lojas l ON l.id=cs.loja_id AND l.tipo='MATRIZ'
    WHERE a.modulo='PDV' AND a.acao='MOVIMENTO_CAIXA' AND a.entidade='caixas_sessoes'
    AND cs.loja_id IN (${ids.map(()=>'?').join(',')}) AND REPLACE(a.criado_em,' ','T')>=? AND REPLACE(a.criado_em,' ','T')<?
    ${permiteHistoricoCompleto(usuario)?'':'AND cs.usuario_id=?'} ORDER BY a.criado_em DESC,a.id DESC`,
    [...ids,inicio.toISOString().slice(0,19),fim.toISOString().slice(0,19),...(permiteHistoricoCompleto(usuario)?[]:[usuario.id])]);
  const despesas=movimentos.map(({descricao,...m})=>({...m,...JSON.parse(descricao)}))
    .filter(m=>m.tipo==='DESPESA').map(m=>({id:m.id,caixaId:m.caixaId,data:m.data,valor:arredondar(Number(m.valor)),motivo:m.motivo,operador:m.operador}));
  const totalDespesas=despesas.reduce((total,d)=>total+centavosPdv(d.valor),0)/100;
  const teste = vendaTesteSql();
  const resumo = await get<any>(`SELECT COUNT(*) AS quantidade,
    COALESCE(SUM(CASE WHEN v.status='CONCLUIDA' AND NOT (${teste}) THEN v.valor_total ELSE 0 END),0) AS realTotal,
    COALESCE(SUM(CASE WHEN v.status='CONCLUIDA' AND (${teste}) THEN v.valor_total ELSE 0 END),0) AS testeTotal ${base}`, params);
  const vendas = await all<any>(`SELECT v.id,v.status,v.valor_total AS total,v.criado_em AS data,v.observacao,v.caixa_sessao_id AS caixaId,
    CASE WHEN ${teste} THEN 1 ELSE 0 END AS modoTeste,
    CASE WHEN EXISTS(SELECT 1 FROM contas_receber cr WHERE cr.venda_id=v.id) THEN 1 ELSE 0 END AS dividaRegistrada,
    (SELECT a.descricao FROM auditoria_operacoes a WHERE a.modulo='PDV' AND a.acao='VENDA' AND a.entidade='vendas' AND a.entidade_id=v.id ORDER BY a.id DESC LIMIT 1) AS operadorAuditoria
    ${base} ORDER BY REPLACE(v.criado_em,' ','T') DESC,v.id DESC LIMIT ? OFFSET ?`, [...params, limite, (numeroPagina-1)*limite]);
  const quantidade = Number(resumo?.quantidade || 0);
  const resposta = { ...vazio, despesas,totalDespesas, quantidade, totalPaginas: Math.max(1, Math.ceil(quantidade/limite)), realTotal: arredondar(Number(resumo?.realTotal||0)), testeTotal: arredondar(Number(resumo?.testeTotal||0)) };
  if (!vendas.length) return resposta;
  const vendaIds = vendas.map(v=>v.id);
  const marcas = vendaIds.map(()=>'?').join(',');
  const itens = await all<any>(`SELECT venda_id AS vendaId,id,descricao,quantidade,preco_unitario AS precoUnitario,subtotal FROM venda_itens WHERE venda_id IN (${marcas}) ORDER BY id`, vendaIds);
  const pagamentos = await all<any>(`SELECT venda_id AS vendaId,id,forma_pagamento AS formaPagamento,valor FROM venda_pagamentos WHERE venda_id IN (${marcas}) ORDER BY id`, vendaIds);
  return {...resposta, vendas: vendas.map(({operadorAuditoria,...v})=>({...v, modoTeste: Number(v.modoTeste)===1, dividaRegistrada:Number(v.dividaRegistrada)===1,
    operador: operadorVendaAuditada(operadorAuditoria), itens: itens.filter(i=>Number(i.vendaId)===Number(v.id)),
    pagamentos: pagamentos.filter(p=>Number(p.vendaId)===Number(v.id))}))};
}
export async function detalheSessaoCaixa(usuario: UsuarioAcesso, id: number) {
  await garantirEstruturaCaixas();
  const sessao = await get<any>(`${selecao} WHERE cs.id = ?`, [id]);
  if (!sessao || !await podeLerSessao(usuario, sessao)) throw new Error('Caixa não encontrado ou sem permissão para consulta.');
  const resumo = await resumoSessao(sessao);
  const operadoresHistorico = await all<any>("SELECT descricao AS operador,usuario_sessao_id AS usuarioId,criado_em AS data FROM auditoria_operacoes WHERE modulo='PDV' AND acao='OPERADOR_CAIXA' AND entidade='caixas_sessoes' AND entidade_id=? ORDER BY id", [sessao.id]);
  const conferencias = await all<any>("SELECT descricao, usuario_sessao_id AS usuarioId, criado_em AS data FROM auditoria_operacoes WHERE modulo='PDV' AND acao='CONFERENCIA_PROGRAMADA' AND entidade='caixas_sessoes' AND entidade_id=? ORDER BY id", [sessao.id]);
  const ajustesPreco = await all<any>("SELECT id,descricao,usuario_sessao_id AS usuarioId,criado_em AS data FROM auditoria_operacoes WHERE modulo='PDV' AND acao='AJUSTE_PRECO_MATRIZ' AND entidade='caixas_sessoes' AND entidade_id=? ORDER BY id",[sessao.id]);
  const limitesIniciais = await all<any>("SELECT id,descricao,usuario_sessao_id AS usuarioId,criado_em AS data FROM auditoria_operacoes WHERE modulo='PDV' AND acao='LIMITE_INICIAL_CLIENTE' AND entidade='caixas_sessoes' AND entidade_id=? ORDER BY id",[sessao.id]);
  const limitesAlterados = await all<any>("SELECT id,descricao,usuario_sessao_id AS usuarioId,criado_em AS data FROM auditoria_operacoes WHERE modulo='PDV' AND acao='ALTERACAO_LIMITE_CLIENTE' AND entidade='caixas_sessoes' AND entidade_id=? ORDER BY id",[sessao.id]);
  const vendas = await all<any>(`SELECT v.id,v.status,v.valor_total AS total,v.criado_em AS data,v.observacao,
    (SELECT a.descricao FROM auditoria_operacoes a WHERE a.modulo='PDV' AND a.acao='VENDA' AND a.entidade='vendas' AND a.entidade_id=v.id ORDER BY a.id DESC LIMIT 1) AS operadorAuditoria,
    (SELECT a.descricao FROM auditoria_operacoes a WHERE a.modulo='PDV' AND a.acao='AUTORIZACAO_EXCESSO_CREDITO' AND a.entidade='vendas' AND a.entidade_id=v.id ORDER BY a.id DESC LIMIT 1) AS autorizacaoCreditoJson
    FROM vendas v WHERE v.caixa_sessao_id=? ORDER BY v.criado_em,v.id`, [id]);
  return { sessao: await comResumo(sessao), resumo, operadoresHistorico, conferencias: conferencias.map(r=>({...JSON.parse(r.descricao),usuarioId:r.usuarioId,data:r.data})),
    ajustesPrecoHistorico: ajustesPreco.map(({id,descricao,usuarioId,data})=>({...JSON.parse(descricao),id,usuarioId,data})),
    limitesIniciaisHistorico: limitesIniciais.map(({id,descricao,usuarioId,data})=>({...JSON.parse(descricao),id,usuarioId,data})),
    limitesAlteradosHistorico: limitesAlterados.map(({id,descricao,usuarioId,data})=>({...JSON.parse(descricao),id,usuarioId,data})),
    vendasHistorico: vendas.map(({operadorAuditoria,autorizacaoCreditoJson,...v})=>({...v,operador:operadorVendaAuditada(operadorAuditoria),autorizacaoCredito:autorizacaoCreditoJson ? JSON.parse(autorizacaoCreditoJson) : null})) };
}
function moedaValida(valor: unknown, nome: string) {
  if ((typeof valor !== 'number' && typeof valor !== 'string') || String(valor).trim() === '') throw new Error(`Informe ${nome}.`);
  const n = Number(String(valor).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 999999999.99) throw new Error(`Informe ${nome} válido, maior ou igual a zero.`);
  return arredondar(n);
}
function observacao(valor: unknown) { return String(valor || '').trim().slice(0, 1000) || null; }
export async function abrirCaixa(usuario: UsuarioAcesso, dados: any) {
  await garantirEstruturaCaixas();
  const lojaId = Number(dados.lojaId), localId = Number(dados.localId);
  const saldoInicial = moedaValida(dados.saldoInicial, 'um saldo inicial');
  if (!Number.isSafeInteger(lojaId) || lojaId < 1 || !lojaPermitida(usuario, lojaId)) throw new Error('Você não tem acesso a este mercado.');
  return transacaoCaixa(async () => {
    const atual = await obterUsuarioAcesso(usuario.id);
    if (!atual || !atual.permissoes.includes('pdv') || !lojaPermitida(atual, lojaId)) throw new Error('Seu acesso ao PDV ou a este mercado foi alterado. Entre novamente para atualizar suas permissões.');
    if (await obterSessaoAberta(usuario.id)) throw new Error('Você já possui um caixa aberto. Encerre-o antes de trocar de mercado.');
    const local = await get<any>(`SELECT le.id, le.nome AS localNome, l.nome AS lojaNome
      FROM locais_estoque le JOIN lojas l ON l.id = le.loja_id
      WHERE le.id = ? AND le.loja_id = ? AND le.ativo = 1 AND le.permite_venda = 1 AND l.ativo = 1`, [localId, lojaId]);
    if (!local) throw new Error('Local de venda não disponível neste mercado.');
    const ehMatriz = await matriz(lojaId);
    if (pdvExclusivoMatriz() && !ehMatriz) throw new Error('A abertura do PDV é exclusiva da Matriz.');
    if (ehMatriz) await exigirLoginCaixa(lojaId,atual.id);
    const operador = ehMatriz ? operadorValido(dados.operador, await operadoresMatriz(lojaId)) : null;
    if (ehMatriz && !modoTestePdv()) {
      const fechamento = await buscarFechamento(diaPdv(),lojaId);
      if (fechamento && !String(fechamento.observacao || '').startsWith(ORIGEM_FECHAMENTO_PDV)) throw new Error('Já existe fechamento manual de hoje. Inicie o PDV em data sem fechamento manual ou concilie com a administração.');
    }
    if (ehMatriz) {
      const abertos = await all<any>(`${selecao} WHERE cs.loja_id=? AND cs.local_id=? AND cs.status='ABERTO'`,[lojaId,localId]);
      for (const ca of abertos) {
        // Legacy drawers with no sales and a prior daily closing do not represent an active register.
        // Leave them untouched; require the original user to review and close in history.
        if (await caixaNovoPdv(ca.id) || diaPdv(ca.abertoEm)===diaPdv() || (await resumoSessao(ca)).quantidadeVendas>0 || !await buscarFechamento(diaPdv(ca.abertoEm),lojaId)) throw new Error('Já existe um caixa aberto neste local que exige conferência. Encerre-o no acesso responsável.');
      }
    }
    const inserido = await run(`INSERT INTO caixas_sessoes (loja_id,local_id,usuario_id,loja_nome,local_nome,usuario_nome,saldo_inicial,observacao_abertura)
      VALUES (?,?,?,?,?,?,?,?)`, [lojaId, localId, atual.id, local.lojaNome, local.localNome, atual.nome, saldoInicial, observacao(dados.observacao)]);
    if (operador) {
      await auditarCaixa(atual, inserido.lastID, 'ABERTURA_PDV_MATRIZ', operador);
      await auditarCaixa(atual, inserido.lastID, 'OPERADOR_CAIXA', operador);
    }
    return comResumo(await get<any>(`${selecao} WHERE cs.id = ?`, [inserido.lastID]));
  });
}
export async function movimentarCaixa(usuario: UsuarioAcesso, id: number, dados: any) {
  return transacaoCaixa(async () => {
    const sessao = await exigirSessaoAberta(usuario);
    if (Number(sessao.id) !== id || !await matriz(Number(sessao.lojaId))) throw new Error('Caixa inválido para movimentação.');
    const tipo = String(dados.tipo), valor = moedaValida(dados.valor, 'o valor da movimentação');
    const motivo = observacao(dados.motivo);
    if (!TIPOS_MOVIMENTO.includes(tipo) || valor <= 0 || !motivo) throw new Error('Informe tipo, valor positivo e motivo da movimentação.');
    const operador = operadorValido(await operadorSessao(id));
    if (dados.operador !== operador) throw new Error('Confirme o operador atual antes de movimentar o caixa.');
    const resumo = await resumoSessao(sessao);
    if (valor > resumo.valorEsperado && saldoMovimento(tipo, valor) < 0) throw new Error('Retirada maior que o saldo esperado do caixa.');
    await auditarCaixa(usuario, id, 'MOVIMENTO_CAIXA', JSON.stringify({ tipo, valor, motivo, operador }));
    return { sessao: await comResumo(sessao) };
  });
}
async function fechamentoAutomatico(sessao: any, usuario: UsuarioAcesso) {
  return atualizarFechamentoPdvDia(Number(sessao.lojaId),diaPdv(sessao.abertoEm),usuario.id);
}
async function atualizarFechamentoPdvDia(lojaId:number,dataReferencia:string,usuarioId:number,apenasExistente=false){
  if(dataReferencia<='2026-12-31')return null;
  const atual = await buscarFechamento(dataReferencia,lojaId);
  if(apenasExistente && (!atual || !String(atual.observacao||'').startsWith(ORIGEM_FECHAMENTO_PDV)))return null;
  if (atual && !String(atual.observacao || '').startsWith(ORIGEM_FECHAMENTO_PDV)) throw new Error('Já existe fechamento manual nesta data. A administração deve conciliá-lo antes de fechar o PDV; nenhum histórico foi alterado.');
  const limite = new Date(dataReferencia + 'T00:00:00.000Z');
  limite.setUTCDate(limite.getUTCDate() + 2);
  const sessoes = await all<any>(`${selecao} WHERE cs.loja_id = ? AND cs.status = 'FECHADO' AND cs.aberto_em >= ? AND cs.aberto_em < ?`, [lojaId,dataReferencia,limite.toISOString()]);
  const formas = new Map<string, number>();
  for (const item of sessoes.filter(s => diaPdv(s.abertoEm) === dataReferencia)) {
    if (!await caixaNovoPdv(item.id)) continue;
    const r = await resumoSessao(item);
    for (const f of r.porForma.filter(p=>p.formaPagamento!=='A_PRAZO')) formas.set(f.formaPagamento, (formas.get(f.formaPagamento) || 0) + centavosPdv(f.total));
  }
  // Recebimentos pertencem à data do pagamento (UTC-3), independentemente da data da venda.
  const inicio=new Date(dataReferencia+'T03:00:00.000Z'),fim=new Date(inicio.getTime()+86400000);
  for(const f of await recebimentosPeriodo(lojaId,inicio.toISOString(),fim.toISOString()))if(f.formaPagamento!=='A_PRAZO')formas.set(f.formaPagamento,(formas.get(f.formaPagamento)||0)+centavosPdv(f.total));
  const valores = somarFormas([...formas].map(([formaPagamento,total]) => ({ formaPagamento,total: total / 100 })));
  return salvarFechamento({ ...valores, dataReferencia, lojaId, usuarioId,
    observacao: ORIGEM_FECHAMENTO_PDV + ' Entradas recebidas da Matriz; vendas a prazo não são entradas até o pagamento.',
    motivoAlteracao: 'Atualização automática de caixas encerrados', origemPdv: true });
}
// Uma baixa posterior ao fechamento atualiza somente um fechamento automático
// do mesmo dia. Nunca toca fechamento manual ou período de teste.
export async function atualizarFechamentoAposRecebimento(lojaId:number,usuarioId:number,data:Date=new Date()){
  if(await matriz(lojaId))await atualizarFechamentoPdvDia(lojaId,diaPdv(data),usuarioId,true);
}
export async function fecharCaixa(usuario: UsuarioAcesso, id: number, dados: any) {
  await garantirEstruturaCaixas();
  const valorContado = moedaValida(dados.valorContado, 'o valor em dinheiro contado');
  return transacaoCaixa(async () => {
    const sessao = await get<any>(`${selecao} WHERE cs.id = ?`, [id]);
    if (!sessao || Number(sessao.usuarioId) !== usuario.id) throw new Error('Somente o responsável pela abertura pode encerrar este caixa.');
    if (sessao.status !== 'ABERTO') throw new Error('Este caixa já foi encerrado.');
    const resumo = await resumoSessao(sessao);

    let diferenca = arredondar(valorContado - resumo.valorEsperado);
    const ehMatriz = await matriz(Number(sessao.lojaId));
    if (ehMatriz) {
      const operador = operadorValido(await operadorSessao(id));
      if (dados.operador !== operador) throw new Error('Confirme o operador atual antes de fechar o caixa.');
      const entradas = resumo.entradasPorForma||resumo.porForma;
      let divergencia = diferenca !== 0;
      if (Object.prototype.hasOwnProperty.call(dados,'conferidosMaquinas')) {
        if (dados.contadoAposRetirada !== true) throw new Error('Atualize o atalho do PDV para informar o dinheiro contado separado da retirada.');
        // Conferência em duas maquininhas, sem inventar valores por modalidade.
        const conferidosMaquinas = {
          laranja: moedaValida(dados.conferidosMaquinas?.laranja, 'o valor conferido da máquina laranja'),
          amarela: moedaValida(dados.conferidosMaquinas?.amarela, 'o valor conferido da máquina amarela'),
        };
        // A retirada final já está separada do dinheiro contado. Conferir a soma
        // dos dois contra o esperado antes da retirada, sem repetir sangrias.
        const retiradaFinal = moedaValida(dados.retiradaFinal, 'o valor da retirada no fechamento');
        const esperadoAntes = resumo.valorEsperado;
        resumo.valorEsperadoAntesRetirada = esperadoAntes;
        resumo.valorEsperado = (centavosPdv(esperadoAntes)-centavosPdv(retiradaFinal))/100;
        diferenca = (centavosPdv(valorContado)+centavosPdv(retiradaFinal)-centavosPdv(esperadoAntes))/100;
        const esperados = totaisMaquinas(entradas);
        divergencia = diferenca !== 0
          || centavosPdv(conferidosMaquinas.laranja) !== centavosPdv(esperados.maquininhaLaranja)
          || centavosPdv(conferidosMaquinas.amarela) !== centavosPdv(esperados.maquininhaAmarela);
        resumo.conferidosMaquinas = conferidosMaquinas;
        resumo.retiradaFinal = retiradaFinal;
        resumo.saldoAposRetirada = valorContado;
      } else {
        // Compatibilidade com o atalho antigo caso o expediente já esteja aberto.
        const conferidos: Record<string, number> = {};
        for (const forma of entradas.filter(f => !['DINHEIRO','A_PRAZO'].includes(f.formaPagamento))) {
          conferidos[forma.formaPagamento] = moedaValida(dados.conferidos?.[forma.formaPagamento], 'o valor conferido em ' + forma.formaPagamento);
        }
        divergencia ||= entradas.some(f => conferidos[f.formaPagamento] !== undefined && centavosPdv(conferidos[f.formaPagamento]) !== centavosPdv(f.total));
        resumo.conferidos = conferidos;
      }
      if (divergencia && !observacao(dados.observacao)) throw new Error('Informe o motivo da divergência antes de fechar o caixa.');
    }
    await run(`UPDATE caixas_sessoes SET status = 'FECHADO', fechado_em = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      fechado_por_id = ?, fechado_por_nome = ?, valor_contado = ?, valor_esperado = ?, diferenca = ?,
      quantidade_vendas = ?, total_vendas = ?, resumo_json = ?, observacao_fechamento = ? WHERE id = ? AND status = 'ABERTO'`,
      [usuario.id, usuario.nome, valorContado, resumo.valorEsperado, diferenca, resumo.quantidadeVendas, resumo.totalVendas,
        JSON.stringify(resumo), observacao(dados.observacao), id]);
    const fechado = await get<any>(`${selecao} WHERE cs.id = ?`, [id]);
    const fechamentoDiario = ehMatriz && await caixaNovoPdv(id) ? await fechamentoAutomatico(fechado, usuario) : null;
    return { sessao: await comResumo(fechado), resumo, fechamentoDiario };
  });
}

export async function obterExecutorUsuario(usuario: UsuarioAcesso) {
  await garantirEstruturaCaixas();
  return transacaoCaixa(async () => {
  let executor = await get<any>('SELECT id,nome FROM executores WHERE usuario_id = ?', [usuario.id]);
  if (!executor) {
    await run(`INSERT OR IGNORE INTO executores (codigo,nome,ativo,usuario_id) VALUES (?,?,1,?)`, [`OPERADOR_${usuario.id}_${randomBytes(8).toString('hex')}`, usuario.nome, usuario.id]);
    executor = await get<any>('SELECT id,nome FROM executores WHERE usuario_id = ?', [usuario.id]);
  }
  if (!executor) throw new Error('Não foi possível identificar o operador autenticado.');
  await run('UPDATE executores SET nome = ?, ativo = 1 WHERE id = ?', [usuario.nome, executor.id]);
  return { id: Number(executor.id), nome: usuario.nome };
  });
}
