import { normalizarBusca } from '../domain/busca-texto';
import { textoBuscaSql } from '../database/busca-texto-sql';
import { randomInt } from 'node:crypto';
import { FORMAS_PDV, diaPdv, operadorValido, pdvExclusivoMatriz, operadorVendaAuditada, modoTestePdv, vendaTesteSql, hortifrutiPdv, podeCadastrarClientePdv } from '../domain/pdv-operacao';
import db from '../database/database';
import { garantirEstruturaCaixas, transacaoCaixa, operadorSessao, exigirConferenciaEmDia, exigirLoginCaixa } from './caixas.service';
import { garantirVinculosCadastros, exigirCadastroNaLoja, vincularCadastroNaLoja } from './cadastros-lojas.service';
import { operadorCancelamentoMarcos, verificarSenhaAutorizacaoPdv } from './cancelamento-vendas.service';
import { garantirPrecosCatalogoLoja } from './catalogo-lojas.service';

type AjustePreco = {
  tipo: 'VENDA' | 'MATRIZ';
  precoAnterior: number;
  novoPreco: number;
  motivo?: string;
};
type ItemVendaEntrada = {
  produtoId: number;
  quantidade: number | string;
  ajustePreco?: AjustePreco; // compatibilidade de clientes em atualização
  ajustePrecoId?: number;
  valorHortifruti?: number;
};

type PagamentoVendaEntrada = {
  forma: string;
  valor: number | string;
};

type ClientePrazoEntrada = {
  id?: number;
  nome: string;
  cpf: string;
  telefone: string;
};

type CriarVendaPayload = {
  lojaId: number;
  localId: number;
  executorId: number;
  usuarioId: number;
  caixaSessaoId: number;
  operador?: string;
  itens: ItemVendaEntrada[];
  pagamentos: PagamentoVendaEntrada[];
  observacao?: string;
  autorizarExcessoCredito?: boolean;
  cliente?: ClientePrazoEntrada;
};

function run(sql: string, params: any[] = []) {
  return new Promise<{ lastID: number; changes: number }>((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function get<T = any>(sql: string, params: any[] = []) {
  return new Promise<T | undefined>((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row as T | undefined);
    });
  });
}

function all<T = any>(sql: string, params: any[] = []) {
  return new Promise<T[]>((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows as T[]);
    });
  });
}

