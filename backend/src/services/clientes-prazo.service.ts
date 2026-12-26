import { normalizarBusca } from '../domain/busca-texto';
import { textoBuscaSql } from '../database/busca-texto-sql';
import db from '../database/database';
import { escopoLojaSql } from './escopo-lojas.service';
import { garantirVinculosCadastros, cadastroVisivelSql, lojaCadastroAtual, vincularCadastroNaLoja, exigirCadastroNaLoja } from './cadastros-lojas.service';
import { obterUsuarioAcesso } from './acessos.service';
import { centavosPdv } from '../domain/pdv-operacao';
import { comBloqueioBanco, transacaoCaixa, atualizarFechamentoAposRecebimento, garantirEstruturaCaixas, exigirSessaoAberta, operadorSessao, obterExecutorUsuario } from './caixas.service';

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

function numero(valor: unknown) {
  const n = Number(String(valor ?? 0).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function arredondar(valor: number) {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

function somenteNumeros(valor: unknown) {
  return String(valor ?? '').replace(/\D/g, '');
}

async function garantirEstrutura() {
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

  await run(
    'CREATE INDEX IF NOT EXISTS idx_clientes_nome ON clientes(nome)'
  );
  await run(
    'CREATE INDEX IF NOT EXISTS idx_clientes_telefone ON clientes(telefone)'
  );
  await run(
    'CREATE INDEX IF NOT EXISTS idx_contas_receber_cliente ON contas_receber(cliente_id)'
  );
  await run(
    'CREATE INDEX IF NOT EXISTS idx_recebimentos_conta ON contas_receber_recebimentos(conta_receber_id)'
  );
  await garantirEstruturaCaixas();
  await garantirVinculosCadastros();
}

export async function listarClientesPrazo(termo = '') {
  await garantirEstrutura();

  const q = String(termo || '').trim();
  const like = `%${normalizarBusca(q)}%`;
  const digitos = somenteNumeros(q);
  const likeDigitos = `%${digitos}%`;

  return all<any>(
    `
      SELECT
        c.id,
        c.nome,
        c.cpf,
        c.telefone,
        COALESCE(c.limite_credito, 0) AS limiteCredito,
        c.credito_bloqueado AS creditoBloqueado,
        c.limite_apos_quitacao AS limiteAposQuitacao,
        c.ativo,
        c.criado_em AS criadoEm,
        COUNT(DISTINCT CASE WHEN cr.venda_id IS NOT NULL THEN cr.id ELSE NULL END) AS quantidadeCompras,
        COALESCE(SUM(cr.valor_original), 0) AS totalComprado,
        COALESCE(SUM(cr.valor_pago), 0) AS totalPago,
        COALESCE(SUM(cr.saldo), 0) AS saldoDevedor,
        COALESCE((SELECT SUM(cr_global.saldo) FROM contas_receber cr_global WHERE cr_global.cliente_id = c.id), 0) AS saldoDevedorGlobal,
        MAX(0, COALESCE(c.limite_credito, 0) - COALESCE((SELECT SUM(cr_global.saldo) FROM contas_receber cr_global WHERE cr_global.cliente_id = c.id), 0)) AS limiteDisponivel,
        SUM(CASE WHEN cr.status = 'ABERTO' THEN 1 ELSE 0 END) AS contasAbertas,
        SUM(CASE WHEN cr.status = 'PARCIAL' THEN 1 ELSE 0 END) AS contasParciais
      FROM clientes c
      LEFT JOIN contas_receber cr
        ON cr.cliente_id = c.id
        AND ( (cr.venda_id IS NULL AND ${escopoLojaSql('cr.loja_id')}) OR EXISTS (SELECT 1 FROM vendas v_escopo WHERE v_escopo.id = cr.venda_id AND ${escopoLojaSql('v_escopo.loja_id')}) )
      WHERE c.ativo = 1
        AND ${cadastroVisivelSql('cliente','c.id')}
        AND (
          ? = ''
          OR ${textoBuscaSql('c.nome')} LIKE ?
          OR (? <> '' AND (c.cpf LIKE ? OR c.telefone LIKE ?))
        )
      GROUP BY c.id
      ORDER BY
        CASE WHEN COALESCE(SUM(cr.saldo), 0) > 0 THEN 0 ELSE 1 END,
        c.nome
      LIMIT 300
    `,
    [q, like, digitos, likeDigitos, likeDigitos]
  );
}

export async function buscarClientePrazoPorId(clienteId: number) {
  await garantirEstrutura();

  const cliente = await get<any>(
    `
      SELECT
        c.id,
        c.nome,
        c.cpf,
        c.telefone,
        COALESCE(c.limite_credito, 0) AS limiteCredito,
        c.credito_bloqueado AS creditoBloqueado,
        c.limite_apos_quitacao AS limiteAposQuitacao,
        c.ativo,
        c.criado_em AS criadoEm,
        COUNT(DISTINCT CASE WHEN cr.venda_id IS NOT NULL THEN cr.id ELSE NULL END) AS quantidadeCompras,
        COALESCE(SUM(cr.valor_original), 0) AS totalComprado,
        COALESCE(SUM(cr.valor_pago), 0) AS totalPago,
        COALESCE(SUM(cr.saldo), 0) AS saldoDevedor,
        COALESCE((SELECT SUM(cr_global.saldo) FROM contas_receber cr_global WHERE cr_global.cliente_id = c.id), 0) AS saldoDevedorGlobal,
        MAX(0, COALESCE(c.limite_credito, 0) - COALESCE((SELECT SUM(cr_global.saldo) FROM contas_receber cr_global WHERE cr_global.cliente_id = c.id), 0)) AS limiteDisponivel
      FROM clientes c
      LEFT JOIN contas_receber cr
        ON cr.cliente_id = c.id
        AND ( (cr.venda_id IS NULL AND ${escopoLojaSql('cr.loja_id')}) OR EXISTS (SELECT 1 FROM vendas v_escopo WHERE v_escopo.id = cr.venda_id AND ${escopoLojaSql('v_escopo.loja_id')}) )
      WHERE c.id = ?
        AND ${cadastroVisivelSql('cliente','c.id')}
      GROUP BY c.id
    `,
    [clienteId]
  );

  if (!cliente) {
    throw new Error('Cliente não encontrado.');
  }

  const contas = await all<any>(
    `
      SELECT
        cr.id,
        cr.venda_id AS vendaId,
        cr.origem,
        cr.valor_original AS valorOriginal,
        cr.valor_pago AS valorPago,
        cr.saldo,
        cr.status,
        cr.criado_em AS criadoEm,
        v.criado_em AS vendaCriadaEm,
        COALESCE(v.valor_total,cr.valor_original) AS valorVenda,
        COALESCE(cr.loja_id,v.loja_id) AS lojaId,
        l.nome AS lojaNome,
        v.executor_id AS executorId,
        e.nome AS executorNome
      FROM contas_receber cr
      LEFT JOIN vendas v
        ON v.id = cr.venda_id
      LEFT JOIN lojas l
        ON l.id = COALESCE(cr.loja_id,v.loja_id)
      LEFT JOIN executores e
        ON e.id = v.executor_id
      WHERE cr.cliente_id = ?
        AND ${escopoLojaSql('COALESCE(cr.loja_id,v.loja_id)')}
      ORDER BY cr.criado_em DESC, cr.id DESC
    `,
    [clienteId]
  );

  // O item guarda a descrição e o valor efetivamente vendidos, não o preço
  // atual do catálogo. Contas importadas não têm itens inventados.
  const itens=await all<any>(`SELECT cr.id AS contaId,vi.id,vi.descricao,vi.quantidade,
    vi.preco_unitario AS precoUnitario,vi.subtotal
    FROM contas_receber cr JOIN vendas v ON v.id=cr.venda_id
    JOIN venda_itens vi ON vi.venda_id=v.id
    WHERE cr.cliente_id=? AND ${escopoLojaSql('v.loja_id')}
    ORDER BY cr.id,vi.id`,[clienteId]);
  const itensPorConta=new Map<number,any[]>();
  for (const {contaId,...item} of itens) {
    const id=Number(contaId);
    if(!itensPorConta.has(id))itensPorConta.set(id,[]);
    itensPorConta.get(id)!.push(item);
  }

  const recebimentos = await all<any>(
    `
      SELECT
        r.id,
        r.conta_receber_id AS contaReceberId,
        r.venda_id AS vendaId,
        r.valor,
        r.forma_pagamento AS formaPagamento,
        r.observacao,
        r.recebido_em AS recebidoEm,
        e.nome AS executorNome,
        u.nome AS usuarioNome
      FROM contas_receber_recebimentos r
      JOIN contas_receber cr ON cr.id=r.conta_receber_id
      LEFT JOIN vendas v ON v.id=cr.venda_id
      LEFT JOIN executores e
        ON e.id = r.executor_id
      LEFT JOIN usuarios u
        ON u.id = r.usuario_id
      WHERE r.cliente_id = ?
        AND ${escopoLojaSql('COALESCE(cr.loja_id,v.loja_id)')}
      ORDER BY r.recebido_em DESC, r.id DESC
    `,
    [clienteId]
  );

  return {
    cliente,
    contas:contas.map(conta=>({...conta,itens:itensPorConta.get(Number(conta.id))||[]})),
    recebimentos,
  };
}

export async function atualizarLimiteCreditoCliente(
  clienteId: number,
  limiteCredito: number | string
) {
  await garantirEstrutura();

  const id = Number(clienteId);
  const limite = arredondar(numero(limiteCredito));

  if (!id) throw new Error('Cliente inválido.');
  if (limite < 0) throw new Error('O limite de crédito não pode ser negativo.');

  const cliente = await get<any>(
    `SELECT id,credito_bloqueado,limite_apos_quitacao FROM clientes WHERE id = ? AND ${cadastroVisivelSql('cliente','clientes.id')} LIMIT 1`,
    [id]
  );

  if (!cliente) throw new Error('Cliente não encontrado.');
  if (Number(cliente.credito_bloqueado) || cliente.limite_apos_quitacao != null) throw new Error('Crédito bloqueado por regra de cobrança.');

  await run(
    `UPDATE clientes
     SET limite_credito = ?, atualizado_em = CURRENT_TIMESTAMP
     WHERE id = ? AND credito_bloqueado=0 AND limite_apos_quitacao IS NULL`,
    [limite, id]
  );

  const saldo = await get<any>(
    `SELECT COALESCE(SUM(saldo), 0) AS saldoDevedor
     FROM contas_receber
     WHERE cliente_id = ? AND status <> 'PAGO'
       AND ((venda_id IS NULL AND ${escopoLojaSql('contas_receber.loja_id')}) OR EXISTS (SELECT 1 FROM vendas v_escopo WHERE v_escopo.id = contas_receber.venda_id AND ${escopoLojaSql('v_escopo.loja_id')}))`,
    [id]
  );

  const saldoDevedor = arredondar(numero(saldo?.saldoDevedor));
  // The credit limit belongs to the customer across all markets. Expose only
  // the remaining allowance; debt details stay restricted to permitted stores.
  const credito = await get<any>('SELECT COALESCE(SUM(saldo), 0) AS comprometido FROM contas_receber WHERE cliente_id = ?', [id]);
  const comprometido = arredondar(numero(credito?.comprometido));

  return {
    clienteId: id,
    limiteCredito: limite,
    saldoDevedor,
    limiteDisponivel: arredondar(Math.max(0, limite - comprometido)),
    bloqueado: comprometido >= limite,
  };
}

type RecebimentoEntrada = {
  valor: number | string;
  formaPagamento: string;
  executorId?: number;
  usuarioId: number;
  observacao?: string;
};

async function registrarRecebimentoImpl(
  contaReceberId: number,
  dados: RecebimentoEntrada
) {
  await garantirEstrutura();

  const valor = arredondar(numero(dados.valor));
  const formaPagamento = String(dados.formaPagamento || '')
    .trim()
    .toUpperCase();

  if (valor <= 0) {
    throw new Error('Informe um valor de recebimento maior que zero.');
  }

  if (!['PIX','DINHEIRO','DEBITO','CREDITO','DEBITO_LARANJA','DEBITO_AMARELA','CREDITO_AMARELA','VALE_ALIMENTACAO','TRANSFERENCIA','OUTROS'].includes(formaPagamento)) {
    throw new Error('Informe a forma de pagamento.');
  }

  const conta = await get<any>(
    `
      SELECT
        cr.id,
        cr.venda_id AS vendaId,
        cr.cliente_id AS clienteId,
        cr.valor_original AS valorOriginal,
        cr.valor_pago AS valorPago,
        cr.saldo,
        cr.status
      FROM contas_receber cr
      WHERE cr.id = ?
        AND ( (cr.venda_id IS NULL AND ${escopoLojaSql('cr.loja_id')}) OR EXISTS (SELECT 1 FROM vendas v_escopo WHERE v_escopo.id = cr.venda_id AND ${escopoLojaSql('v_escopo.loja_id')}) )
      LIMIT 1
    `,
    [contaReceberId]
  );

  if (!conta) {
    throw new Error('Conta a receber não encontrada.');
  }

  const saldoAtual = arredondar(numero(conta.saldo));

  if (saldoAtual <= 0 || String(conta.status).toUpperCase() === 'PAGO') {
    throw new Error('Esta conta já está paga.');
  }

  if (valor > saldoAtual + 0.001) {
    throw new Error(
      `O recebimento não pode ser maior que o saldo de R$ ${saldoAtual
        .toFixed(2)
        .replace('.', ',')}.`
    );
  }

  return transacaoCaixa(async()=>{
    const novoValorPago = arredondar(numero(conta.valorPago) + valor);
    const novoSaldo = arredondar(Math.max(0, numero(conta.valorOriginal) - novoValorPago));
    const novoStatus = novoSaldo <= 0 ? 'PAGO' : 'PARCIAL';

    const recebimento = await run(
      `
        INSERT INTO contas_receber_recebimentos (
          conta_receber_id,
          cliente_id,
          venda_id,
          valor,
          forma_pagamento,
          executor_id,
          usuario_id,
          observacao
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        conta.id,
        conta.clienteId,
        conta.vendaId,
        valor,
        formaPagamento,
        dados.executorId || null,
        dados.usuarioId,
        String(dados.observacao || '').trim() || null,
      ]
    );

    await run(
      `
        UPDATE contas_receber
        SET valor_pago = ?,
            saldo = ?,
            status = ?,
            atualizado_em = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      [novoValorPago, novoSaldo, novoStatus, conta.id]
    );

    // Somente a quitação integral libera os clientes com limite programado.
    await run(`UPDATE clientes SET limite_credito=limite_apos_quitacao,limite_apos_quitacao=NULL,atualizado_em=CURRENT_TIMESTAMP
      WHERE id=? AND credito_bloqueado=0 AND limite_apos_quitacao IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM contas_receber WHERE cliente_id=? AND saldo>0)`,[conta.clienteId,conta.clienteId]);
    const loja=await get<any>('SELECT COALESCE(cr.loja_id,v.loja_id) AS lojaId FROM contas_receber cr LEFT JOIN vendas v ON v.id=cr.venda_id WHERE cr.id=?',[conta.id]);
    if(loja) await atualizarFechamentoAposRecebimento(Number(loja.lojaId),dados.usuarioId);

    return {
      recebimentoId: recebimento.lastID,
      contaReceberId: conta.id,
      valorRecebido: valor,
      valorPago: novoValorPago,
      saldo: novoSaldo,
      status: novoStatus,
    };
  });
}

export async function cadastrarClientePrazo(dados: any) {
  await garantirEstrutura();
  return comBloqueioBanco(async () => {
    const lojaId = lojaCadastroAtual(dados.lojaId);
    const nome = String(dados.nome || '').trim(), cpf = somenteNumeros(dados.cpf) || null, telefone = somenteNumeros(dados.telefone) || null;
    if (nome.length < 2 || nome.length > 150 || (cpf && cpf.length !== 11) || (telefone && (telefone.length < 10 || telefone.length > 11))) throw new Error('Informe o nome. CPF e telefone, se preenchidos, devem ser válidos.');
    const limite = Number(dados.limiteCredito ?? 0);
    if (!Number.isFinite(limite) || limite < 0) throw new Error('Informe um limite de crédito válido.');
    let cliente = cpf ? await get<any>('SELECT id FROM clientes WHERE cpf = ?', [cpf]) : undefined;
    if (!cliente) cliente = { id: (await run('INSERT INTO clientes(nome,cpf,telefone,limite_credito) VALUES (?,?,?,?)',[nome,cpf,telefone,arredondar(limite)])).lastID };
    await vincularCadastroNaLoja('cliente', Number(cliente.id), lojaId);
    return (await buscarClientePrazoPorId(Number(cliente.id))).cliente;
  });
}
export function registrarRecebimento(...args: Parameters<typeof registrarRecebimentoImpl>) {
  return transacaoCaixa(() => registrarRecebimentoImpl(...args));
}


// Recebe uma dívida real no caixa da Matriz, sem criar uma nova venda.
// Distribui o valor pelas contas em ordem cronológica dentro da mesma transação.
export async function registrarRecebimentoClientePdv(clienteId:number, usuarioId:number, caixaSessaoId:number, dados:any) {
  await garantirEstrutura();
  const valorText=String(dados?.valor ?? '').trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(valorText)) throw new Error('Informe um valor válido com até dois centavos.');
  const valor=Number(valorText.replace(',','.')), centavos=centavosPdv(valor);
  if (!Number.isSafeInteger(clienteId) || clienteId<=0 || !Number.isSafeInteger(centavos) || centavos<=0 || valor>999999999.99) throw new Error('Informe um cliente e um valor de recebimento válidos.');
  const forma=String(dados?.formaPagamento||'');
  if (!['PIX','DINHEIRO','DEBITO_LARANJA','DEBITO_AMARELA','CREDITO_AMARELA','VALE_ALIMENTACAO'].includes(forma)) throw new Error('Escolha uma forma de pagamento disponível na Matriz.');
  const chave=String(dados?.chaveRecebimento||'').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(chave)) throw new Error('Identificador de recebimento inválido. Reabra a tela.');
  return transacaoCaixa(async()=>{
    const acesso=await obterUsuarioAcesso(usuarioId);
    if (!acesso || !acesso.permissoes.includes('pdv')) throw new Error('Acesso ao caixa não autorizado.');
    const sessao=await exigirSessaoAberta(acesso);
    if (!sessao.matriz || Number(sessao.id)!==caixaSessaoId) throw new Error('Recebimento exclusivo do caixa aberto da Matriz.');
    const lojaId=Number(sessao.lojaId);
    const operador=await operadorSessao(caixaSessaoId);
    if (!operador || dados.operador!==operador) throw new Error('Confirme quem está operando o caixa antes de receber.');
    await exigirCadastroNaLoja('cliente',clienteId,lojaId);
    const buscarCliente=async()=>{
      const c=await get<any>(`SELECT id,nome,cpf,telefone,limite_credito AS limiteCredito,
        credito_bloqueado AS creditoBloqueado,limite_apos_quitacao AS limiteAposQuitacao,
        COALESCE((SELECT SUM(cr.saldo) FROM contas_receber cr LEFT JOIN vendas v ON v.id=cr.venda_id WHERE cr.cliente_id=c.id AND COALESCE(cr.loja_id,v.loja_id)=?),0) AS saldoDevedor,
        COALESCE((SELECT SUM(cr.saldo) FROM contas_receber cr WHERE cr.cliente_id=c.id),0) AS saldoDevedorGlobal
        FROM clientes c WHERE c.id=? AND c.ativo=1`,[lojaId,clienteId]);
      if (!c) throw new Error('Cliente não encontrado ou inativo.');
      return {...c,limiteDisponivel:arredondar(Math.max(0,numero(c.limiteCredito)-numero(c.saldoDevedorGlobal)))};
    };
    const cliente=await buscarCliente();
    // Reenvio da mesma operação é idempotente, inclusive após falha de rede.
    const anterior=await get<any>(`SELECT descricao FROM auditoria_operacoes WHERE modulo='PDV' AND acao='RECEBIMENTO_CLIENTE_PRAZO' AND entidade='caixas_sessoes'
      AND entidade_id=? AND descricao LIKE ? ORDER BY id DESC LIMIT 1`,[caixaSessaoId,'%'+chave+'%']);
    if (anterior) {
      const r=JSON.parse(anterior.descricao);
      if (r.chaveRecebimento!==chave || r.clienteId!==clienteId || r.valor!==centavos/100 || r.formaPagamento!==forma) throw new Error('Este identificador já foi utilizado em outro recebimento. Confira o histórico antes de tentar novamente.');
      return {cliente,valorRecebido:r.valor,recebimentos:r.recebimentos,repetido:true};
    }
    const contas=await all<any>(`SELECT cr.id,cr.saldo FROM contas_receber cr LEFT JOIN vendas v ON v.id=cr.venda_id
      WHERE cr.cliente_id=? AND COALESCE(cr.loja_id,v.loja_id)=? AND cr.saldo>0 AND cr.status<>'PAGO'
        AND (cr.venda_id IS NULL OR v.status='CONCLUIDA')
      ORDER BY CASE WHEN cr.venda_id IS NULL THEN 0 ELSE 1 END,COALESCE(v.criado_em,cr.criado_em),cr.id`,[clienteId,lojaId]);
    const saldo=contas.reduce((s,c)=>s+centavosPdv(numero(c.saldo)),0);
    if (dados.saldoEsperado!==undefined && centavosPdv(numero(dados.saldoEsperado))!==saldo) throw new Error('O saldo mudou desde a consulta. Feche e pesquise o cliente novamente.');
    if (centavos>saldo) throw new Error('Valor maior que o saldo em aberto de '+(saldo/100).toFixed(2).replace('.',',')+'.');
    const executor=await obterExecutorUsuario(acesso);
    const observacao='PDV Matriz · Operador: '+operador+(String(dados.observacao||'').trim()?' · '+String(dados.observacao).trim().slice(0,400):'');
    let restante=centavos;
    const recebimentos=[];
    for(const conta of contas){
      if(!restante)break;
      const parcela=Math.min(restante,centavosPdv(numero(conta.saldo)));
      const r=await registrarRecebimentoImpl(Number(conta.id),{valor:parcela/100,formaPagamento:forma,executorId:executor.id,usuarioId,observacao});
      recebimentos.push(r);restante-=parcela;
    }
    if(restante!==0)throw new Error('Não foi possível distribuir integralmente o pagamento.');
    await run("INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES (?,?,'PDV','RECEBIMENTO_CLIENTE_PRAZO','caixas_sessoes',?,?)",
      [executor.id,usuarioId,caixaSessaoId,JSON.stringify({chaveRecebimento:chave,clienteId,cliente:cliente.nome,lojaId,operador,valor:centavos/100,formaPagamento:forma,recebimentos})]);
    return {cliente:await buscarCliente(),valorRecebido:centavos/100,recebimentos,repetido:false};
  });
}
