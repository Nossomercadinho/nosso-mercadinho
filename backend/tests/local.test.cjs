const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const sqlite3 = require('sqlite3');
const bcrypt = require('bcrypt');

// Runs against a disposable database and a separate API process.
// The application's local database and credentials are never used.
test('instalação nova e fluxos operacionais', { timeout: 60000 }, async t => {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nosso-mercadinho-test-'));
  fs.mkdirSync(path.join(temp, 'src', 'database'), { recursive: true });
  const port = await new Promise(resolve => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const value = server.address().port;
      server.close(() => resolve(value));
    });
  });
  let logs = '';
  let db;
  const clock = path.join(temp, 'clock.cjs');
  fs.writeFileSync(clock, `
    process.on('message', iso => {
      require('node:test').mock.timers.reset();
      if (iso) require('node:test').mock.timers.enable({ apis: ['Date'], now: new Date(iso) });
      process.send('clock');
    });
  `);
  const child = spawn(process.execPath, ['-r', clock, '-r', require.resolve('ts-node/register/transpile-only'), path.join(root, 'src/app.ts')], {
    cwd: temp,
    env: { ...process.env, DB_CLIENT: "sqlite", DATABASE_URL: "", PORT: String(port), JWT_SECRET: randomBytes(32).toString('hex'), TS_NODE_PROJECT: path.join(root, 'tsconfig.json') },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  child.stdout.on('data', data => { logs += data; });
  child.stderr.on('data', data => { logs += data; });
  t.after(async () => {
    if (db) await new Promise(resolve => db.close(resolve));
    if (child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    const resolved = path.resolve(temp);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('nosso-mercadinho-test-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  // A loaded schema alone is insufficient: all startup services must finish
  // before the API can listen, especially with concurrent ts-node test workers.
  const startupDeadline = Date.now() + 30000;
  let ready = false;
  while (Date.now() < startupDeadline) {
    assert.equal(child.exitCode, null, logs);
    try {
      const response = await fetch(base + '/api', { signal: AbortSignal.timeout(1000) });
      await response.text();
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, `A API não concluiu a inicialização em 30s.\n${logs}`);
  db = new sqlite3.Database(path.join(temp, 'src/database/nosso-mercadinho.db'));
  const get = (sql, args = []) => new Promise((resolve, reject) => db.get(sql, args, (error, row) => error ? reject(error) : resolve(row)));
  const run = (sql, args = []) => new Promise((resolve, reject) => db.run(sql, args, function (error) { error ? reject(error) : resolve(this.lastID); }));
  assert.ok((await get('SELECT COUNT(*) AS total FROM locais_estoque')).total, 'A inicialização deve preparar os locais de estoque.');
  const password = randomBytes(16).toString('hex');
  const hash = await bcrypt.hash(password, 4);
  for (const role of ['ADMINISTRADOR', 'CAIXA', 'OPERADOR']) {
    await run('INSERT INTO usuarios (nome,email,senha,perfil) VALUES (?,?,?,?)', [role, `${role.toLowerCase()}@teste.local`, hash, role]);
  }
  await run('INSERT INTO executores (codigo,nome) VALUES (?,?)', ['TESTE', 'Executor de teste']);
  const request = async (route, token, method = 'GET', body, expected = 200, headers = {}) => {
    const response = await fetch(base + route, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(data)}\n${logs}`);
    return data;
  };
  const admin = (await request('/api/auth/login', null, 'POST', { email: 'administrador@teste.local', senha: password })).token;
  const cashier = (await request('/api/auth/login', null, 'POST', { email: 'caixa@teste.local', senha: password })).token;
  const operator = (await request('/api/auth/login', null, 'POST', { email: 'operador@teste.local', senha: password })).token;

  await t.test('cria Matriz e tabelas necessárias sem depender de banco antigo', async () => {
    assert.equal((await get('SELECT nome FROM lojas WHERE id = 1')).nome, 'Matriz');
    assert.equal((await get('SELECT permite_venda FROM locais_estoque WHERE id = 1')).permite_venda, 1);
    for (const table of ['executores', 'produtos_lojas', 'auditoria_operacoes']) {
      assert.equal((await get('SELECT COUNT(*) AS total FROM sqlite_master WHERE type = ? AND name = ?', ['table', table])).total, 1);
    }
  });

  await t.test('todos os módulos conseguem consultar uma instalação nova', async () => {
    for (const route of ['/api/produtos/matriz/catalogo', '/api/estoque', '/api/estoque/movimentacoes', '/api/fornecedores', '/api/financeiro', '/api/financeiro/resumo', '/api/financeiro/categorias', '/api/nfe', '/api/executores', '/api/vendas-gestao', '/api/clientes-prazo', '/api/vendas/pdv/locais', '/api/fechamento-diario', '/api/fechamento-diario/executores', '/api/caixas/contexto', '/api/caixas', '/api/usuarios']) {
      await request(route, admin);
    }
  });

  await t.test('login e permissões de Caixa e Operador', async () => {
    await request('/api/produtos', null, 'GET', null, 401);
    await request('/api/auth/login', null, 'POST', { email: 'caixa@teste.local', senha: 'errada' }, 401);
    await request('/api/financeiro/resumo', cashier, 'GET', null, 403);
    await request('/api/fechamento-diario', cashier);
    await request('/api/fechamento-diario', operator, 'GET', null, 403);
  });

  let productId;
  await t.test('cadastro de produto integra catálogo da Matriz e saldo inicial', async () => {
    const product = await request('/api/produtos', admin, 'POST', { ean: '7890000000001', nome: 'Produto de teste', precoVenda: 10, precoCusto: 5, estoqueInicial: 8, estoqueMinimo: 2, unidadeMedida: 'UN' }, 201);
    productId = product.id;
    const catalog = await request('/api/produtos/matriz/catalogo', admin);
    assert.equal(catalog.produtos[0].quantidade, 8);
    assert.equal(catalog.produtos[0].preco_venda, 10);
  });

  await t.test('venda no PDV reduz saldo e registra auditoria', async () => {
    await request('/api/caixas/operadores', admin, 'PUT', {lojaId:1,nomes:['Operador Teste']});
    const payload = { operador:'Operador Teste', itens: [{ produtoId: productId, quantidade: 2 }], pagamentos: [{ forma: 'PIX', valor: 20 }] };
    await request('/api/vendas', cashier, 'POST', payload, 400);
    const opened = await request('/api/caixas/abrir', cashier, 'POST', { lojaId: 1, localId: 1, saldoInicial: 50, operador:'Operador Teste' }, 201);
    assert.equal(opened.sessao.usuarioNome, 'CAIXA');
    const sale = await request('/api/vendas', cashier, 'POST', payload, 201);
    assert.ok(sale);
    assert.equal(sale.caixaSessaoId, opened.sessao.id);
    assert.equal(sale.executor.nome, 'CAIXA');
    assert.equal((await get('SELECT quantidade FROM estoque_saldos WHERE produto_id = ? AND local_id = 1', [productId])).quantidade, opened.sessao.modoTeste ? 8 : 6);
    const catalog = await request('/api/produtos', admin);
    assert.equal(catalog.produtos[0].estoque, opened.sessao.modoTeste ? 8 : 6, 'O catálogo deve refletir o saldo após a venda, não o estoque inicial.');
    assert.equal((await get("SELECT COUNT(*) AS total FROM auditoria_operacoes WHERE acao='VENDA'")).total, 1);
    const management = await request('/api/vendas-gestao', admin);
    assert.equal(management.resumo.total, opened.sessao.modoTeste ? 0 : 20);
    assert.equal(management.resumoTeste.total, opened.sessao.modoTeste ? 20 : 0);
    const closed = await request(`/api/caixas/${opened.sessao.id}/fechar`, cashier, 'POST', { valorContado: 50, operador:'Operador Teste', conferidos:{PIX:20} });
    assert.equal(closed.resumo.totalVendas, 20);
    assert.equal(closed.sessao.diferenca, 0, 'Venda em PIX não aumenta o dinheiro esperado no caixa.');
  });

  await t.test('fechamento de Caixa salva e exige motivo para alteração', async () => {
    const closing = { dataReferencia: '2026-10-14', dinheiro: 10, pix: 20, executorId: 1 };
    await request('/api/fechamento-diario', cashier, 'PUT', closing);
    const read = await request('/api/fechamento-diario?data=2026-10-14', cashier);
    assert.equal(read.fechamento.totalInformado, 30);
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, dinheiro: 15 }, 400);
    assert.equal((await request('/api/fechamento-diario?data=2026-10-14', cashier)).fechamento.totalInformado, 30);
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, dinheiro: 15, motivoAlteracao: 'Conferência corrigida' });
    assert.equal((await request('/api/fechamento-diario?data=2026-10-14', cashier)).fechamento.totalInformado, 35);
    assert.equal((await get("SELECT COUNT(*) AS total FROM fechamentos_diarios_historico WHERE fechamento_id=(SELECT id FROM fechamentos_diarios WHERE data_referencia='2026-10-14')")).total, 2);
  });

  await t.test('conferência da Matriz calcula faturamento e recupera os detalhes auditados', async () => {
    const caixa = { inicial: 100, final: 300, retiradas: 50, itau: 200, pagbank: 300 };
    const closing = { dataReferencia: '2026-10-15', lojaId: 1, caixa, dinheiro: 9999, pix: 9999, totalInformado: 99999 };
    const saved = await request('/api/fechamento-diario', cashier, 'PUT', closing);
    assert.equal(saved.fechamento.totalInformado, 750);
    assert.equal(saved.fechamento.dinheiro, 250);
    assert.equal(saved.fechamento.pix, 0, 'Campos antigos não podem duplicar o faturamento.');
    const read = await request('/api/fechamento-diario?data=2026-10-15&lojaId=1', cashier);
    assert.deepEqual(read.fechamento.caixa, { versao: 1, ...caixa });
    const list = await request('/api/fechamento-diario?lojaId=1', cashier);
    assert.deepEqual(list.fechamentos.find(f => f.dataReferencia === '2026-10-15').caixa, read.fechamento.caixa);
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, caixa: { ...caixa, final: 350 } }, 400);
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, caixa: { ...caixa, final: 350 }, motivoAlteracao: 'Recontagem física' });
    const updated = await request('/api/fechamento-diario?data=2026-10-15&lojaId=1', cashier);
    assert.equal(updated.fechamento.totalInformado, 800);
    assert.equal(updated.fechamento.caixa.final, 350);
    const audit = await get('SELECT dados_antes, dados_depois FROM fechamentos_diarios_historico WHERE fechamento_id = ? ORDER BY id DESC LIMIT 1', [updated.fechamento.id]);
    assert.equal(JSON.parse(audit.dados_antes).caixa.final, 300);
    assert.equal(JSON.parse(audit.dados_depois).caixa.final, 350);
    await request('/api/fechamento-diario', cashier, 'PUT', { dataReferencia: '2026-10-15', dinheiro: 10, motivoAlteracao: 'Cliente antigo' }, 400);
    assert.equal((await request('/api/fechamento-diario?data=2026-10-15', cashier)).fechamento.totalInformado, 800);
  });

  await t.test('conferência valida valores, preserva centavos e não mascara diferença negativa', async () => {
    const closing = { dataReferencia: '2026-10-16', caixa: { inicial: 100, final: 80, retiradas: 0, itau: 0.1, pagbank: 0.2 } };
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, caixa: { ...closing.caixa, inicial: -1 } }, 400);
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, caixa: { ...closing.caixa, final: '' } }, 400);
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, caixa: { ...closing.caixa, retiradas: 'abc' } }, 400);
    const saved = await request('/api/fechamento-diario', cashier, 'PUT', closing);
    assert.equal(saved.fechamento.dinheiro, -20);
    assert.equal(saved.fechamento.totalInformado, -19.7);
  });


  await t.test('entradas do mês incluem fechamentos salvos uma vez e refletem correções', async () => {
    const baseline = (await request('/api/financeiro/resumo?lojaId=1', admin)).resumo;
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-28`;
    const closing = { lojaId: 1, dataReferencia: date, caixa: { inicial: 100, final: 120, retiradas: 7, itau: 20, pagbank: 30 } };
    await request('/api/fechamento-diario', cashier, 'PUT', closing);
    const first = (await request('/api/financeiro/resumo?lojaId=1', admin)).resumo;
    assert.equal(first.entradasMes, Math.round((baseline.entradasMes + 77) * 100) / 100);
    assert.equal(first.saldoMes, Math.round((first.entradasMes - first.saidasMes) * 100) / 100);
    const again = (await request('/api/financeiro/resumo?lojaId=1', admin)).resumo;
    assert.equal(again.entradasMes, first.entradasMes);
    await request('/api/fechamento-diario', cashier, 'PUT', { ...closing, caixa: { ...closing.caixa, final: 131 }, motivoAlteracao: 'Recontagem do caixa' });
    const updated = (await request('/api/financeiro/resumo?lojaId=1', admin)).resumo;
    assert.equal(updated.entradasMes, Math.round((baseline.entradasMes + 88) * 100) / 100);
    const outside = { ...closing, dataReferencia: '2000-01-01' };
    await request('/api/fechamento-diario', cashier, 'PUT', outside);
    assert.equal((await request('/api/financeiro/resumo?lojaId=1', admin)).resumo.entradasMes, updated.entradasMes);
    await request('/api/financeiro/fechamentos-caixa', admin, 'POST', { lojaId: 1, dataFechamento: date, valorEspecie: 38, valorMaquininhas: 50 }, 400);
    assert.equal((await request('/api/financeiro/resumo?lojaId=1', admin)).resumo.entradasMes, updated.entradasMes, 'O mesmo dia registrado no Financeiro não pode duplicar o fechamento diário.');
  });


  await t.test('integra lançamentos e recebimentos na mesma transação e corrige sem duplicar', async () => {
    const f = (await request('/api/fechamento-diario?data=2026-10-15', admin)).fechamento;
    const doc = `FECHAMENTO-DIARIO-${f.id}`;
    const lancamento = await get('SELECT * FROM financeiro_lancamentos WHERE numero_documento = ?', [doc]);
    assert.equal(lancamento.valor_original, f.totalInformado);
    assert.equal(lancamento.status, 'RECEBIDO');
    assert.equal((await get('SELECT COUNT(*) AS n FROM financeiro_baixas WHERE lancamento_id = ?', [lancamento.id])).n, 1);
    assert.equal((await get('SELECT valor FROM financeiro_baixas WHERE lancamento_id = ?', [lancamento.id])).valor, f.totalInformado);
    await request(`/api/financeiro/${lancamento.id}`, admin, 'DELETE', null, 400);
    await request(`/api/financeiro/${lancamento.id}`, admin, 'PATCH', { valorOriginal: 1 }, 400);
    await run(`CREATE TRIGGER falha_integracao BEFORE INSERT ON financeiro_baixas
      WHEN NEW.data_baixa = '2030-01-02' BEGIN SELECT RAISE(ABORT, 'Falha simulada'); END`);
    await request('/api/fechamento-diario', admin, 'PUT', { lojaId: 1, dataReferencia: '2030-01-02', outros: 42 }, 500);
    assert.equal((await get("SELECT COUNT(*) AS n FROM fechamentos_diarios WHERE data_referencia = '2030-01-02'")).n, 0);
    assert.equal((await get("SELECT COUNT(*) AS n FROM financeiro_lancamentos WHERE data_vencimento = '2030-01-02'")).n, 0);
    await run('DROP TRIGGER falha_integracao');
  });

  await t.test('sincronização recupera fechamentos históricos por unidade e é idempotente', async () => {
    const loja2 = await run("INSERT INTO lojas (empresa_id, nome, codigo, tipo) VALUES (1, 'TSC I teste', 'TSC1TESTE', 'FILIAL')");
    const loja3 = await run("INSERT INTO lojas (empresa_id, nome, codigo, tipo) VALUES (1, 'TSC II teste', 'TSC2TESTE', 'FILIAL')");
    const dia = `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2, '0')}-23`;
    const f2 = await run('INSERT INTO fechamentos_diarios (data_referencia, loja_id, outros, total_informado) VALUES (?, ?, 123.45, 123.45)', [dia, loja2]);
    const f3 = await run('INSERT INTO fechamentos_diarios (data_referencia, loja_id, outros, total_informado) VALUES (?, ?, 234.56, 234.56)', [dia, loja3]);
    await request('/api/financeiro/sincronizar-fechamentos', cashier, 'POST', { lojaId: loja2 }, 403);
    const primeiro = await request('/api/financeiro/sincronizar-fechamentos', admin, 'POST', { lojaId: loja2 });
    assert.equal(primeiro.resultado.criados, 1);
    assert.equal((await get('SELECT COUNT(*) AS n FROM financeiro_lancamentos WHERE numero_documento = ?', [`FECHAMENTO-DIARIO-${f3}`])).n, 0);
    const segundo = await request('/api/financeiro/sincronizar-fechamentos', admin, 'POST', { lojaId: loja2 });
    assert.equal(segundo.resultado.criados, 0);
    assert.equal(segundo.resultado.existentes, 1);
    const resumo = (await request(`/api/financeiro/resumo?lojaId=${loja2}`, admin)).resumo;
    assert.equal(resumo.entradasMes, 123.45);
    assert.equal((await get('SELECT COUNT(*) AS n FROM financeiro_lancamentos WHERE numero_documento = ?', [`FECHAMENTO-DIARIO-${f2}`])).n, 1);
    await request('/api/financeiro/sincronizar-fechamentos', admin, 'POST', { lojaId: loja3 });
    assert.equal((await request(`/api/financeiro/resumo?lojaId=${loja3}`, admin)).resumo.entradasMes, 234.56);
  });

  await t.test('histórico por competência atualiza o valor sem alterar registros operacionais', async () => {
    const lerTudo = (sql) => new Promise((resolve, reject) => db.all(sql, (erro, linhas) => erro ? reject(erro) : resolve(linhas)));
    const tabelas = ['financeiro_lancamentos', 'financeiro_baixas', 'financeiro_historico',
      'contas_receber', 'contas_receber_recebimentos', 'caixas_sessoes', 'fechamentos_diarios'];
    const estado = () => Promise.all(tabelas.map(tabela => lerTudo(`SELECT * FROM ${tabela} ORDER BY id`)));
    const antes = await estado();
    const resumoAntes = await request('/api/financeiro/resumo?consolidado=1', admin);
    const fluxoAntes = await request('/api/financeiro/fluxo-caixa?dataInicio=2026-10-01&dataFim=2026-12-31', admin);
    const rota = '/api/financeiro/faturamento-mensal';
    const valor = { lojaId: 1, ano: 2026, mes: 12, centavos: 123456, anterior: null };
    const headers = { 'X-Loja-Id': '1' };

    await request(rota + '?ano=2026&consolidado=1', cashier, 'GET', null, 403);
    await request(rota, admin, 'PUT', valor, 403);
    await request(rota, admin, 'PUT', { ...valor, mes: 13 }, 400, headers);
    await request(rota, admin, 'PUT', valor, 200, headers);
    await request(rota, admin, 'PUT', valor, 200, headers);
    await request(rota, admin, 'PUT', { ...valor, centavos: 200 }, 409, headers);
    await request(rota, admin, 'PUT', { ...valor, centavos: 200, anterior: valor.centavos }, 200, headers);

    const consulta = await request(rota + '?ano=2027&consolidado=1', admin, 'GET', null, 200, headers);
    assert.deepEqual(consulta.registros, [{ lojaId: 1, ano: 2026, mes: 12, centavos: 200 }]);
    assert.deepEqual(await estado(), antes);
    assert.deepEqual(await request('/api/financeiro/resumo?consolidado=1', admin), resumoAntes);
    assert.deepEqual(await request('/api/financeiro/fluxo-caixa?dataInicio=2026-10-01&dataFim=2026-12-31', admin), fluxoAntes);
  });

  await t.test('histórico mensal aguarda o próximo dia útil após o fechamento', async () => {
    let caixaAutenticado, adminAutenticado;
    const ajustarRelogio = async iso => {
      const resposta = once(child, 'message');
      child.send(iso);
      const [confirmacao] = await resposta;
      assert.equal(confirmacao, 'clock');
      caixaAutenticado = (await request('/api/auth/login', null, 'POST', { email: 'caixa@teste.local', senha: password })).token;
      adminAutenticado = (await request('/api/auth/login', null, 'POST', { email: 'administrador@teste.local', senha: password })).token;
    };
    const fechar = (dataReferencia, dinheiro, motivoAlteracao) =>
      request('/api/fechamento-diario', caixaAutenticado, 'PUT', { dataReferencia, dinheiro, motivoAlteracao });
    const historico = ano => request(
      `/api/financeiro/faturamento-mensal?ano=${ano}&consolidado=1`, adminAutenticado,
    );
    const valor = (registros, ano, mes) => registros.find(r => r.lojaId === 1 && r.ano === ano && r.mes === mes)?.centavos;
    const { total } = await get(
      `SELECT COALESCE(SUM(ROUND(total_informado * 100)), 0) AS total
       FROM fechamentos_diarios WHERE loja_id = 1 AND data_referencia BETWEEN '2026-11-01' AND '2026-11-28'`,
    );

    await ajustarRelogio('2026-12-01T02:59:59Z'); // 30/11 em São Paulo.
    await fechar('2026-10-31', 75);
    await fechar('2026-11-29', 24.32);
    assert.equal((await fechar('2026-11-30', 10.03)).fechamento.historicoMensal, 'aguardando');
    assert.equal(valor((await historico(2026)).registros, 2026, 11), undefined);
    await ajustarRelogio('2026-12-01T03:00:00Z');
    assert.equal(valor((await historico(2026)).registros, 2026, 10), undefined);
    assert.equal(valor((await historico(2026)).registros, 2026, 11), total + 3435);
    await fechar('2026-11-29', 25.32, 'Correção do valor');
    assert.equal(valor((await historico(2026)).registros, 2026, 11), total + 3535);

    await ajustarRelogio('2027-01-04T03:00:00Z');
    assert.equal((await fechar('2026-12-31', 99)).fechamento.historicoMensal, 'ja-informado');
    assert.equal(valor((await historico(2027)).registros, 2026, 12), 200);

    await ajustarRelogio('2027-02-28T15:00:00Z');
    await fechar('2027-02-25', 10);
    assert.equal((await fechar('2027-02-26', 15)).fechamento.historicoMensal, 'aguardando');
    await fechar('2027-02-28', 12);
    assert.equal(valor((await historico(2027)).registros, 2027, 2), undefined);
    await ajustarRelogio('2027-03-01T03:00:00Z');
    assert.equal(valor((await historico(2027)).registros, 2027, 2), 3700);
  });

});