function numero(valor: number | string | null | undefined) {
  const n = Number(String(valor ?? 0).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function arredondar(valor: number) {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

function validarAjustePreco(valor: unknown): AjustePreco | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'object' || Array.isArray(valor)) throw new Error('Ajuste de preço inválido.');
  const a = valor as Partial<AjustePreco>;
  if (a.tipo !== 'MATRIZ') throw new Error('O ajuste de preço pelo PDV deve ser permanente na Matriz. Atualize o PDV.');
  const precoValido = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0.01 && n <= 999999999.99 && Math.abs(Math.round(n * 100) - n * 100) < 0.0001;
  if (!precoValido(a.precoAnterior) || !precoValido(a.novoPreco)) throw new Error('Informe um preço válido, positivo e com até duas casas decimais.');
  const motivo = typeof a.motivo === 'string' ? a.motivo.trim().slice(0,300) : '';
  return { tipo:a.tipo, precoAnterior:arredondar(a.precoAnterior), novoPreco:arredondar(a.novoPreco), ...(motivo ? {motivo} : {}) };
}

// Ajuste definitivo solicitado no caixa. A alteração independe da conclusão da venda.
export async function ajustarPrecoMatrizPdv(lojaId:number,localId:number,dados:any,usuarioId:number,executorId:number,caixaSessaoId:number,operador:string) {
  await garantirPrecosCatalogoLoja();
  const produtoId = Number(dados.produtoId);
  const ajuste = validarAjustePreco({...dados,tipo:'MATRIZ'});
  const nomeNovo=dados.nome===undefined?null:String(dados.nome).trim().replace(/\s+/g,' ');
  if (!ajuste || !Number.isSafeInteger(produtoId) || produtoId < 1 || (nomeNovo!==null && (!nomeNovo || nomeNovo.length>200))) throw new Error('Informe nome e preço válidos.');
  return transacaoCaixa(async()=>{
    const sessao = await get<any>("SELECT cs.aberto_em AS abertoEm,l.tipo FROM caixas_sessoes cs JOIN lojas l ON l.id=cs.loja_id JOIN locais_estoque le ON le.id=cs.local_id WHERE cs.id=? AND cs.usuario_id=? AND cs.loja_id=? AND cs.local_id=? AND cs.status='ABERTO' AND l.ativo=1 AND le.ativo=1 AND le.permite_venda=1",[caixaSessaoId,usuarioId,lojaId,localId]);
    if (sessao?.tipo!=='MATRIZ' || diaPdv(sessao.abertoEm)!==diaPdv() || operadorValido(await operadorSessao(caixaSessaoId))!==operador) throw new Error('Abra o caixa da Matriz e confirme o operador.');
    await exigirLoginCaixa(lojaId,usuarioId);
    await exigirConferenciaEmDia(caixaSessaoId,sessao.abertoEm);
    const produto = await get<any>("SELECT p.id,p.ean,p.nome,pl.preco_venda FROM produtos p JOIN produtos_lojas pl ON pl.produto_id=p.id WHERE p.id=? AND p.ativo=1 AND pl.loja_id=? AND pl.ativo=1",[produtoId,lojaId]);
    if (produto && hortifrutiPdv(produto.ean)) throw new Error('Hortifruti não possui preço fixo. Informe o valor na venda.');
    if (!produto || arredondar(numero(produto.preco_venda))!==ajuste.precoAnterior) throw new Error('O preço do catálogo mudou. Remova o produto e adicione novamente para conferir o preço atual.');
    if(nomeNovo!==null && nomeNovo!==produto.nome){
      const nomeAnterior=String(dados.nomeAnterior||'');
      if(nomeAnterior!==produto.nome)throw new Error('O nome do produto mudou. Adicione-o novamente.');
      const alterado=await run('UPDATE produtos SET nome=? WHERE id=? AND nome=?',[nomeNovo,produtoId,nomeAnterior]);
      if(alterado.changes!==1)throw new Error('Nome alterado por outro usuário.');
      await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','AJUSTE_NOME_PRODUTO','produtos',?,?)",[executorId,usuarioId,produtoId,JSON.stringify({nomeAnterior,nomeNovo,operador,lojaId,caixaSessaoId})]);
    }
    if(ajuste.novoPreco===ajuste.precoAnterior)return {produto:await buscarProdutoPdv(produto.ean,lojaId,localId),ajustePrecoId:null};
    const atualizado = await run("UPDATE produtos_lojas SET preco_venda=?,precos_personalizados=1,atualizado_em=CURRENT_TIMESTAMP WHERE produto_id=? AND loja_id=? AND ativo=1 AND ROUND(preco_venda * 100)=?",[ajuste.novoPreco,produtoId,lojaId,Math.round(ajuste.precoAnterior*100)]);
    if (atualizado.changes!==1) throw new Error('Preço alterado por outro usuário. Confira o valor atual.');
    const registro = await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','AJUSTE_PRECO_MATRIZ','caixas_sessoes',?,?)",[executorId,usuarioId,caixaSessaoId,JSON.stringify({...ajuste,produtoId,produto:produto.nome,lojaId,caixaSessaoId,operador,modoTeste:modoTestePdv(sessao.abertoEm)})]);
    return {produto:await buscarProdutoPdv(produto.ean,lojaId,localId),ajustePrecoId:registro.lastID};
  });
}

export async function ajustesPrecoDaVenda(vendaId: number) {
  const linhas = await all<any>("SELECT id,descricao,criado_em AS criadoEm FROM auditoria_operacoes WHERE modulo='PDV' AND acao='AJUSTE_PRECO' AND entidade='vendas' AND entidade_id=? ORDER BY id", [vendaId]);
  return linhas.map(({id,descricao,criadoEm})=>({...JSON.parse(descricao),id,criadoEm}));
}

export async function autorizacaoCreditoDaVenda(vendaId:number) {
  const registro=await get<any>("SELECT descricao,criado_em AS data FROM auditoria_operacoes WHERE modulo='PDV' AND acao='AUTORIZACAO_EXCESSO_CREDITO' AND entidade='vendas' AND entidade_id=? ORDER BY id DESC LIMIT 1",[vendaId]);
  return registro ? {...JSON.parse(registro.descricao),data:registro.data} : null;
}

export function normalizarFormaPagamento(valor: unknown) {
  return String(valor || '').trim().toUpperCase().replace(/^CARTAO_/, '');
}

function somenteNumeros(valor: unknown) {
  return String(valor ?? '').replace(/\D/g, '');
}

let estruturaPrazo: Promise<void> | undefined;
function garantirEstruturaAPrazo() {
  if (!estruturaPrazo) estruturaPrazo = prepararEstruturaAPrazo().catch(error => { estruturaPrazo = undefined; throw error; });
  return estruturaPrazo;
}
async function prepararEstruturaAPrazo() {
  await run(`
    CREATE TABLE IF NOT EXISTS clientes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      cpf TEXT UNIQUE,
      telefone TEXT,
      limite_credito REAL NOT NULL DEFAULT 0,
      ativo INTEGER NOT NULL DEFAULT 1,
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const colunasClientes = await all<any>('PRAGMA table_info(clientes)');
  const possuiLimiteCredito = colunasClientes.some(
    (coluna) => String(coluna.name) === 'limite_credito'
  );

  if (!possuiLimiteCredito) {
    await run('ALTER TABLE clientes ADD COLUMN limite_credito REAL NOT NULL DEFAULT 0');
  }

  await run(`
    CREATE TABLE IF NOT EXISTS contas_receber (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      venda_id INTEGER UNIQUE,
      loja_id INTEGER REFERENCES lojas(id),
      origem TEXT,
      cliente_id INTEGER NOT NULL,
      valor_original REAL NOT NULL,
      valor_pago REAL NOT NULL DEFAULT 0,
      saldo REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'ABERTO',
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (venda_id) REFERENCES vendas(id),
      FOREIGN KEY (cliente_id) REFERENCES clientes(id)
    )
  `);

  const colunas = await all<any>('PRAGMA table_info(vendas)');
  const possuiClienteId = colunas.some(
    (coluna) => String(coluna.name) === 'cliente_id'
  );

  if (!possuiClienteId) {
    await run('ALTER TABLE vendas ADD COLUMN cliente_id INTEGER');
  }

  await run(
    'CREATE INDEX IF NOT EXISTS idx_clientes_cpf ON clientes(cpf)'
  );
  await run(
    'CREATE INDEX IF NOT EXISTS idx_contas_receber_cliente ON contas_receber(cliente_id)'
  );
  await run(
    'CREATE INDEX IF NOT EXISTS idx_contas_receber_status ON contas_receber(status)'
  );
}

async function obterOuCadastrarClientePrazo(cliente: ClientePrazoEntrada, lojaId: number) {
  const clienteIdInformado = Number(cliente?.id || 0);

  if (clienteIdInformado) {
    await exigirCadastroNaLoja('cliente', clienteIdInformado, lojaId);
    const existentePorId = await get<any>(
      `SELECT id, nome, cpf, telefone, COALESCE(limite_credito, 0) AS limite_credito, ativo
       FROM clientes
       WHERE id = ?
       LIMIT 1`,
      [clienteIdInformado]
    );

    if (!existentePorId || Number(existentePorId.ativo) !== 1) {
      throw new Error('Cliente A PRAZO não encontrado ou inativo.');
    }

    return Number(existentePorId.id);
  }

  const nome = String(cliente?.nome || '').trim();
  const cpf = somenteNumeros(cliente?.cpf);
  const telefone = somenteNumeros(cliente?.telefone);

  if (nome.length < 3) {
    throw new Error('Informe o nome completo do cliente para venda A PRAZO.');
  }
  if (cpf.length !== 11) {
    throw new Error('Informe um CPF válido com 11 dígitos para venda A PRAZO.');
  }
  if (telefone.length < 10 || telefone.length > 11) {
    throw new Error('Informe um telefone válido para venda A PRAZO.');
  }

  const existente = await get<any>(
    'SELECT id FROM clientes WHERE cpf = ? LIMIT 1',
    [cpf]
  );

  if (existente) {
    await run(
      `UPDATE clientes
       SET nome = ?, telefone = ?, ativo = 1, atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nome, telefone, existente.id]
    );
    await vincularCadastroNaLoja('cliente', Number(existente.id), lojaId);
    return Number(existente.id);
  }

  const novo = await run(
    `INSERT INTO clientes (nome, cpf, telefone, limite_credito, ativo)
     VALUES (?, ?, ?, 0, 1)`,
    [nome, cpf, telefone]
  );

  await vincularCadastroNaLoja('cliente', novo.lastID, lojaId);
  return novo.lastID;
}

function validarLimiteCreditoPdv(informado: unknown) {
  const limite = typeof informado === 'number' ? informado : (typeof informado === 'string' && /^\d+(?:[.,]\d{1,2})?$/.test(informado.trim()) ? Number(informado.trim().replace(',','.')) : NaN);
  if (!Number.isFinite(limite) || limite < 0 || limite > 999999999.99 || Math.abs(limite*100 - Math.round(limite*100)) > 0.0001) throw new Error('Informe um limite de crédito válido, maior ou igual a zero, com até duas casas decimais.');
  return arredondar(limite);
}

// Permissão de crédito verificada no servidor pelo operador vigente da sessão.
async function exigirOperadorCreditoPdv(lojaId:number,localId:number,usuarioId:number,caixaSessaoId:number,operador:unknown) {
  const sessao = await get<any>("SELECT cs.aberto_em AS abertoEm,l.tipo FROM caixas_sessoes cs JOIN lojas l ON l.id=cs.loja_id JOIN locais_estoque le ON le.id=cs.local_id WHERE cs.id=? AND cs.usuario_id=? AND cs.loja_id=? AND cs.local_id=? AND cs.status='ABERTO' AND l.ativo=1 AND le.ativo=1 AND le.permite_venda=1",[caixaSessaoId,usuarioId,lojaId,localId]);
  if (sessao?.tipo!=='MATRIZ' || diaPdv(sessao.abertoEm)!==diaPdv() || operadorValido(await operadorSessao(caixaSessaoId))!==operador) throw new Error('Abra o caixa da Matriz e confirme o operador.');
  await exigirLoginCaixa(lojaId,usuarioId);
  await exigirConferenciaEmDia(caixaSessaoId,sessao.abertoEm);
  if (!podeCadastrarClientePdv(operador)) throw new Error('Somente Marcos e Ana Flavia podem cadastrar clientes ou definir limites de crédito no PDV.');
}

// Marcos e Ana Flávia podem definir o limite inicial ao cadastrar.
export async function cadastrarClientePrazoPdv(lojaId:number,localId:number,dados:any,usuarioId:number,executorId:number,caixaSessaoId:number,operador:string) {
  await garantirEstruturaAPrazo();
  await garantirVinculosCadastros();
  const nome = String(dados.nome || '').trim(), cpf = somenteNumeros(dados.cpf) || null, telefone = somenteNumeros(dados.telefone) || null;
  if (nome.length < 2 || nome.length > 150 || (cpf && cpf.length !== 11) || (telefone && (telefone.length < 10 || telefone.length > 11))) throw new Error('Informe o nome. CPF e telefone, se preenchidos, devem ser válidos.');
  return transacaoCaixa(async()=>{
    await exigirOperadorCreditoPdv(lojaId,localId,usuarioId,caixaSessaoId,operador);
    const existente = cpf ? await get<any>('SELECT id FROM clientes WHERE cpf = ?', [cpf]) : undefined;
    if (existente) throw new Error('CPF já cadastrado. Pesquise o cliente ou solicite ajuda à administração.');
    const limiteCredito = validarLimiteCreditoPdv(dados.limiteCredito ?? 0);
    const novo = await run('INSERT INTO clientes(nome,cpf,telefone,limite_credito,ativo) VALUES (?,?,?,?,1)',[nome,cpf,telefone,limiteCredito]);
    await vincularCadastroNaLoja('cliente',novo.lastID,lojaId);
    await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','CADASTRO_CLIENTE_PRAZO','clientes',?,?)",[executorId,usuarioId,novo.lastID,JSON.stringify({lojaId,caixaSessaoId,operador,limiteCredito})]);
    if (limiteCredito>0) await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','LIMITE_INICIAL_CLIENTE','caixas_sessoes',?,?)",[executorId,usuarioId,caixaSessaoId,JSON.stringify({clienteId:novo.lastID,cliente:nome,limiteCredito,operador,lojaId})]);
    return {id:novo.lastID,nome,cpf,telefone,limiteCredito,saldoDevedor:0,saldoDevedorGlobal:0,limiteDisponivel:limiteCredito};
  });
}

// O limite é do cadastro do cliente (global, assim como a validação da venda).
// Não cria vendas, contas a receber, lançamentos financeiros ou vínculos de loja.
export async function alterarLimiteClientePrazoPdv(lojaId:number,localId:number,clienteId:number,dados:any,usuarioId:number,executorId:number,caixaSessaoId:number,operador:string) {
  await garantirEstruturaAPrazo();
  await garantirVinculosCadastros();
  if (!Number.isSafeInteger(clienteId) || clienteId<=0) throw new Error('Cliente inválido.');
  const limiteCredito = validarLimiteCreditoPdv(dados?.limiteCredito);
  const resultado = await transacaoCaixa(async()=>{
    await exigirOperadorCreditoPdv(lojaId,localId,usuarioId,caixaSessaoId,operador);
    await exigirCadastroNaLoja('cliente',clienteId,lojaId);
    const cliente = await get<any>('SELECT id,nome,cpf,telefone,COALESCE(limite_credito,0) AS limiteCredito,credito_bloqueado AS creditoBloqueado,limite_apos_quitacao AS limiteAposQuitacao FROM clientes WHERE id=? AND ativo=1',[clienteId]);
    if (!cliente) throw new Error('Cliente não encontrado ou inativo.');
    if (Number(cliente.creditoBloqueado)) throw new Error('Cliente bloqueado definitivamente: NÃO VENDER MAIS FIADO.');
    const liberacaoAntecipada = cliente.limiteAposQuitacao != null;
    if (liberacaoAntecipada && !operadorCancelamentoMarcos(operador)) throw new Error('Somente Marcos pode liberar antecipadamente o crédito bloqueado até quitação.');
    if (liberacaoAntecipada && limiteCredito<=0) throw new Error('Informe um limite de crédito maior que zero para liberar antecipadamente.');
    const limiteAnterior = arredondar(Number(cliente.limiteCredito));
    // Evita sobrescrever um limite que foi alterado após a seleção do cliente.
    if (dados.limiteAnterior !== undefined && validarLimiteCreditoPdv(dados.limiteAnterior)!==limiteAnterior) throw new Error('O limite mudou desde a consulta. Pesquise o cliente novamente antes de alterar.');
    // O login CAIXA é compartilhado: ambos os operadores autorizados precisam
    // da credencial em aumentos, para não haver contorno pela escolha de operador.
    const exigeSenha = liberacaoAntecipada || limiteCredito>limiteAnterior;
    if (exigeSenha) {
      const erroSenha=await verificarSenhaAutorizacaoPdv(lojaId,dados?.senha);
      if(erroSenha) return {erroSenha};
    }
    if (limiteAnterior!==limiteCredito || liberacaoAntecipada) {
      const condicaoBloqueio=liberacaoAntecipada?'limite_apos_quitacao=?':'limite_apos_quitacao IS NULL';
      const alteracao=await run('UPDATE clientes SET limite_credito=?,limite_apos_quitacao=NULL,atualizado_em=CURRENT_TIMESTAMP WHERE id=? AND ativo=1 AND COALESCE(limite_credito,0)=? AND credito_bloqueado=0 AND '+condicaoBloqueio,[limiteCredito,clienteId,limiteAnterior,...(liberacaoAntecipada?[cliente.limiteAposQuitacao]:[])]);
      if(alteracao.changes!==1) throw new Error('O limite mudou desde a consulta. Pesquise o cliente novamente.');
      await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','ALTERACAO_LIMITE_CLIENTE','caixas_sessoes',?,?)",[executorId,usuarioId,caixaSessaoId,JSON.stringify({clienteId,cliente:cliente.nome,limiteAnterior,limiteCredito,operador,lojaId,autorizadoPorSenha:exigeSenha,...(liberacaoAntecipada?{liberacaoAntecipada:true,limiteAposQuitacaoAnterior:Number(cliente.limiteAposQuitacao)}:{})})]);
    }
    const credito = await obterCreditoClientePrazo(clienteId);
    const saldoLocal = await get<any>("SELECT COALESCE(SUM(cr.saldo),0) AS saldo FROM contas_receber cr LEFT JOIN vendas v ON v.id=cr.venda_id WHERE cr.cliente_id=? AND COALESCE(cr.loja_id,v.loja_id)=? AND cr.status<>'PAGO'",[clienteId,lojaId]);
    return {id:clienteId,nome:cliente.nome,cpf:cliente.cpf,telefone:cliente.telefone,limiteCredito:credito.limiteCredito,creditoBloqueado:credito.cliente.creditoBloqueado,limiteAposQuitacao:credito.cliente.limiteAposQuitacao,saldoDevedor:arredondar(Number(saldoLocal?.saldo||0)),saldoDevedorGlobal:credito.saldoDevedor,limiteDisponivel:credito.limiteDisponivel};
  });
  // Só lançar depois do commit para persistir o bloqueio de tentativas.
  if ('erroSenha' in resultado && resultado.erroSenha) throw new Error(resultado.erroSenha);
  return resultado;
}

async function obterCreditoClientePrazo(clienteId: number) {
  const cliente = await get<any>(
    `SELECT id, nome, COALESCE(limite_credito, 0) AS limiteCredito,credito_bloqueado AS creditoBloqueado,limite_apos_quitacao AS limiteAposQuitacao
     FROM clientes
     WHERE id = ? AND ativo = 1
     LIMIT 1`,
    [clienteId]
  );

  if (!cliente) throw new Error('Cliente A PRAZO não encontrado ou inativo.');

  const contas = await get<any>(
    `SELECT COALESCE(SUM(saldo), 0) AS saldoDevedor
     FROM contas_receber
     WHERE cliente_id = ? AND status <> 'PAGO'`,
    [clienteId]
  );

  const limiteCredito = arredondar(numero(cliente.limiteCredito));
  const saldoDevedor = arredondar(numero(contas?.saldoDevedor));
  const limiteDisponivel = arredondar(Math.max(0, limiteCredito - saldoDevedor));

  return { cliente, limiteCredito, saldoDevedor, limiteDisponivel };
}

// Apenas nomenclatura de notas já efetivadas da própria Matriz; sem custo ou preço.
export async function sugerirNomeNotaPdv(ean:string,lojaId:number):Promise<string|null> {
  if(!/^(?:\d{8}|\d{12,14})$/.test(ean))return null;
  const item=await get<{descricao:string}>(
    `SELECT i.descricao FROM notas_entrada_itens i
     JOIN notas_entrada n ON n.id=i.nota_entrada_id
     WHERE n.loja_id=? AND n.status='EFETIVADA' AND i.ean=?
       AND TRIM(i.descricao)<>''
     ORDER BY n.data_emissao DESC NULLS LAST, n.id DESC, i.id DESC LIMIT 1`,
    [lojaId,ean]
  );
  return item?.descricao?.trim().replace(/\s+/g,' ').slice(0,200)||null;
}

export async function buscarProdutoPdv(termo: string, lojaId: number, localId: number) {
  const busca = String(termo || '').trim();
  if (!busca) throw new Error('Informe o código de barras ou nome do produto.');
  await garantirPrecosCatalogoLoja();

  const ehEan = /^\d+$/.test(busca);
  const matriz = (await get<any>('SELECT tipo FROM lojas WHERE id=?', [lojaId]))?.tipo === 'MATRIZ';

  const produto = await get<any>(
    `
      SELECT
        p.id,
        p.ean,
        p.nome,
        p.marca,
        p.foto,
        CASE WHEN pl.ativo = 1 THEN ${matriz ? 'COALESCE(pl.preco_venda,0)' : 'CASE WHEN pl.precos_personalizados = 1 OR pl.preco_venda <> 0 THEN pl.preco_venda ELSE COALESCE(p.preco_venda,0) END'} ELSE 0 END AS preco_venda,
        p.unidade_medida,
        COALESCE((
          SELECT SUM(es.quantidade)
          FROM estoque_saldos es
          WHERE es.produto_id = p.id
            AND es.local_id = ?
        ), 0) AS quantidade
      FROM produtos p
      ${matriz ? 'LEFT JOIN' : 'INNER JOIN'} produtos_lojas pl
        ON pl.produto_id = p.id
       AND pl.loja_id = ?
       AND pl.ativo = 1
      WHERE p.ativo = 1
        AND (
          (? = 1 AND p.ean = ?)
          OR
          (? = 0 AND (
            ${textoBuscaSql('p.nome')} LIKE ?
            OR ${textoBuscaSql('p.marca')} LIKE ?
            OR p.ean LIKE ?
          ))
        )
      ORDER BY
        CASE WHEN p.ean = ? THEN 0 ELSE 1 END,
        p.nome COLLATE NOCASE
      LIMIT 1
    `,
    [
      localId,
      lojaId,
      ehEan ? 1 : 0,
      busca,
      ehEan ? 1 : 0,
      `%${normalizarBusca(busca)}%`,
      `%${normalizarBusca(busca)}%`,
      `%${busca}%`,
      busca,
    ]
  );

  if (!produto) {
    if (matriz && ehEan) return { id: 0, ean: busca, nome: '', precoVenda: 0, quantidadeDisponivel: 0 };
    throw new Error('Produto não pertence à lista desta unidade.');
  }

  return {
    id: Number(produto.id),
    ean: String(produto.ean || ''),
    nome: String(produto.nome),
    marca: produto.marca || null,
    foto: produto.foto || null,
    precoVenda: matriz && hortifrutiPdv(produto.ean) ? 0 : numero(produto.preco_venda),
    precoVariavel: Boolean(matriz && hortifrutiPdv(produto.ean)),
    unidadeMedida: produto.unidade_medida || null,
    quantidadeDisponivel: numero(produto.quantidade),
  };
}

export async function pesquisarProdutosPdv(
  termo: string,
  lojaId: number,
  localId: number,
  limite = 20
) {
  const busca = String(termo || '').trim();
  if (busca.length < 2) return [];
  await garantirPrecosCatalogoLoja();

  const matriz = (await get<any>('SELECT tipo FROM lojas WHERE id=?', [lojaId]))?.tipo === 'MATRIZ';
  const max = Math.max(1, Math.min(Number(limite) || 20, 50));

  const produtos = await all<any>(
    `
      SELECT
        p.id,
        p.ean,
        p.nome,
        p.marca,
        p.foto,
        CASE WHEN pl.ativo = 1 THEN ${matriz ? 'COALESCE(pl.preco_venda,0)' : 'CASE WHEN pl.precos_personalizados = 1 OR pl.preco_venda <> 0 THEN pl.preco_venda ELSE COALESCE(p.preco_venda,0) END'} ELSE 0 END AS preco_venda,
        p.unidade_medida,
        COALESCE((
          SELECT SUM(es.quantidade)
          FROM estoque_saldos es
          WHERE es.produto_id = p.id
            AND es.local_id = ?
        ), 0) AS quantidade
      FROM produtos p
      ${matriz ? 'LEFT JOIN' : 'INNER JOIN'} produtos_lojas pl
        ON pl.produto_id = p.id
       AND pl.loja_id = ?
       AND pl.ativo = 1
      WHERE p.ativo = 1
        AND (
          ${textoBuscaSql('p.nome')} LIKE ?
          OR ${textoBuscaSql('p.marca')} LIKE ?
          OR p.ean LIKE ?
        )
      ORDER BY
        CASE WHEN p.ean = ? THEN 0 ELSE 1 END,
        p.nome COLLATE NOCASE
      LIMIT ?
    `,
    [
      localId,
      lojaId,
      `%${normalizarBusca(busca)}%`,
      `%${normalizarBusca(busca)}%`,
      /^\d+$/.test(busca) ? `${busca}%` : `%${busca}%`,
      busca,
      max,
    ]
  );

  return produtos.map((produto) => ({
    id: Number(produto.id),
    ean: String(produto.ean || ''),
    nome: String(produto.nome),
    marca: produto.marca || null,
    foto: produto.foto || null,
    precoVenda: matriz && hortifrutiPdv(produto.ean) ? 0 : numero(produto.preco_venda),
    precoVariavel: Boolean(matriz && hortifrutiPdv(produto.ean)),
    unidadeMedida: produto.unidade_medida || null,
    quantidadeDisponivel: numero(produto.quantidade),
  }));
}

export async function prepararHortifrutiPdv(lojaId:number,localId:number,dados:any,usuarioId:number,caixaSessaoId:number,operador:string) {
  let horti=hortifrutiPdv(dados.ean);
  const outros=dados.ean==='OUTROS';
  const nomeOutros=outros?String(dados.nome||'').trim().replace(/\s+/g,' '):'';
  if ((!horti && !outros) || (outros && (nomeOutros.length<2 || nomeOutros.length>100))) throw new Error('Informe o produto pesado.');
  await garantirPrecosCatalogoLoja();
  return transacaoCaixa(async()=>{
    const sessao=await get<any>("SELECT cs.aberto_em AS abertoEm,l.tipo FROM caixas_sessoes cs JOIN lojas l ON l.id=cs.loja_id WHERE cs.id=? AND cs.usuario_id=? AND cs.loja_id=? AND cs.local_id=? AND cs.status='ABERTO'",[caixaSessaoId,usuarioId,lojaId,localId]);
    if (sessao?.tipo!=='MATRIZ' || diaPdv(sessao.abertoEm)!==diaPdv() || operadorValido(await operadorSessao(caixaSessaoId))!==operador) throw new Error('Confirme o operador do caixa da Matriz.');
    await exigirLoginCaixa(lojaId,usuarioId);
    await exigirConferenciaEmDia(caixaSessaoId,sessao.abertoEm);
    if(outros){
      const existente=await get<any>("SELECT ean,nome FROM produtos WHERE ean LIKE '992%' AND UPPER(TRIM(nome))=UPPER(?) AND ativo=1 LIMIT 1",[nomeOutros]);
      if(existente)horti={ean:existente.ean,nome:existente.nome};
      else {
        // Código interno exclusivo, fora dos GTIN comerciais.
        let ean:string;
        do {ean='992'+String(randomInt(0,100_000_000)).padStart(8,'0')+String(randomInt(0,100_000_000)).padStart(8,'0');}while(await get('SELECT id FROM produtos WHERE ean=?',[ean]));
        horti={ean,nome:nomeOutros};
      }
    }
    if(!horti)throw new Error('Produto pesado inválido.');
    if(horti.nome)await run("INSERT INTO produtos (ean,nome,unidade_medida,preco_custo,preco_venda) VALUES (?,?, 'UN',0,0) ON CONFLICT(ean) DO NOTHING",[horti.ean,horti.nome]);
    const produto=await get<any>('SELECT id,nome,ativo FROM produtos WHERE ean=?',[horti.ean]);
    if (!produto || (horti.nome && produto.nome!==horti.nome) || Number(produto.ativo)!==1) throw new Error('Cadastro de hortifruti indisponível. Solicite revisão administrativa.');
    await run("INSERT INTO produtos_lojas(produto_id,loja_id,preco_venda,precos_personalizados,ativo) VALUES (?,?,0,1,1) ON CONFLICT(produto_id,loja_id) DO NOTHING",[produto.id,lojaId]);
    if (!await get("SELECT produto_id FROM produtos_lojas WHERE produto_id=? AND loja_id=? AND ativo=1",[produto.id,lojaId])) throw new Error('Hortifruti desativado na Matriz.');
    return buscarProdutoPdv(horti.ean,lojaId,localId);
  });
}

export async function cadastrarPrecoPdv(lojaId: number, localId: number, dados: any, usuarioId: number, executorId: number, caixaSessaoId: number, operador: string) {
  await garantirPrecosCatalogoLoja();
  const semCodigo = dados.semCodigo === true;
  let ean = String(dados.ean || '').trim();
  if (hortifrutiPdv(ean)) throw new Error('Use a opção Hortifruti para informar o preço da venda.');
  const nome = String(dados.nome || '').trim().replace(/\s+/g, ' ');
  const venda = Number(dados.precoVenda), custo = dados.precoCusto === '' || dados.precoCusto == null ? null : Number(dados.precoCusto);
  if ((semCodigo ? Boolean(ean) : !/^\d{1,20}$/.test(ean)) ||
      !Number.isFinite(venda) || arredondar(venda) <= 0 || venda > 999999999.99 ||
      (custo !== null && (!Number.isFinite(custo) || custo < 0 || custo > 999999999.99))) throw new Error('Informe os dados do produto, preço de venda positivo e custo válido, se informado.');
  if (semCodigo && (!nome || nome.length > 200)) throw new Error('Informe o nome do produto sem código.');
  return transacaoCaixa(async () => {
    const caixa = await get<any>("SELECT cs.aberto_em AS abertoEm, l.tipo FROM caixas_sessoes cs JOIN lojas l ON l.id=cs.loja_id WHERE cs.id=? AND cs.usuario_id=? AND cs.loja_id=? AND cs.local_id=? AND cs.status='ABERTO'", [caixaSessaoId, usuarioId, lojaId, localId]);
    if (caixa?.tipo !== 'MATRIZ' || diaPdv(caixa.abertoEm) !== diaPdv() || operadorValido(await operadorSessao(caixaSessaoId)) !== operador) throw new Error('Abra o caixa da Matriz e confirme o operador.');
    await exigirLoginCaixa(lojaId,usuarioId);
    await exigirConferenciaEmDia(caixaSessaoId,caixa.abertoEm);
    if (semCodigo) {
      const repetido = await get<any>('SELECT id,ativo FROM produtos WHERE UPPER(TRIM(nome))=UPPER(?) LIMIT 1', [nome]);
      if (repetido) throw new Error(Number(repetido.ativo) === 1
        ? 'Já existe um produto com este nome. Busque-o pelo nome no PDV para evitar cadastro duplicado.'
        : 'Este nome já consta em um cadastro desativado. Solicite revisão administrativa.');
      // 19 dígitos, fora dos tamanhos de GTIN/EAN comerciais: identificador
      // interno numérico, compatível com o catálogo e a busca já existentes.
      do {
        ean = '990' + String(randomInt(0, 100_000_000)).padStart(8, '0') + String(randomInt(0, 100_000_000)).padStart(8, '0');
      } while (await get('SELECT id FROM produtos WHERE ean=?', [ean]));
    }
    let produto = await get<any>('SELECT id,nome,ativo FROM produtos WHERE ean=?', [ean]);
    if (produto && Number(produto.ativo) !== 1) throw new Error('Produto desativado. Solicite revisão administrativa.');
    if (!produto) {
      if (!semCodigo && /^99[012]\d{16}$/.test(ean)) throw new Error('Código interno não encontrado. Use o cadastro de produto sem código.');
      if (!nome || nome.length > 200) throw new Error('Informe o nome do novo produto.');
      const novo = await run('INSERT INTO produtos (ean,nome,unidade_medida,preco_custo,preco_venda) VALUES (?,?,?,0,0)', [ean,nome,'UN']);
      produto = { id: novo.lastID, nome };
    }
    const vinculo = await get<any>('SELECT preco_venda,ativo FROM produtos_lojas WHERE produto_id=? AND loja_id=?', [produto.id,lojaId]);
    if (vinculo && Number(vinculo.preco_venda) > 0) throw new Error('Já existe preço nesta unidade. Alterações ou reativação devem ser feitas pela administração.');
    if(nome && nome!==produto.nome){
      if(nome.length>200)throw new Error('Nome do produto muito longo.');
      await run('UPDATE produtos SET nome=? WHERE id=?',[nome,produto.id]);
      await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','AJUSTE_NOME_PRODUTO','produtos',?,?)",[executorId,usuarioId,produto.id,JSON.stringify({nomeAnterior:produto.nome,nomeNovo:nome,operador,lojaId,caixaSessaoId})]);
    }
    await run(`INSERT INTO produtos_lojas (produto_id,loja_id,preco_venda,preco_custo,precos_personalizados,ativo)
      VALUES (?,?,?,?,1,1) ON CONFLICT(produto_id,loja_id) DO UPDATE SET preco_venda=excluded.preco_venda,preco_custo=COALESCE(excluded.preco_custo,produtos_lojas.preco_custo),precos_personalizados=1,ativo=1,atualizado_em=CURRENT_TIMESTAMP`, [produto.id,lojaId,arredondar(venda),custo === null ? null : arredondar(custo)]);
    await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','CADASTRO_RAPIDO','produtos',?,?)", [executorId,usuarioId,produto.id,JSON.stringify({ lojaId, caixaSessaoId, operador, precoVenda: arredondar(venda),precoCusto:custo, ...(semCodigo ? {semCodigo: true, codigoInterno: ean} : {}) })]);
    return buscarProdutoPdv(ean, lojaId, localId);
  });
}

export async function listarLocaisPdv(lojaIds: number[]) {
  if (!lojaIds.length) return [];
  return all(
    `
      SELECT
        le.id,
        le.loja_id,
        le.nome AS local,
        l.nome AS loja
      FROM locais_estoque le
      INNER JOIN lojas l
        ON l.id = le.loja_id
      WHERE le.ativo = 1
        AND l.ativo = 1
        AND le.permite_venda = 1
        ${pdvExclusivoMatriz() ? "AND l.tipo = 'MATRIZ'" : ""}
        AND l.id IN (${lojaIds.map(() => '?').join(',')})
      ORDER BY l.nome COLLATE NOCASE, le.nome COLLATE NOCASE
    `, lojaIds
  );
}

export async function criarVenda(dados: CriarVendaPayload) {
  await garantirEstruturaAPrazo();
  await garantirEstruturaCaixas();
  await garantirVinculosCadastros();
  await garantirPrecosCatalogoLoja();

  if (dados.observacao != null && (typeof dados.observacao !== 'string' || dados.observacao.length > 1000)) throw new Error('Observação da venda deve ter até 1000 caracteres.');
  const observacaoVenda = dados.observacao?.trim() || null;
  if (!dados.usuarioId) throw new Error('Usuário da sessão não identificado.');
  if (!dados.executorId) throw new Error('Executor não identificado.');
  if (!dados.caixaSessaoId) throw new Error('Abra o caixa antes de registrar uma venda.');
  if (!dados.lojaId || !dados.localId) throw new Error('Loja/local de venda não informado.');
  if (!Array.isArray(dados.itens) || dados.itens.length === 0) {
    throw new Error('A venda precisa ter ao menos um item.');
  }

  const local = await get<any>(
    `
      SELECT le.id, le.loja_id, le.permite_venda, l.tipo AS tipo_loja
      FROM locais_estoque le
      INNER JOIN lojas l ON l.id = le.loja_id
      WHERE le.id = ?
        AND le.loja_id = ?
        AND le.ativo = 1
        AND l.ativo = 1
      LIMIT 1
    `,
    [dados.localId, dados.lojaId]
  );

  if (!local || Number(local.permite_venda) !== 1) {
    throw new Error('Este local não está habilitado para vendas.');
  }

  const agrupados = new Map<number, {quantidade: number; ajuste: AjustePreco | null; ajustePrecoId: number | null; valorHortifruti: number | null}>();
  for (const item of dados.itens) {
    const produtoId = Number(item.produtoId);
    const quantidade = numero(item.quantidade);
    if (!Number.isSafeInteger(produtoId) || produtoId < 1 || quantidade <= 0) throw new Error('Item de venda inválido.');
    const ajuste = validarAjustePreco(item.ajustePreco);
    const ajustePrecoId = item.ajustePrecoId == null ? null : Number(item.ajustePrecoId);
    if (ajustePrecoId !== null && (!Number.isSafeInteger(ajustePrecoId) || ajustePrecoId < 1 || ajuste)) throw new Error('Registro do ajuste de preço inválido.');
    const valorHortifruti=item.valorHortifruti==null ? null : item.valorHortifruti;
    if (valorHortifruti!==null && (typeof valorHortifruti!=='number' || !Number.isFinite(valorHortifruti) || valorHortifruti<0.01 || valorHortifruti>999999999.99 || Math.abs(valorHortifruti*100-Math.round(valorHortifruti*100))>0.0001 || quantidade!==1 || ajuste || ajustePrecoId!==null)) throw new Error('Informe o valor total do hortifruti, positivo e com até duas casas decimais.');
    const anterior = agrupados.get(produtoId);
    if (anterior && (valorHortifruti!==null || anterior.valorHortifruti!==null)) throw new Error('Agrupe o valor total do hortifruti em um único item.');
    if (anterior && (JSON.stringify(anterior.ajuste) !== JSON.stringify(ajuste) || anterior.ajustePrecoId !== ajustePrecoId)) throw new Error('O mesmo produto precisa ter um único ajuste de preço na venda.');
    agrupados.set(produtoId, {quantidade:(anterior?.quantidade || 0) + quantidade, ajuste, ajustePrecoId, valorHortifruti});
  }

  return transacaoCaixa(async () => {
    const matriz = local.tipo_loja === 'MATRIZ';
    if (pdvExclusivoMatriz() && !matriz) throw new Error('PDV exclusivo da Matriz.');
    const sessao = await get<any>(`SELECT id, aberto_em AS abertoEm FROM caixas_sessoes WHERE id = ? AND usuario_id = ?
      AND loja_id = ? AND local_id = ? AND status = 'ABERTO'`,
      [dados.caixaSessaoId, dados.usuarioId, dados.lojaId, dados.localId]);
    if (!sessao) throw new Error('O caixa foi encerrado ou não pertence ao operador desta venda.');
    const modoTeste = matriz && modoTestePdv(sessao.abertoEm);
    if (matriz && (diaPdv(sessao.abertoEm) !== diaPdv() || operadorValido(await operadorSessao(dados.caixaSessaoId)) !== dados.operador)) throw new Error('Confirme o operador atual e a data do caixa.');
    if (matriz) { await exigirLoginCaixa(dados.lojaId,dados.usuarioId); await exigirConferenciaEmDia(dados.caixaSessaoId, sessao.abertoEm); }
    const itensPreparados: any[] = [];
    let total = 0;

    for (const [produtoId, {quantidade, ajuste, ajustePrecoId, valorHortifruti}] of agrupados.entries()) {
      const produto = await get<any>(
        `
          SELECT
            p.id,
            p.ean,
            p.nome,
            ${matriz ? 'COALESCE(pl.preco_venda,0)' : 'CASE WHEN pl.precos_personalizados = 1 OR pl.preco_venda <> 0 THEN pl.preco_venda ELSE COALESCE(p.preco_venda,0) END'} AS preco_venda,
            COALESCE((
              SELECT SUM(es.quantidade)
              FROM estoque_saldos es
              WHERE es.produto_id = p.id
                AND es.local_id = ?
            ), 0) AS saldo,
            COALESCE((
              SELECT es.custo_medio
              FROM estoque_saldos es
              WHERE es.produto_id = p.id
                AND es.local_id = ?
              ORDER BY es.id DESC
              LIMIT 1
            ), pl.preco_custo, ${matriz ? '0' : 'p.preco_custo, 0'}) AS custo_medio
          FROM produtos p
          INNER JOIN produtos_lojas pl
            ON pl.produto_id = p.id
           AND pl.loja_id = ?
           AND pl.ativo = 1
          WHERE p.id = ?
            AND p.ativo = 1
          LIMIT 1
        `,
        [dados.localId, dados.localId, dados.lojaId, produtoId]
      );

      if (!produto) throw new Error(`Produto ${produtoId} não encontrado.`);

      const saldo = numero(produto.saldo);

      const precoCatalogo = arredondar(numero(produto.preco_venda));
      const horti=Boolean(matriz && hortifrutiPdv(produto.ean));
      if (horti ? valorHortifruti===null : valorHortifruti!==null) throw new Error(horti ? 'Informe o valor total do hortifruti.' : 'Preço avulso permitido somente para hortifruti da Matriz.');
      if (!horti && precoCatalogo <= 0) throw new Error(`Preço inválido para ${produto.nome}.`);
      if (ajuste && !matriz) throw new Error('Ajuste de preço pelo PDV exclusivo da Matriz.');
      if (ajuste && ajuste.precoAnterior !== precoCatalogo) throw new Error(`O preço de ${produto.nome} mudou no catálogo. Remova e adicione o produto novamente antes de ajustá-lo.`);
      let ajusteAplicado: any = null;
      if (ajustePrecoId !== null) {
        const registro = matriz && await get<any>("SELECT descricao,criado_em AS criadoEm FROM auditoria_operacoes WHERE id=? AND modulo='PDV' AND acao='AJUSTE_PRECO_MATRIZ' AND entidade='caixas_sessoes' AND entidade_id=? AND usuario_sessao_id=?", [ajustePrecoId,dados.caixaSessaoId,dados.usuarioId]);
        const a = registro ? JSON.parse(registro.descricao) : null;
        if (!a || Number(a.produtoId)!==produtoId || Number(a.lojaId)!==dados.lojaId || Number(a.novoPreco)!==precoCatalogo) throw new Error(`O preço de ${produto.nome} mudou. Remova e adicione novamente.`);
        ajusteAplicado = {...a,ajustePrecoId,aplicadoEm:registro.criadoEm};
      }
      const preco = horti ? valorHortifruti! : ajuste ? ajuste.novoPreco : precoCatalogo;

      const subtotal = arredondar(preco * quantidade);
      total = arredondar(total + subtotal);

      itensPreparados.push({
        produtoId,
        ean: produto.ean,
        nome: produto.nome,
        quantidade,
        preco,
        ajuste: ajuste && ajuste.novoPreco !== precoCatalogo ? ajuste : null,
        ajusteAplicado,
        horti,
        subtotal,
        saldo,
        custoMedio: numero(produto.custo_medio),
      });
    }

    if (!Array.isArray(dados.pagamentos) || dados.pagamentos.length === 0) {
      throw new Error('Informe a forma de pagamento.');
    }

    const pagamentos = dados.pagamentos.map((p) => ({
      forma: normalizarFormaPagamento(p.forma),
      valor: arredondar(numero(p.valor)),
    }));

    if (pagamentos.some((p) => !FORMAS_PDV.includes(p.forma) || p.valor <= 0)) {
      throw new Error('Pagamento inválido.');
    }

    // Bloqueia também clientes com versão antiga ou pagamento misto, sem alterar o histórico.
    if (pagamentos.some(p => p.forma === 'CREDITO_LARANJA')) throw new Error('Crédito da maquininha laranja desabilitado. Selecione outra forma de pagamento.');
    if (matriz && pagamentos.some(p => ['DEBITO','CREDITO'].includes(p.forma))) throw new Error('Selecione a maquininha laranja ou amarela.');
    const totalPagamentos = arredondar(
      pagamentos.reduce((soma, p) => soma + p.valor, 0)
    );

    const pagamentosPrazo = pagamentos.filter(
      (p) => p.forma === 'A_PRAZO'
    );

    if (pagamentosPrazo.length > 1) {
      throw new Error('Forma de pagamento A PRAZO inválida.');
    }

    const valorPrazo = pagamentosPrazo[0]?.valor ?? 0;
    const vendaAPrazo = pagamentosPrazo.length === 1;

    if (!matriz && vendaAPrazo && pagamentos.length !== 1) {
      throw new Error(
        'Pagamento misto com A PRAZO é exclusivo da Matriz.'
      );
    }

    let clienteId: number | null = null;
    let autorizacaoCredito: any = null;

    if (vendaAPrazo) {
      if (!dados.cliente) {
        throw new Error(
          'Selecione um cliente cadastrado para venda A PRAZO.'
        );
      }

      if (matriz && !dados.cliente.id) throw new Error("Selecione um cliente cadastrado a prazo.");
      clienteId = await obterOuCadastrarClientePrazo(dados.cliente, dados.lojaId);
    }

    if (Math.round(totalPagamentos * 100) !== Math.round(total * 100)) {
      throw new Error(
        `Pagamentos (${totalPagamentos.toFixed(2)}) diferentes do total da venda (${total.toFixed(2)}).`
      );
    }

    if (vendaAPrazo && clienteId) {
      const credito = await obterCreditoClientePrazo(clienteId);

      if (Number(credito.cliente.creditoBloqueado) || credito.cliente.limiteAposQuitacao != null) throw new Error(`Cliente ${credito.cliente.nome} está BLOQUEADO para venda A PRAZO.`);
      const permitido=matriz && podeCadastrarClientePdv(dados.operador);
      if (dados.autorizarExcessoCredito === true && !permitido) throw new Error('Somente Marcos e Ana Flavia podem autorizar venda acima do limite.');
      if (credito.limiteCredito <= 0 || valorPrazo > credito.limiteDisponivel + 0.009) {
        const falta = arredondar(Math.max(0,valorPrazo - credito.limiteDisponivel));
        if (!permitido || dados.autorizarExcessoCredito !== true) {
          if (credito.limiteCredito<=0) throw new Error(`Cliente ${credito.cliente.nome} está BLOQUEADO para venda A PRAZO: limite de crédito não definido.`);
          throw new Error(`Crédito insuficiente. Limite: R$ ${credito.limiteCredito.toFixed(2)} | Em aberto: R$ ${credito.saldoDevedor.toFixed(2)} | Disponível: R$ ${credito.limiteDisponivel.toFixed(2)} | Faltam: R$ ${falta.toFixed(2)}.`);
        }
        autorizacaoCredito={clienteId,operador:dados.operador,limiteCredito:credito.limiteCredito,saldoDevedor:credito.saldoDevedor,limiteDisponivel:credito.limiteDisponivel,valorVenda:total,valorPrazo,excesso:falta,modoTeste};
      }
    }

    const venda = await run(
      `
        INSERT INTO vendas (
          loja_id,
          local_id,
          usuario_id,
          executor_id,
          status,
          valor_total,
          observacao,
          cliente_id,
          caixa_sessao_id
        ) VALUES (?, ?, ?, ?, 'CONCLUIDA', ?, ?, ?, ?)
      `,
      [
        dados.lojaId,
        dados.localId,
        dados.usuarioId,
        dados.executorId,
        total,
        observacaoVenda,
        clienteId,
        dados.caixaSessaoId,
      ]
    );

    if (autorizacaoCredito) await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','AUTORIZACAO_EXCESSO_CREDITO','vendas',?,?)",[dados.executorId,dados.usuarioId,venda.lastID,JSON.stringify(autorizacaoCredito)]);

    for (const item of itensPreparados) {
      await run(
        `
          INSERT INTO venda_itens (
            venda_id,
            produto_id,
            ean,
            descricao,
            quantidade,
            preco_unitario,
            subtotal
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        [
          venda.lastID,
          item.produtoId,
          item.ean,
          item.nome,
          item.quantidade,
          item.preco,
          item.subtotal,
        ]
      );

      if (item.ajuste) {
        const ajuste: AjustePreco = item.ajuste;
        // A atualização do preço é intencional e só se efetiva na mesma transação da venda.
        // Mesmo em modo teste, cadastros e preços da Matriz são preparados para a operação.
        if (ajuste.tipo === 'MATRIZ') {
          const atualizado = await run("UPDATE produtos_lojas SET preco_venda=?, precos_personalizados=1, atualizado_em=CURRENT_TIMESTAMP WHERE produto_id=? AND loja_id=? AND ativo=1 AND ROUND(preco_venda * 100)=?", [ajuste.novoPreco,item.produtoId,dados.lojaId,Math.round(ajuste.precoAnterior*100)]);
          if (atualizado.changes !== 1) throw new Error(`O preço de ${item.nome} mudou. Confira o cadastro antes de concluir.`);
        }
        await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','AJUSTE_PRECO','vendas',?,?)", [dados.executorId,dados.usuarioId,venda.lastID,JSON.stringify({...ajuste,produtoId:item.produtoId,produto:item.nome,quantidade:item.quantidade,lojaId:dados.lojaId,caixaSessaoId:dados.caixaSessaoId,operador:dados.operador,modoTeste})]);
      }
      if (item.ajusteAplicado) {
        await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','AJUSTE_PRECO','vendas',?,?)",[dados.executorId,dados.usuarioId,venda.lastID,JSON.stringify({...item.ajusteAplicado,quantidade:item.quantidade})]);
      }
      if (item.horti) {
        await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','VALOR_HORTIFRUTI','vendas',?,?)",[dados.executorId,dados.usuarioId,venda.lastID,JSON.stringify({produtoId:item.produtoId,produto:item.nome,valor:item.preco,operador:dados.operador,lojaId:dados.lojaId})]);
        continue; // Valor total não informa peso/quantidade física.
      }
      if (modoTeste) continue; // Teste registra o item, mas não altera estoque real.
      let saldoRegistro = await get<any>(
        `
          SELECT id
          FROM estoque_saldos
          WHERE produto_id = ?
            AND local_id = ?
          ORDER BY id DESC
          LIMIT 1
        `,
        [item.produtoId, dados.localId]
      );

      if (!saldoRegistro) {
        const novoSaldo = await run(
          `
            INSERT INTO estoque_saldos
              (produto_id, loja_id, local_id, quantidade, custo_medio)
            VALUES (?, ?, ?, 0, ?)
          `,
          [item.produtoId, dados.lojaId, dados.localId, item.custoMedio]
        );
        saldoRegistro = { id: novoSaldo.lastID };
      }

      const baixa = await run(
        `
          UPDATE estoque_saldos
          SET quantidade = quantidade - ?,
              atualizado_em = CURRENT_TIMESTAMP
          WHERE id = ?
        `,
        [item.quantidade, saldoRegistro.id]
      );

      if (baixa.changes !== 1) {
        throw new Error(`Não foi possível baixar o estoque de ${item.nome}.`);
      }

      await run(
        `
          INSERT INTO movimentacoes_estoque (
            produto_id,
            tipo,
            quantidade,
            custo_unitario,
            loja_origem_id,
            local_origem_id,
            usuario_id,
            referencia,
            observacao
          ) VALUES (?, 'VENDA', ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          item.produtoId,
          item.quantidade,
          item.custoMedio,
          dados.lojaId,
          dados.localId,
          dados.usuarioId,
          `Venda #${venda.lastID}`,
          observacaoVenda,
        ]
      );
    }

    for (const pagamento of pagamentos) {
      await run(
        `
          INSERT INTO venda_pagamentos (
            venda_id,
            forma_pagamento,
            valor
          ) VALUES (?, ?, ?)
        `,
        [venda.lastID, pagamento.forma, pagamento.valor]
      );
    }

    // As NOVAS vendas a prazo geram contas a receber reais inclusive durante
    // a implantação assistida. Sem backfill, baixa de estoque ou faturamento.
    const dividaRegistrada = Boolean(vendaAPrazo && clienteId);
    if (vendaAPrazo && clienteId) {
      await run(
        `
          INSERT INTO contas_receber (
            venda_id,
            cliente_id,
            valor_original,
            valor_pago,
            saldo,
            status
          ) VALUES (?, ?, ?, 0, ?, 'ABERTO')
        `,
        [venda.lastID, clienteId, valorPrazo, valorPrazo]
      );
    }

    await run(
      `
        INSERT INTO auditoria_operacoes (
          executor_id,
          usuario_sessao_id,
          modulo,
          acao,
          entidade,
          entidade_id,
          descricao
        ) VALUES (?, ?, 'PDV', 'VENDA', 'vendas', ?, ?)
      `,
      [
        dados.executorId,
        dados.usuarioId,
        venda.lastID,
        modoTeste ? `Venda de teste sem baixa de estoque.${dividaRegistrada ? ' Conta a receber real registrada.' : ''} Total: R$ ${total.toFixed(2)}. Operador: ${dados.operador || 'login'}.` : vendaAPrazo
          ? `Venda A PRAZO concluída no PDV. Total: R$ ${total.toFixed(2)}. Operador: ${dados.operador || 'login'}.`
          : `Venda concluída no PDV. Total: R$ ${total.toFixed(2)}. Operador: ${dados.operador || 'login'}.`,
      ]
    );

    const registro = await get<any>('SELECT criado_em AS criadoEm FROM vendas WHERE id=?',[venda.lastID]);
    return {
      sucesso: true,
      vendaId: venda.lastID,
      modoTeste,
      dividaRegistrada,
      criadoEm: registro?.criadoEm,
      operador: dados.operador || null,
      valorTotal: total,
      quantidadeItens: itensPreparados.reduce(
        (soma, item) => soma + item.quantidade,
        0
      ),
    };
  });
}

export async function buscarVendaPorId(id: number) {
  const venda = await get<any>(
    `
      SELECT
        v.id,
        v.loja_id,
        v.usuario_id,
        l.nome AS loja,
        v.local_id,
        le.nome AS local,
        v.status,
        v.valor_total,
        v.observacao,
        v.criado_em,
        CASE WHEN ${vendaTesteSql()} THEN 1 ELSE 0 END AS modoTeste,
        (SELECT a.descricao FROM auditoria_operacoes a WHERE a.modulo='PDV' AND a.acao='VENDA' AND a.entidade='vendas' AND a.entidade_id=v.id ORDER BY a.id DESC LIMIT 1) AS operadorAuditoria,
        u.nome AS usuario,
        e.nome AS executor
      FROM vendas v
      INNER JOIN lojas l ON l.id = v.loja_id
      INNER JOIN locais_estoque le ON le.id = v.local_id
      LEFT JOIN usuarios u ON u.id = v.usuario_id
      LEFT JOIN executores e ON e.id = v.executor_id
      WHERE v.id = ?
      LIMIT 1
    `,
    [id]
  );

  if (!venda) throw new Error('Venda não encontrada.');
  venda.operador = operadorVendaAuditada(venda.operadorAuditoria);
  venda.modoTeste = Boolean(Number(venda.modoTeste));
  delete venda.operadorAuditoria;

  const itens = await all(
    `
      SELECT
        vi.produto_id,
        vi.ean,
        vi.descricao,
        vi.quantidade,
        vi.preco_unitario,
        vi.subtotal
      FROM venda_itens vi
      WHERE vi.venda_id = ?
      ORDER BY vi.id
    `,
    [id]
  );

  const pagamentos = await all(
    `
      SELECT forma_pagamento, valor
      FROM venda_pagamentos
      WHERE venda_id = ?
      ORDER BY id
    `,
    [id]
  );

  return { ...venda, itens, pagamentos, ajustesPreco: await ajustesPrecoDaVenda(id) };
}
