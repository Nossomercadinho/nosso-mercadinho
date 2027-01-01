const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes, randomInt } = require('node:crypto');
const sqlite3 = require('sqlite3');
const bcrypt = require('bcrypt');

test('caixas, operadores e isolamento entre mercados', { timeout: 60000 }, async t => {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mercadinho-caixas-test-'));
  fs.mkdirSync(path.join(temp, 'src', 'database'), { recursive: true });
  const port = await new Promise(resolve => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
  let logs = '', db;
  const child = spawn(process.execPath, ['-r', require.resolve('ts-node/register/transpile-only'), path.join(root, 'src/app.ts')], {
    cwd: temp, windowsHide: true,
    env: { ...process.env, PDV_PERMITIR_FILIAIS:'1', DB_CLIENT: "sqlite", DATABASE_URL: "", PORT: String(port), JWT_SECRET: randomBytes(32).toString('hex'), TS_NODE_PROJECT: path.join(root, 'tsconfig.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  t.after(async () => {
    if (db) await new Promise(resolve => db.close(resolve));
    if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('mercadinho-caixas-test-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  // Wait for completed startup rather than continuing after a short polling
  // window while concurrent ts-node workers are still preparing their APIs.
  const startupDeadline = Date.now() + 30000;
  let ready = false;
  while (Date.now() < startupDeadline) {
    assert.equal(child.exitCode, null, logs);
    try {
      const response = await fetch(base + '/api', { signal: AbortSignal.timeout(1000) });
      await response.text();
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  assert.equal(ready, true, `A API não concluiu a inicialização em 30s.\n${logs}`);
  db = new sqlite3.Database(path.join(temp, 'src/database/nosso-mercadinho.db'));
  const run = (sql, args = []) => new Promise((resolve, reject) => db.run(sql, args, function (e) { e ? reject(e) : resolve(this.lastID); }));
  const get = (sql, args = []) => new Promise((resolve, reject) => db.get(sql, args, (e, row) => e ? reject(e) : resolve(row)));
  assert.ok(await get('SELECT id FROM locais_estoque WHERE id = 1'), 'A inicialização deve preparar o local de estoque da Matriz.');
  const request = async (route, token, method = 'GET', body, expected = 200) => {
    const response = await fetch(base + route, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    assert.ok((Array.isArray(expected) ? expected : [expected]).includes(response.status), `${method} ${route} -> ${response.status}: ${JSON.stringify(data)}\n${logs}`);
    return data;
  };
  const password = randomBytes(16).toString('hex');
  const hash = await bcrypt.hash(password, 4);
  await run('INSERT INTO usuarios (nome,email,senha,perfil) VALUES (?,?,?,?)', ['Administradora', 'admin@caixas.test', hash, 'ADMINISTRADOR']);
  const admin = (await request('/api/auth/login', null, 'POST', { email: 'admin@caixas.test', senha: password })).token;
  await request('/api/caixas/operadores', admin, 'PUT', {lojaId:1, nomes:['Operador Um','Operador Dois']});
  const store2 = await run("INSERT INTO lojas (empresa_id,nome,codigo,tipo) VALUES (1,'Bairro','BAIRRO','FILIAL')");
  const local2 = await run("INSERT INTO locais_estoque (loja_id,nome,tipo,permite_venda) VALUES (?,'Balcão','VENDA',1)", [store2]);
  const role = await run('INSERT INTO papeis_acesso (nome,permissoes,sistema,acesso_todas_lojas) VALUES (?,?,0,0)', ['Atendimento', JSON.stringify(['pdv'])]);
  const roleManager = await run('INSERT INTO papeis_acesso (nome,permissoes,sistema,acesso_todas_lojas) VALUES (?,?,0,0)', ['Supervisão', JSON.stringify(['pdv','caixas','vendas'])]);
  const roleViewer = await run('INSERT INTO papeis_acesso (nome,permissoes,sistema,acesso_todas_lojas) VALUES (?,?,0,0)', ['Gestão de vendas', JSON.stringify(['vendas'])]);
  const makeUser = async (name, papelId, stores) => {
    const id = await run('INSERT INTO usuarios (nome,email,senha,perfil,papel_id) VALUES (?,?,?,?,?)', [name, `${name}@caixas.test`, hash, 'OPERADOR', papelId]);
    for (const store of stores) await run('INSERT INTO usuario_lojas (usuario_id,loja_id) VALUES (?,?)', [id, store]);
    const token = (await request('/api/auth/login', null, 'POST', { email: `${name}@caixas.test`, senha: password })).token;
    return { id, token };
  };
  const cashier = await makeUser('ana', role, [1]);
  const other = await makeUser('bruna', role, [store2]);
  const supervisor = await makeUser('carla', roleManager, [1, store2]);
  const salesManager = await makeUser('daniela', roleViewer, [1]);
  const contaDefinida = await request('/api/caixas/operadores',admin,'PUT',{lojaId:1,nomes:['Operador Um','Operador Dois'],loginCaixa:'ana@caixas.test'});
  assert.equal(contaDefinida.loginCaixa.email,'ana@caixas.test');assert.equal(contaDefinida.loginCaixa.autorizado,false);
  const ctxCaixa = await request('/api/caixas/contexto',cashier.token);
  assert.equal(ctxCaixa.loginCaixa.autorizado,true);
  await request('/api/caixas/abrir',admin,'POST',{lojaId:1,localId:1,saldoInicial:0,operador:'Operador Um'},400);
  await request('/api/caixas/operadores',admin,'PUT',{lojaId:1,nomes:['Operador Um'],loginCaixa:'admin@caixas.test'},400);

  const product = await request('/api/produtos', admin, 'POST', { ean: '7890000000001', nome: 'Café para teste', precoVenda: 10, precoCusto: 5, estoqueInicial: 20, unidadeMedida: 'UN' }, 201);
  const productId = product.id;
  await run('INSERT INTO produtos_lojas (produto_id,loja_id,preco_venda) VALUES (?,?,15)', [productId, store2]);
  await run('INSERT INTO estoque_saldos (produto_id,loja_id,local_id,quantidade,custo_medio) VALUES (?,?,?,7,5)', [productId, store2, local2]);
  const exclusive = await run("INSERT INTO produtos (ean,nome,preco_venda) VALUES ('7890000000099','Exclusivo Bairro',7)");
  await run('INSERT INTO produtos_lojas (produto_id,loja_id,preco_venda) VALUES (?,?,7)', [exclusive, store2]);
  const sale = (quantidade, forma, price = 10) => ({ operador:'Operador Um', itens: [{ produtoId: productId, quantidade }], pagamentos: [{ forma, valor: quantidade * price }] });

  await t.test('exige abertura e valida mercado, local e saldo inicial', async () => {
    await request('/api/vendas', cashier.token, 'POST', sale(1, 'PIX'), 400);
    const ctx = await request('/api/caixas/contexto', cashier.token);
    assert.deepEqual(ctx.lojas.map(l => l.id), [1]); assert.equal(ctx.sessao, null);
    for (const saldoInicial of [undefined, null, '', '   ', false]) {
      await request('/api/caixas/abrir', cashier.token, 'POST', { lojaId: 1, localId: 1, saldoInicial }, 400);
    }
    assert.equal((await request('/api/caixas/contexto', cashier.token)).sessao, null, 'Não pode abrir caixa com saldo ausente ou implícito.');
    await request('/api/caixas/abrir', cashier.token, 'POST', { lojaId: store2, localId: local2, saldoInicial: 50 }, [400,403]);
    await request('/api/caixas/abrir', cashier.token, 'POST', { lojaId: 1, localId: local2, saldoInicial: 50 }, [400,403]);
    for (const value of [-1, '', 'Infinity', true]) await request('/api/caixas/abrir', cashier.token, 'POST', { lojaId: 1, localId: 1, saldoInicial: value }, 400);
  });
  let session, supervisorSession;
  await t.test('abertura identifica operador e impede duas sessões concorrentes', async () => {
    session = (await request('/api/caixas/abrir', cashier.token, 'POST', { lojaId: 1, localId: 1, saldoInicial: 100, operador:'Operador Um', observacao: 'Fundo inicial' }, 201)).sessao;
    assert.equal(session.usuarioId, cashier.id); assert.equal(session.usuarioNome, 'ana'); assert.equal(session.lojaNome, 'Matriz');
    const payload = { lojaId: store2, localId: local2, saldoInicial: 50 };
    const responses = await Promise.all([0,1].map(() => fetch(base + '/api/caixas/abrir', { method: 'POST', headers: { Authorization: `Bearer ${supervisor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })));
    assert.deepEqual(responses.map(r => r.status).sort(), [201,400]);
    supervisorSession = (await request('/api/caixas/contexto', supervisor.token)).sessao;
    assert.equal(supervisorSession.lojaId, store2);
    await request('/api/caixas/abrir', cashier.token, 'POST', { lojaId: 1, localId: 1, saldoInicial: 1 }, 400);
  });
  await t.test('busca progressiva filtra catálogo, preço e saldo por mercado', async () => {
    const list = await request('/api/vendas/pdv/pesquisar?q=7890', cashier.token);
    assert.deepEqual(new Set(list.produtos.map(p => p.id)), new Set([productId,exclusive]));
    assert.equal(list.produtos.find(p=>p.id===exclusive).precoVenda,0);
    assert.equal(list.produtos.find(p=>p.id===productId).precoVenda,10); assert.equal(list.produtos.find(p=>p.id===productId).quantidadeDisponivel,20);
    assert.equal((await request('/api/vendas/pdv/pesquisar?q=Caf', cashier.token)).produtos[0].id, productId);
    for (const termo of ['cafe','CAFÉ','cafe\u0301']) {
      const q=encodeURIComponent(termo);
      assert.ok((await request('/api/vendas/pdv/pesquisar?q='+q,cashier.token)).produtos.some(p=>p.id===productId));
      assert.equal((await request('/api/vendas/pdv/produto/'+q,cashier.token)).produto.id,productId);
    }
    assert.equal((await request('/api/vendas/pdv/pesquisar?q=7890', supervisor.token)).produtos.length, 2);
    assert.equal((await request('/api/vendas/pdv/produto/7890000000001', supervisor.token)).produto.precoVenda, 15);
    assert.equal((await request('/api/vendas/pdv/produto/789000000000', cashier.token)).produto.id,0);
    // Consulta de nomenclatura: não cria produto, não importa preço, não vê notas da filial.
    const codigoNota='7891234567845', codigoFabricante='7897200607695';
    const notaMatriz=await run("INSERT INTO notas_entrada (empresa_id,loja_id,local_estoque_id,chave_nfe,status) VALUES (1,1,1,?,'EFETIVADA')",['5'.repeat(44)]);
    const notaFilial=await run("INSERT INTO notas_entrada (empresa_id,loja_id,local_estoque_id,chave_nfe,status) VALUES (1,?,?,?,'EFETIVADA')",[store2,local2,'6'.repeat(44)]);
    await run('INSERT INTO notas_entrada_itens(nota_entrada_id,ean,descricao,valor_unitario) VALUES (?,?,?,?)',[notaMatriz,codigoNota,'Produto NF Matriz 200 g',39.99]);
    await run('INSERT INTO notas_entrada_itens(nota_entrada_id,ean,descricao) VALUES (?,?,?)',[notaFilial,codigoNota,'Produto NF filial errado']);
    const nf=await request('/api/vendas/pdv/consulta-ean/'+codigoNota,cashier.token);
    assert.deepEqual(nf,{sucesso:true,nome:'Produto NF Matriz 200 g',origem:'Nota fiscal de entrada da Matriz'});
    const fabricante=await request('/api/vendas/pdv/consulta-ean/'+codigoFabricante,cashier.token);
    assert.deepEqual(fabricante,{sucesso:true,nome:'Batata Palito Canção Tradicional 400 g',origem:'Catálogo oficial Canção Alimentos'});
    assert.equal(await get('SELECT id FROM produtos WHERE ean IN (?,?)',[codigoNota,codigoFabricante]),undefined);
    assert.equal((await request('/api/vendas/pdv/consulta-ean/7890000000001',cashier.token)).origem,'catalogo');
    await request(`/api/vendas/pdv/pesquisar?q=7890&lojaId=${store2}&localId=${local2}`, cashier.token, 'GET', undefined, [400,403]);
  });
  let cashSaleId;
  await t.test('venda usa sessão autenticada, permite preço específico e rejeita mercado forjado', async () => {
    await request('/api/vendas', cashier.token, 'POST', { ...sale(1, 'PIX'), lojaId: store2, localId: local2 }, [400,403]);
    await request('/api/vendas', cashier.token, 'POST', { ...sale(1, 'PIX'), itens: [{ produtoId: exclusive, quantidade: 1 }], pagamentos: [{ forma: 'PIX', valor: 7 }] }, 400);
    await request('/api/vendas',cashier.token,'POST',{...sale(1,'PIX'),observacao:'x'.repeat(1001)},400);
    const vendaComNota = await request('/api/vendas', cashier.token, 'POST', { ...sale(2, 'DINHEIRO'), codigoExecutor: 'FORJADO', observacao:'  Cliente procurou produto de teste  ' }, 201);
    cashSaleId = vendaComNota.vendaId;
    assert.ok(vendaComNota.criadoEm);assert.equal(vendaComNota.operador,'Operador Um');
    await request('/api/vendas', cashier.token, 'POST', sale(1, 'PIX'), 201);
    await request('/api/vendas', supervisor.token, 'POST', sale(1, 'DINHEIRO', 15), 201);
    const persisted = await get('SELECT v.*,e.usuario_id AS executorUsuario FROM vendas v JOIN executores e ON e.id = v.executor_id WHERE v.id = ?', [cashSaleId]);
    assert.equal(persisted.caixa_sessao_id, session.id); assert.equal(persisted.usuario_id, cashier.id); assert.equal(persisted.executorUsuario, cashier.id);assert.equal(persisted.observacao,'Cliente procurou produto de teste');
    assert.equal(vendaComNota.modoTeste,session.modoTeste);
    assert.equal((await get('SELECT quantidade FROM estoque_saldos WHERE produto_id = ? AND local_id = 1', [productId])).quantidade, session.modoTeste ? 20 : 17);
    assert.equal((await get('SELECT quantidade FROM estoque_saldos WHERE produto_id = ? AND local_id = ?', [productId, local2])).quantidade, 6);
  });
  await t.test('cancelamento entra no resumo aberto e vendas antigas não contaminam o turno', async () => {
    const canceled = (await request('/api/vendas', supervisor.token, 'POST', sale(1, 'DINHEIRO', 15), 201)).vendaId;
    await request(`/api/vendas-gestao/${canceled}/cancelar`, supervisor.token, 'POST', { motivo: 'Cancelamento de teste' });
    const old = await run("INSERT INTO vendas (loja_id,local_id,status,valor_total) VALUES (1,1,'CONCLUIDA',999)");
    await run("INSERT INTO venda_pagamentos (venda_id,forma_pagamento,valor) VALUES (?,'DINHEIRO',999)", [old]);
    const resumo = (await request(`/api/caixas/${session.id}`, cashier.token)).resumo;
    assert.equal(resumo.quantidadeVendas, 2); assert.equal(resumo.totalVendas, 30); assert.equal(resumo.dinheiro, 20); assert.equal(resumo.valorEsperado, 120);
    assert.equal((await request(`/api/caixas/${supervisorSession.id}`, supervisor.token)).resumo.valorEsperado, 65);
  });
  await t.test('formas de cartão enviadas pelo PDV e pela correção são aceitas e normalizadas', async () => {
    const cardSaleId = (await request('/api/vendas', supervisor.token, 'POST', sale(1, 'CARTAO_DEBITO', 15), 201)).vendaId;
    assert.equal((await get('SELECT forma_pagamento FROM venda_pagamentos WHERE venda_id = ?', [cardSaleId])).forma_pagamento, 'DEBITO');
    const item = await get('SELECT id FROM venda_itens WHERE venda_id = ?', [cardSaleId]);
    await request(`/api/vendas-gestao/${cardSaleId}/corrigir`, supervisor.token, 'PUT', { motivo: 'Forma corrigida para crédito', formaPagamento: 'CARTAO_CREDITO', itens: [{ id: item.id, quantidade: 1 }] });
    assert.equal((await get('SELECT forma_pagamento FROM venda_pagamentos WHERE venda_id = ?', [cardSaleId])).forma_pagamento, 'CREDITO');
    const live = await request(`/api/caixas/${supervisorSession.id}`, supervisor.token);
    assert.equal(live.resumo.valorEsperado, 65);
    assert.ok(live.resumo.porForma.some(p => p.formaPagamento === 'CREDITO' && p.total === 15));
    await request(`/api/vendas-gestao/${cardSaleId}/cancelar`, supervisor.token, 'POST', { motivo: 'Cancelamento de venda em cartão' });
  });
  await t.test('histórico aplica mercados e distingue operador de supervisão', async () => {
    assert.deepEqual((await request('/api/caixas', cashier.token)).sessoes.map(s => s.id), [session.id]);
    assert.equal((await request('/api/caixas', supervisor.token)).sessoes.length, 2);
    await request(`/api/caixas/${session.id}`, other.token, 'GET', undefined, 404);
    await request(`/api/caixas?lojaId=${store2}`, cashier.token, 'GET', undefined, [400,403]);
    await request(`/api/caixas/${session.id}/fechar`, admin, 'POST', { valorContado: 120 }, 400);
    const store1Sales = await request('/api/vendas-gestao?lojaId=1', supervisor.token);
    assert.ok(store1Sales.vendas.every(v => v.lojaId === 1));
    const linha = store1Sales.vendas.find(v=>v.id===cashSaleId);assert.equal(linha.operador,'Operador Um');assert.equal(linha.observacao,'Cliente procurou produto de teste');assert.ok(linha.criadoEm);
    assert.equal(linha.modoTeste,session.modoTeste);
    assert.equal(store1Sales.resumo.total,session.modoTeste ? 999 : 1029);
    assert.equal(store1Sales.resumoTeste.total,session.modoTeste ? 30 : 0);
    assert.equal(store1Sales.resumo.porForma.find(p=>p.formaPagamento==='DINHEIRO').total,session.modoTeste ? 999 : 1019);
    const vendaDetalhe = await request(`/api/vendas/${cashSaleId}`, salesManager.token);assert.equal(vendaDetalhe.venda.operador,'Operador Um');
    const gestaoDetalhe=await request(`/api/vendas-gestao/${cashSaleId}`,salesManager.token);assert.equal(gestaoDetalhe.venda.observacao,'Cliente procurou produto de teste');
    const registro = (await request(`/api/caixas/${session.id}`,admin)).vendasHistorico.find(v=>v.id===cashSaleId);
    assert.ok(registro.data);assert.equal(registro.operador,'Operador Um');assert.equal(registro.observacao,'Cliente procurou produto de teste');
    const diaHistorico = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
    const urlHistorico = '/api/caixas/historico-vendas?data='+diaHistorico;
    const historico = await request(urlHistorico,cashier.token);
    assert.equal(historico.quantidade,2);
    assert.equal(historico.realTotal,session.modoTeste ? 0 : 30);
    assert.equal(historico.testeTotal,session.modoTeste ? 30 : 0);
    const vendaHistorico = historico.vendas.find(v=>v.id===cashSaleId);
    assert.equal(vendaHistorico.operador,'Operador Um');
    assert.equal(vendaHistorico.observacao,'Cliente procurou produto de teste');
    assert.equal(vendaHistorico.modoTeste,session.modoTeste);
    assert.equal(vendaHistorico.itens[0].quantidade,2);
    assert.equal(vendaHistorico.pagamentos[0].formaPagamento,'DINHEIRO');
    assert.equal(vendaHistorico.pagamentos[0].valor,20);
    assert.equal((await request(urlHistorico+'&pagina=2',cashier.token)).vendas.length,0);
    const canceladaMatriz = (await request('/api/vendas',cashier.token,'POST',sale(1,'PIX'),201)).vendaId;
    await request('/api/vendas-gestao/'+canceladaMatriz+'/cancelar',supervisor.token,'POST',{motivo:'Cancelamento no teste do histórico'});
    const todos = await request(urlHistorico,admin);
    assert.equal(todos.quantidade,3);
    assert.equal(todos.vendas.find(v=>v.id===canceladaMatriz).status,'CANCELADA');
    assert.equal(todos.realTotal,historico.realTotal);
    assert.equal(todos.testeTotal,historico.testeTotal);
    assert.ok(todos.vendas.every(v=>v.caixaId===session.id));
    assert.equal((await request(urlHistorico,other.token)).vendas.length,0);
    await request('/api/caixas/historico-vendas?data=2026-02-30',cashier.token,'GET',undefined,400);
    await request(urlHistorico,salesManager.token,'GET',undefined,403);
    await request('/api/vendas/pdv/pesquisar?q=7890', salesManager.token, 'GET', undefined, 403);
    await request('/api/vendas', salesManager.token, 'POST', sale(1, 'PIX'), 403);
  });
  await t.test('configuração privada, troca de operador, cadastro e movimentações', async () => {
    await request('/api/caixas/operadores', cashier.token, 'PUT', {lojaId:1,nomes:['Não autorizado']},400);
    await request(`/api/caixas/${session.id}/operador`, cashier.token, 'POST', {operador:'Inválido'},400);
    await request(`/api/caixas/${session.id}/operador`, cashier.token, 'POST', {operador:'Operador Dois'});
    await request('/api/vendas', cashier.token,'POST',sale(1,'PIX'),400);
    await request(`/api/caixas/${session.id}/operador`, cashier.token, 'POST', {operador:'Operador Um'});
    const consulta = await request('/api/vendas/pdv/consulta-ean/123',cashier.token);
    assert.equal(consulta.nome,null);
    const known = await request('/api/vendas/pdv/consulta-ean/7890000000099',cashier.token);
    assert.equal(known.origem,'catalogo');
    const cadastro=await request('/api/vendas/pdv/cadastro-rapido',cashier.token,'POST',{ean:'7890000000099',precoVenda:8,operador:'Operador Um'});
    assert.equal(cadastro.produto.precoVenda,8);
    assert.equal((await get('SELECT preco_venda FROM produtos_lojas WHERE produto_id=? AND loja_id=?',[exclusive,store2])).preco_venda,7);
    await request('/api/vendas/pdv/cadastro-rapido',cashier.token,'POST',{ean:'7890000000099',precoVenda:9,operador:'Operador Um'},400);
    const semCodigo = {semCodigo:true,nome:'Pão francês sem código',precoVenda:2.5,precoCusto:1,operador:'Operador Um'};
    await request('/api/vendas/pdv/cadastro-rapido',cashier.token,'POST',{...semCodigo,nome:''},400);
    await request('/api/vendas/pdv/cadastro-rapido',cashier.token,'POST',{...semCodigo,precoVenda:0},400);
    await request('/api/vendas/pdv/cadastro-rapido',cashier.token,'POST',{...semCodigo,ean:'123'},400);
    const manual=(await request('/api/vendas/pdv/cadastro-rapido',cashier.token,'POST',semCodigo)).produto;
    assert.match(manual.ean,/^990\d{16}$/); assert.equal(manual.precoVenda,2.5);
    assert.equal((await request('/api/vendas/pdv/produto/'+manual.ean,cashier.token)).produto.id,manual.id);
    assert.ok((await request('/api/vendas/pdv/pesquisar?q='+encodeURIComponent('Pão francês sem código'),cashier.token)).produtos.some(p=>p.id===manual.id));
    assert.equal((await get('SELECT preco_custo FROM produtos_lojas WHERE produto_id=? AND loja_id=1',[manual.id])).preco_custo,1);
    assert.equal((await get('SELECT COUNT(*) AS total FROM produtos_lojas WHERE produto_id=?',[manual.id])).total,1);
    await request('/api/vendas/pdv/cadastro-rapido',cashier.token,'POST',{...semCodigo,precoVenda:3},400);
    const vendaManual=(await request('/api/vendas',cashier.token,'POST',{operador:'Operador Um',itens:[{produtoId:manual.id,quantidade:1}],pagamentos:[{forma:'PIX',valor:2.5}]},201)).vendaId;
    assert.equal((await get('SELECT ean FROM venda_itens WHERE venda_id=?',[vendaManual])).ean,manual.ean);
    await request('/api/vendas-gestao/'+vendaManual+'/cancelar',supervisor.token,'POST',{motivo:'Teste de produto sem código'});
    for (const tipo of ['SUPRIMENTO','TROCA','SANGRIA']) await request(`/api/caixas/${session.id}/movimentar`,cashier.token,'POST',{tipo,valor:5,motivo:'Teste',operador:'Operador Um'});
    const r=(await request(`/api/caixas/${session.id}`,cashier.token)).resumo;
    assert.equal(r.valorEsperado,120);assert.equal(r.movimentos.length,3);
  });
  await t.test('fechamento guarda contagem, diferença, pagamentos e identidade; bloqueia reuso', async () => {
    for (const valorContado of [-1, '', true]) await request(`/api/caixas/${session.id}/fechar`, cashier.token, 'POST', { valorContado }, 400);
    const closed = await request(`/api/caixas/${session.id}/fechar`, cashier.token, 'POST', { valorContado: 117, operador:'Operador Um', conferidos:{PIX:10}, observacao: 'Conferência final' });
    assert.equal(closed.sessao.status, 'FECHADO'); if (session.modoTeste) { assert.equal(closed.fechamentoDiario,null); await request('/api/fechamento-diario?data='+session.diaOperacional,admin); assert.equal(await get('SELECT id FROM fechamentos_diarios WHERE loja_id=1 AND data_referencia=?',[session.diaOperacional]),undefined); } else assert.equal(closed.fechamentoDiario.totalInformado,30); assert.equal(closed.sessao.valorEsperado, 120); assert.equal(closed.sessao.diferenca, -3);
    assert.equal(closed.sessao.fechadoPorId, cashier.id); assert.ok(closed.sessao.fechadoEm);
    assert.deepEqual(closed.resumo.porForma, [{ formaPagamento: 'DINHEIRO', total: 20 }, { formaPagamento: 'PIX', total: 10 }]);
    await request(`/api/caixas/${session.id}/fechar`, cashier.token, 'POST', { valorContado: 120 }, 400);
    await request('/api/vendas', cashier.token, 'POST', sale(1, 'PIX'), 400);
    await request(`/api/vendas-gestao/${cashSaleId}/cancelar`, supervisor.token, 'POST', { motivo: 'Tentativa após fechamento' }, 400);
    assert.equal((await get('SELECT status FROM vendas WHERE id = ?', [cashSaleId])).status, 'CONCLUIDA');
    assert.equal((await request('/api/caixas/contexto', cashier.token)).sessao, null);
    await run("UPDATE usuarios SET nome = 'Nome atualizado' WHERE id = ?", [cashier.id]);
    const history = await request(`/api/caixas/${session.id}`, admin);
    assert.equal(history.sessao.usuarioNome, 'ana'); assert.equal(history.resumo.valorEsperado, 120);
    const snapshot = JSON.parse((await get('SELECT resumo_json FROM caixas_sessoes WHERE id = ?', [session.id])).resumo_json);
    assert.deepEqual(snapshot, history.resumo);
  });
  await t.test('cartões separados, pagamento misto e crediário sem lançamento no financeiro', async () => {
    const financeiroRole = await run('INSERT INTO papeis_acesso (nome,permissoes,sistema,acesso_todas_lojas) VALUES (?,?,0,0)', ['Financeiro Teste',JSON.stringify(['financeiro','contas'])]);
    const financeiro = await makeUser('financeiro',financeiroRole,[1]);
    await request('/api/caixas/contexto',financeiro.token,'GET',undefined,403);
    await request('/api/caixas/abrir',financeiro.token,'POST',{lojaId:1,localId:1,saldoInicial:20,operador:'Operador Um'},403);
    const financeiroAntes = (await request('/api/financeiro/resumo?lojaId=1',admin)).resumo.entradasMes;
    const nova = (await request('/api/caixas/abrir',cashier.token,'POST',{lojaId:1,localId:1,saldoInicial:5,operador:'Operador Um'},201)).sessao;
    // Exercise the mandatory time window using an earlier opening in the disposable database.
    const dataHoje = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
    const horarioAgora = new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
    if (horarioAgora >= '09:00') {
      await run("UPDATE caixas_sessoes SET aberto_em=? WHERE id=?", [dataHoje+'T03:01:00.000Z',nova.id]);
      const {pendente} = await request(`/api/caixas/${nova.id}/conferencia`,cashier.token);
      assert.ok(pendente);
      await request('/api/vendas',cashier.token,'POST',sale(1,'PIX'),400);
      await request(`/api/caixas/${nova.id}/conferencia`,cashier.token,'POST',{...pendente,operador:'Inválido'},400);
      await request(`/api/caixas/${nova.id}/conferencia`,cashier.token,'POST',{...pendente,operador:'Operador Um'});
      assert.equal((await request(`/api/caixas/${nova.id}/conferencia`,cashier.token)).pendente,null);
      const conferencias=(await request(`/api/caixas/${nova.id}`,admin)).conferencias;
      assert.equal(conferencias.length,1);assert.equal(conferencias[0].operador,'Operador Um');assert.equal(conferencias[0].contado,undefined);
      assert.equal((await get('SELECT saldo_inicial FROM caixas_sessoes WHERE id=?',[nova.id])).saldo_inicial,5);
    }
    await request('/api/vendas',cashier.token,'POST',sale(1,'CARTAO_CREDITO'),400);
    const vendasAntesBloqueio = (await get('SELECT COUNT(*) AS total FROM vendas WHERE caixa_sessao_id=?',[nova.id])).total;
    const rejeitada = await request('/api/vendas',cashier.token,'POST',sale(1,'CREDITO_LARANJA'),400);
    assert.match(rejeitada.erro,/laranja desabilitado/i);
    const rejeitadaMista = await request('/api/vendas',cashier.token,'POST',{...sale(1,'PIX'),pagamentos:[{forma:'PIX',valor:4},{forma:'CREDITO_LARANJA',valor:6}]},400);
    assert.match(rejeitadaMista.erro,/laranja desabilitado/i);
    assert.equal((await get('SELECT COUNT(*) AS total FROM vendas WHERE caixa_sessao_id=?',[nova.id])).total,vendasAntesBloqueio);
    await request('/api/vendas',cashier.token,'POST',{...sale(1,'PIX'),pagamentos:[{forma:'PIX',valor:1},{forma:'DEBITO_LARANJA',valor:3},{forma:'DEBITO_AMARELA',valor:1},{forma:'CREDITO_AMARELA',valor:3},{forma:'VALE_ALIMENTACAO',valor:2}]},201);
    const cliente=await run("INSERT INTO clientes(nome,cpf,telefone,limite_credito) VALUES ('Cliente fictício','12345678901','41999999999',100)");
    await run('INSERT INTO clientes_lojas(cliente_id,loja_id) VALUES (?,1)',[cliente]);
    const prazo=await request('/api/vendas',cashier.token,'POST',{...sale(1,'A_PRAZO'),cliente:{id:cliente}},201);
    assert.equal(prazo.dividaRegistrada,true);
    const contaPrazo=await get('SELECT id,saldo FROM contas_receber WHERE venda_id=?',[prazo.vendaId]);
    assert.equal(contaPrazo.saldo,10);
    const clientePrazoAtualizado=(await request('/api/clientes-prazo?q=12345678901',cashier.token)).clientes.find(c=>c.id===cliente);
    assert.equal(clientePrazoAtualizado.saldoDevedorGlobal,10);
    assert.equal(clientePrazoAtualizado.limiteDisponivel,90);
    const historic=(await request('/api/caixas/historico-vendas?data='+nova.diaOperacional,cashier.token)).vendas.find(v=>v.id===prazo.vendaId);
    assert.equal(historic.dividaRegistrada,true);
    assert.equal(historic.modoTeste,nova.modoTeste);
    // Simula um registro anterior à mudança: nenhuma conta deve ser criada retroativamente.
    const anterior=await run("INSERT INTO vendas(loja_id,local_id,usuario_id,caixa_sessao_id,status,valor_total,cliente_id) VALUES (1,1,?,?,'CANCELADA',15,?)",[cashier.id,nova.id,cliente]);
    await run("INSERT INTO venda_pagamentos(venda_id,forma_pagamento,valor) VALUES (?,'A_PRAZO',15)",[anterior]);
    assert.equal(await get('SELECT id FROM contas_receber WHERE venda_id=?',[anterior]),undefined);
    for (const tipo of ['SUPRIMENTO','SANGRIA']) await request(`/api/caixas/${nova.id}/movimentar`,cashier.token,'POST',{tipo,valor:3,motivo:'Teste',operador:'Operador Um'});
    const fechamentoBase={valorContado:2,operador:'Operador Um',retiradaFinal:3,contadoAposRetirada:true};
    for (const conferidosMaquinas of [null,{}, {laranja:4}, {laranja:-1,amarela:6}, {laranja:4,amarela:''}]) {
      await request(`/api/caixas/${nova.id}/fechar`,cashier.token,'POST',{...fechamentoBase,conferidosMaquinas},400);
    }
    await request(`/api/caixas/${nova.id}/fechar`,cashier.token,'POST',{...fechamentoBase,conferidosMaquinas:{laranja:5,amarela:5}},400);
    for(const retiradaFinal of [undefined,null,'',-1,1000000000,true]){
      await request(`/api/caixas/${nova.id}/fechar`,cashier.token,'POST',{...fechamentoBase,retiradaFinal,conferidosMaquinas:{laranja:4,amarela:6}},400);
    }
    await request(`/api/caixas/${nova.id}/fechar`,cashier.token,'POST',{...fechamentoBase,valorContado:5,conferidosMaquinas:{laranja:4,amarela:6}},400);
    await request(`/api/caixas/${nova.id}/fechar`,cashier.token,'POST',{...fechamentoBase,contadoAposRetirada:undefined,conferidosMaquinas:{laranja:4,amarela:6}},400);
    assert.equal((await request(`/api/caixas/${nova.id}`,cashier.token)).sessao.status,'ABERTO');
    const novoFechamento=await request(`/api/caixas/${nova.id}/fechar`,cashier.token,'POST',{...fechamentoBase,conferidosMaquinas:{laranja:4,amarela:6}});
    assert.deepEqual(novoFechamento.resumo.conferidosMaquinas,{laranja:4,amarela:6});
    assert.deepEqual((await request(`/api/caixas/${nova.id}`,admin)).resumo.conferidosMaquinas,{laranja:4,amarela:6});
    assert.equal(novoFechamento.resumo.movimentos.filter(m=>m.tipo==='SANGRIA').reduce((s,m)=>s+m.valor,0),3);
    assert.equal(novoFechamento.resumo.valorEsperadoAntesRetirada,5);
    assert.equal(novoFechamento.resumo.valorEsperado,2);
    assert.equal(novoFechamento.sessao.diferenca,0);
    assert.equal(novoFechamento.resumo.retiradaFinal,3);
    assert.equal(novoFechamento.resumo.saldoAposRetirada,2);
    assert.equal((await request(`/api/caixas/${nova.id}`,admin)).resumo.retiradaFinal,3);
    assert.equal(novoFechamento.resumo.totalEntradas,10);
    assert.equal(novoFechamento.resumo.totalAPrazo,10);
    assert.equal(novoFechamento.resumo.maquininhaLaranja,4);
    assert.equal(novoFechamento.resumo.maquininhaAmarela,6);
    const fd=novoFechamento.fechamentoDiario;
    if (nova.modoTeste) {
      assert.equal(fd,null);
      assert.equal(novoFechamento.resumo.totalVendas,20);
      assert.equal(await get('SELECT id FROM fechamentos_diarios WHERE loja_id=1 AND data_referencia=?',[nova.diaOperacional]),undefined);
      assert.equal((await request('/api/financeiro/resumo?lojaId=1',admin)).resumo.entradasMes,financeiroAntes);
    } else {
    assert.equal(fd.totalInformado,40); assert.equal(fd.aPrazo,0); assert.equal(fd.debito,4); assert.equal(fd.credito,3); assert.equal(fd.outros,2);
    const doc='FECHAMENTO-DIARIO-'+fd.id;
    assert.equal((await get('SELECT COUNT(*) AS total FROM financeiro_lancamentos WHERE numero_documento=?',[doc])).total,0);
    assert.equal((await get('SELECT COUNT(*) AS total FROM financeiro_baixas fb JOIN financeiro_lancamentos fl ON fl.id=fb.lancamento_id WHERE fl.numero_documento=?',[doc])).total,0);
    await request('/api/financeiro/sincronizar-fechamentos',admin,'POST',{lojaId:1});
    assert.equal((await get('SELECT COUNT(*) AS total FROM financeiro_lancamentos WHERE numero_documento=?',[doc])).total,0);
    assert.equal((await request('/api/financeiro/resumo?lojaId=1',admin)).resumo.entradasMes, financeiroAntes);
    await request('/api/fechamento-diario',admin,'PUT',{lojaId:1,dataReferencia:fd.dataReferencia,dinheiro:99,motivoAlteracao:'Tentativa de sobrescrever PDV'},400);
    }
  });
  await t.test('venda e fechamento concorrentes não deixam venda registrada depois do saldo final', async () => {
    const [sold, closed] = await Promise.all([
      fetch(base + '/api/vendas', { method: 'POST', headers: { Authorization: `Bearer ${supervisor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(sale(1, 'DINHEIRO', 15)) }),
      fetch(base + `/api/caixas/${supervisorSession.id}/fechar`, { method: 'POST', headers: { Authorization: `Bearer ${supervisor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ valorContado: 65 }) }),
    ]);
    assert.ok([201,400].includes(sold.status)); assert.equal(closed.status, 200);
    const final = await request(`/api/caixas/${supervisorSession.id}`, admin);
    const cash = await get("SELECT COALESCE(SUM(vp.valor),0) AS total FROM venda_pagamentos vp JOIN vendas v ON v.id = vp.venda_id WHERE v.caixa_sessao_id = ? AND v.status = 'CONCLUIDA' AND vp.forma_pagamento = 'DINHEIRO'", [supervisorSession.id]);
    assert.equal(final.resumo.valorEsperado, 50 + cash.total);
  });
  await t.test('mercado desativado permite conferir e fechar o caixa e preserva histórico autorizado', async () => {
    const store = await run("INSERT INTO lojas (empresa_id,nome,tipo) VALUES (1,'Mercado histórico','FILIAL')");
    const local = await run("INSERT INTO locais_estoque (loja_id,nome,tipo,permite_venda) VALUES (?,'Área de Venda','VENDA',1)", [store]);
    const owner = await makeUser('eva', role, [store]);
    const opened = (await request('/api/caixas/abrir', owner.token, 'POST', { lojaId: store, localId: local, saldoInicial: 25 }, 201)).sessao;
    await request(`/api/lojas/${store}`, admin, 'DELETE');
    assert.equal((await request(`/api/caixas/${opened.id}`, owner.token)).resumo.valorEsperado, 25);
    await request('/api/vendas', owner.token, 'POST', sale(1, 'PIX'), 400);
    const closed = await request(`/api/caixas/${opened.id}/fechar`, owner.token, 'POST', { valorContado: 25 });
    assert.equal(closed.sessao.status, 'FECHADO');
    assert.equal((await request(`/api/caixas/${opened.id}`, admin)).sessao.lojaNome, 'Mercado histórico');
    assert.equal((await request(`/api/caixas?lojaId=${store}`, admin)).sessoes.length, 1);
    assert.deepEqual((await request(`/api/caixas?lojaId=${store}`, owner.token)).sessoes.map(s => s.id), [opened.id]);
    assert.equal((await request('/api/caixas/contexto', owner.token)).lojas.length, 0);
    await request('/api/caixas/abrir', owner.token, 'POST', { lojaId: store, localId: local, saldoInicial: 0 }, [400,403]);
    await run('DELETE FROM usuario_lojas WHERE usuario_id = ?', [owner.id]);
    assert.deepEqual((await request('/api/caixas', owner.token)).sessoes, []);
    await request(`/api/caixas/${opened.id}`, owner.token, 'GET', undefined, 404);
  });
  await t.test('caixa legado sem vendas e com fechamento manual não duplica histórico nem impede novo login', async()=>{
    const legado=await makeUser('legado',role,[1]);
    const id=await run("INSERT INTO caixas_sessoes(loja_id,local_id,usuario_id,loja_nome,local_nome,usuario_nome,saldo_inicial,aberto_em) VALUES (1,1,?,'Matriz','Área de Venda','Legado',0,'2026-01-05T12:00:00.000Z')",[legado.id]);
    await request('/api/fechamento-diario',admin,'PUT',{lojaId:1,dataReferencia:'2026-01-05',dinheiro:60});
    const ctx=await request('/api/caixas/contexto',legado.token);
    assert.equal(ctx.sessao.legado,true);
    const novo=(await request('/api/caixas/abrir',cashier.token,'POST',{lojaId:1,localId:1,saldoInicial:0,operador:'Operador Um'},201)).sessao;
    await request(`/api/caixas/${id}/operador`,legado.token,'POST',{operador:'Operador Um'});
    await request('/api/vendas',legado.token,'POST',sale(1,'PIX'),400);
    const closed=await request(`/api/caixas/${id}/fechar`,legado.token,'POST',{valorContado:0,operador:'Operador Um'});
    assert.equal(closed.fechamentoDiario,null);
    assert.equal((await get("SELECT total_informado FROM fechamentos_diarios WHERE loja_id=1 AND data_referencia='2026-01-05'")).total_informado,60);
    if (novo.modoTeste) {
      // O lançamento manual deve continuar possível durante o caixa de teste.
      await request('/api/fechamento-diario',admin,'PUT',{lojaId:1,dataReferencia:novo.diaOperacional,dinheiro:77});
      const manualAntes=await get('SELECT * FROM fechamentos_diarios WHERE loja_id=1 AND data_referencia=?',[novo.diaOperacional]);
      const teste=await request('/api/vendas',cashier.token,'POST',sale(1,'PIX'),201);
      const estoqueAntes=await get('SELECT quantidade FROM estoque_saldos WHERE produto_id=? AND local_id=1',[productId]);
      const item=await get('SELECT id FROM venda_itens WHERE venda_id=?',[teste.vendaId]);
      await request('/api/vendas-gestao/'+teste.vendaId+'/corrigir',supervisor.token,'PUT',{motivo:'Ajuste teste',formaPagamento:'PIX',itens:[{id:item.id,quantidade:2}]});
      await request('/api/vendas-gestao/'+teste.vendaId+'/cancelar',supervisor.token,'POST',{motivo:'Cancelar teste'});
      assert.deepEqual(await get('SELECT quantidade FROM estoque_saldos WHERE produto_id=? AND local_id=1',[productId]),estoqueAntes);
      assert.equal((await request(`/api/caixas/${novo.id}/fechar`,cashier.token,'POST',{valorContado:0,operador:'Operador Um'})).fechamentoDiario,null);
      assert.deepEqual(await get('SELECT * FROM fechamentos_diarios WHERE loja_id=1 AND data_referencia=?',[novo.diaOperacional]),manualAntes);
      const reaberto=(await request('/api/caixas/abrir',cashier.token,'POST',{lojaId:1,localId:1,saldoInicial:0,operador:'Operador Um'},201)).sessao;
      await request(`/api/caixas/${reaberto.id}/fechar`,cashier.token,'POST',{valorContado:0,operador:'Operador Um'});
    } else await request(`/api/caixas/${novo.id}/fechar`,cashier.token,'POST',{valorContado:0,operador:'Operador Um'});
  });

  await t.test('virada automática: caixa de 31/12 fechado depois da virada nunca gera fechamento; caixa de 01/01 gera', async()=>{
    if (['2026-12-31','2027-01-01'].includes(session.diaOperacional)) return; // datas já usadas pelos testes reais acima
    const executor=(await get('SELECT id FROM executores WHERE usuario_id=?',[cashier.id])).id;
    let contaTeste, clienteTeste;
    for (const [data,abertoEm,teste] of [['2026-12-31','2027-01-01T02:59:59.000Z',true],['2027-01-01','2027-01-01T03:00:00.000Z',false]]) {
      const id=await run("INSERT INTO caixas_sessoes(loja_id,local_id,usuario_id,loja_nome,local_nome,usuario_nome,saldo_inicial,aberto_em) VALUES(1,1,?,'Matriz','Área de Venda','Caixa Teste',0,?)",[cashier.id,abertoEm]);
      for (const acao of ['ABERTURA_PDV_MATRIZ','OPERADOR_CAIXA']) await run("INSERT INTO auditoria_operacoes(executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES(?,?,'PDV',?,'caixas_sessoes',?,'Operador Um')",[executor,cashier.id,acao,id]);
      const venda=await run("INSERT INTO vendas(loja_id,local_id,usuario_id,executor_id,status,valor_total,caixa_sessao_id,criado_em) VALUES(1,1,?,?,'CONCLUIDA',17,?,?)",[cashier.id,executor,id,abertoEm]);
      await run("INSERT INTO venda_pagamentos(venda_id,forma_pagamento,valor) VALUES(?,'PIX',17)",[venda]);
      if(teste){
        clienteTeste=await run("INSERT INTO clientes(nome,limite_credito) VALUES ('Cliente virada',100)");
        const vendaPrazo=await run("INSERT INTO vendas(loja_id,local_id,usuario_id,executor_id,status,valor_total,caixa_sessao_id,criado_em,cliente_id) VALUES(1,1,?,?,'CONCLUIDA',10,?,?,?)",[cashier.id,executor,id,abertoEm,clienteTeste]);
        await run("INSERT INTO venda_pagamentos(venda_id,forma_pagamento,valor) VALUES(?,'A_PRAZO',10)",[vendaPrazo]);
        contaTeste=await run("INSERT INTO contas_receber(venda_id,cliente_id,valor_original,valor_pago,saldo,status) VALUES(?,?,10,3,7,'PARCIAL')",[vendaPrazo,clienteTeste]);
        await run("INSERT INTO contas_receber_recebimentos(conta_receber_id,cliente_id,venda_id,valor,forma_pagamento,recebido_em) VALUES (?,?,?,3,'PIX','2027-01-01 15:00:00')",[contaTeste,clienteTeste,vendaPrazo]);
      }
      const linha=(await request('/api/vendas-gestao?lojaId=1',admin)).vendas.find(v=>v.id===venda);
      assert.equal(linha.modoTeste,teste);
      const fechamento=await request('/api/caixas/'+id+'/fechar',cashier.token,'POST',{valorContado:0,operador:'Operador Um',retiradaFinal:0,contadoAposRetirada:true,conferidosMaquinas:{laranja:17,amarela:0}});
      assert.deepEqual(fechamento.resumo.conferidosMaquinas,{laranja:17,amarela:0});
      assert.equal(fechamento.sessao.modoTeste,teste);
      assert.equal(fechamento.resumo.totalVendas,teste?27:17);
      assert.equal(fechamento.resumo.ticketMedio,teste?13.5:17);
      if(teste) assert.equal(fechamento.fechamentoDiario,null);
      else {assert.equal(fechamento.fechamentoDiario.totalInformado,20);assert.equal(fechamento.fechamentoDiario.aPrazo,0);}
    }
  });

  await t.test('PDV salva preço definitivo da Matriz imediatamente, conserva outras unidades e audita sem venda', async()=>{
    const saleM=(...args)=>({...sale(...args),operador:'01 - MARCOS'});
    await request('/api/caixas/operadores',admin,'PUT',{lojaId:1,nomes:['Operador Um','Operador Dois','01 - MARCOS']});
    const aberta=(await request('/api/caixas/abrir',cashier.token,'POST',{lojaId:1,localId:1,saldoInicial:0,operador:'Operador Um'},201)).sessao;
    const cadastro={nome:'Cliente novo de teste',cpf:'98765432100',telefone:'43988887777',operador:'01 - MARCOS'};
    const rotaCliente='/api/vendas/pdv/clientes-prazo';
    await request(rotaCliente,cashier.token,'POST',{nome:'Cliente sem autorização',operador:'Operador Um',limiteCredito:100},400);
    await request(rotaCliente,cashier.token,'POST',{nome:'Cliente falsificado',operador:'01 - MARCOS',limiteCredito:100},400);
    await request('/api/caixas/'+aberta.id+'/operador',cashier.token,'POST',{operador:'01 - MARCOS'});
    for (const limiteCredito of [-1,1.234,1000000000,true,'inválido']) await request(rotaCliente,cashier.token,'POST',{nome:'Cliente limite inválido',operador:'01 - MARCOS',limiteCredito},400);
    const liberado=(await request(rotaCliente,cashier.token,'POST',{nome:'Cliente com limite inicial',operador:'01 - MARCOS',limiteCredito:25.50},201)).cliente;
    assert.equal(liberado.limiteCredito,25.50);assert.equal(liberado.limiteDisponivel,25.50);
    assert.equal((await get('SELECT limite_credito FROM clientes WHERE id=?',[liberado.id])).limite_credito,25.50);
    assert.equal(await get('SELECT id FROM contas_receber WHERE cliente_id=?',[liberado.id]),undefined);
    const limiteHist=(await request('/api/caixas/'+aberta.id,admin)).limitesIniciaisHistorico.find(c=>c.clienteId===liberado.id);
    assert.equal(limiteHist.limiteCredito,25.50);assert.equal(limiteHist.operador,'01 - MARCOS');assert.ok(limiteHist.data);
    const semCpf=(await request(rotaCliente,cashier.token,'POST',{nome:'Cliente sem contato',operador:'01 - MARCOS'},201)).cliente;
    const outroSemCpf=(await request(rotaCliente,cashier.token,'POST',{nome:'Cliente sem contato',operador:'01 - MARCOS'},201)).cliente;
    assert.notEqual(semCpf.id,outroSemCpf.id);assert.equal(semCpf.cpf,null);assert.equal(semCpf.telefone,null);
    const adminSem=(await request('/api/clientes-prazo?lojaId=1',admin,'POST',{nome:'Cliente administrativo sem contato',lojaId:1},201)).cliente;
    assert.equal(adminSem.cpf,null);assert.equal(adminSem.telefone,null);
    const clienteAcento=(await request(rotaCliente,cashier.token,'POST',{nome:'Fábio José da Conceição',operador:'01 - MARCOS'},201)).cliente;
    for (const termo of ['fabio','FÁBIO','jose','conceicao','fa\u0301bio']) {
      const achado=(await request('/api/clientes-prazo?q='+encodeURIComponent(termo),cashier.token)).clientes.find(c=>c.id===clienteAcento.id);
      assert.equal(achado.nome,'Fábio José da Conceição');
    }
    const rotaLimite = rotaCliente+'/'+adminSem.id+'/limite';
    const limiteBody = {limiteCredito:'75,50',limiteAnterior:0,operador:'01 - MARCOS'};
    for(const limiteCredito of [null,undefined,-1,1.234,1000000000,true,'abc','']) await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,limiteCredito},400);
    await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,lojaId:store2},[400,403]);
    const senhaAutorizacao='0'+String(randomInt(1000)).padStart(3,'0');
    const senhaIncorreta='1'+senhaAutorizacao.slice(1);
    await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,senha:senhaAutorizacao},400); // ainda não configurada
    await request('/api/caixas/senha-cancelamento',admin,'PUT',{lojaId:1,senha:senhaAutorizacao});
    await request(rotaLimite,cashier.token,'PATCH',limiteBody,400); // sem senha
    assert.equal((await get('SELECT limite_credito FROM clientes WHERE id=?',[adminSem.id])).limite_credito,0);
    for(let i=0;i<4;i++) await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,senha:senhaIncorreta},400);
    assert.equal((await get('SELECT tentativas FROM pdv_cancelamento_autorizacao WHERE loja_id=1')).tentativas,5);
    await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,senha:senhaAutorizacao},400); // bloqueio real
    await request('/api/caixas/senha-cancelamento',admin,'PUT',{lojaId:1,senha:senhaAutorizacao});
    const liberacao=(await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,senha:senhaAutorizacao})).cliente;
    assert.equal(liberacao.limiteCredito,75.50);assert.equal(liberacao.limiteDisponivel,75.50);assert.equal(liberacao.saldoDevedorGlobal,0);
    assert.equal((await get('SELECT limite_credito FROM clientes WHERE id=?',[adminSem.id])).limite_credito,75.5);
    assert.equal(await get('SELECT id FROM contas_receber WHERE cliente_id=?',[adminSem.id]),undefined);
    await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,limiteCredito:99},400); // valor anterior desatualizado
    const atualizado = (await request(rotaLimite,cashier.token,'PATCH',{...limiteBody,limiteAnterior:75.5,limiteCredito:35.25})).cliente;
    assert.equal(atualizado.limiteCredito,35.25);
    const eventosLimite=(await request('/api/caixas/'+aberta.id,admin)).limitesAlteradosHistorico.filter(c=>c.clienteId===adminSem.id);
    assert.deepEqual(eventosLimite.map(c=>[c.limiteAnterior,c.limiteCredito,c.operador]),[[0,75.5,'01 - MARCOS'],[75.5,35.25,'01 - MARCOS']]);
    assert.ok(eventosLimite.every(c=>c.data));
    assert.equal(eventosLimite[0].autorizadoPorSenha,true);assert.equal(eventosLimite[1].autorizadoPorSenha,false);
    assert.ok(eventosLimite.every(c=>!('senha' in c)));
    const foraMatriz = (await request('/api/clientes-prazo?lojaId='+store2,admin,'POST',{nome:'Cliente de outra unidade para teste',lojaId:store2},201)).cliente;
    await request(rotaCliente+'/'+foraMatriz.id+'/limite',cashier.token,'PATCH',limiteBody,400);
    await request('/api/caixas/'+aberta.id+'/operador',cashier.token,'POST',{operador:'Operador Um'});
    await request(rotaLimite,cashier.token,'PATCH',{limiteCredito:100,operador:'Operador Um',senha:senhaAutorizacao},400);
    await request(rotaLimite,cashier.token,'PATCH',{limiteCredito:100,operador:'01 - MARCOS',senha:senhaAutorizacao},400);
    assert.equal((await get('SELECT limite_credito FROM clientes WHERE id=?',[adminSem.id])).limite_credito,35.25);
    await request('/api/caixas/'+aberta.id+'/operador',cashier.token,'POST',{operador:'01 - MARCOS'});

    await request(rotaCliente,cashier.token,'POST',{...cadastro,cpf:'123'},400);
    await request(rotaCliente,cashier.token,'POST',{...cadastro,operador:'Falso'},400);
    await request(rotaCliente,cashier.token,'POST',{...cadastro,lojaId:store2},[400,403]);
    const cliente=(await request(rotaCliente,cashier.token,'POST',cadastro,201)).cliente;
    assert.equal(cliente.limiteCredito,0);
    assert.equal((await get('SELECT limite_credito FROM clientes WHERE id=?',[cliente.id])).limite_credito,0);
    assert.ok(await get('SELECT cliente_id FROM clientes_lojas WHERE cliente_id=? AND loja_id=1',[cliente.id]));
    assert.equal(await get('SELECT cliente_id FROM clientes_lojas WHERE cliente_id=? AND loja_id=?',[cliente.id,store2]),undefined);
    assert.equal(await get('SELECT id FROM contas_receber WHERE cliente_id=?',[cliente.id]),undefined);
    assert.ok((await request('/api/clientes-prazo?q=98765432100',cashier.token)).clientes.some(c=>c.id===cliente.id));
    await request(rotaCliente,cashier.token,'POST',cadastro,400);
    await request('/api/clientes-prazo/'+cliente.id+'/limite',cashier.token,'PATCH',{limiteCredito:100},403);
    await request('/api/vendas',cashier.token,'POST',{...saleM(1,'A_PRAZO'),cliente:{id:cliente.id}},400);
    await request('/api/caixas/'+aberta.id+'/operador',cashier.token,'POST',{operador:'Operador Um'});
    await request('/api/vendas',cashier.token,'POST',{...saleM(1,'A_PRAZO'),operador:'Operador Um',cliente:{id:cliente.id},autorizarExcessoCredito:true},400);
    const dentro=await request('/api/vendas',cashier.token,'POST',{...saleM(1,'A_PRAZO'),operador:'Operador Um',cliente:{id:liberado.id}},201);
    const saldoDepoisPrimeira=(await request('/api/clientes-prazo?q='+encodeURIComponent(liberado.nome),cashier.token)).clientes.find(c=>c.id===liberado.id);
    assert.equal(saldoDepoisPrimeira.saldoDevedorGlobal,10);assert.equal(saldoDepoisPrimeira.limiteDisponivel,15.5);
    await request('/api/vendas',cashier.token,'POST',{...saleM(2,'A_PRAZO'),operador:'Operador Um',cliente:{id:liberado.id}},400);
    const mistoBody={...saleM(2,'PIX'),operador:'Operador Um',pagamentos:[{forma:'PIX',valor:15},{forma:'A_PRAZO',valor:5}]};
    await request('/api/vendas',cashier.token,'POST',mistoBody,400); // sem cliente
    await request('/api/vendas',cashier.token,'POST',{...mistoBody,cliente:{id:cliente.id}},400); // sem limite
    const resumoAntesMisto=(await request('/api/caixas/'+aberta.id,admin)).resumo;
    const misto=await request('/api/vendas',cashier.token,'POST',{...mistoBody,cliente:{id:liberado.id}},201);
    assert.equal(misto.valorTotal,20);assert.equal(misto.dividaRegistrada,true);
    const contaMista=await get('SELECT valor_original,saldo FROM contas_receber WHERE venda_id=?',[misto.vendaId]);
    assert.equal(contaMista.valor_original,5);assert.equal(contaMista.saldo,5);
    const resumoMisto=(await request('/api/caixas/'+aberta.id,admin)).resumo;
    assert.equal(resumoMisto.totalEntradas-resumoAntesMisto.totalEntradas,15);
    assert.equal(resumoMisto.totalAPrazo-resumoAntesMisto.totalAPrazo,5);
    assert.equal(resumoMisto.totalVendas-resumoAntesMisto.totalVendas,20);
    const saldoMisto=(await request('/api/clientes-prazo?q='+encodeURIComponent(liberado.nome),cashier.token)).clientes.find(c=>c.id===liberado.id);
    assert.equal(saldoMisto.saldoDevedorGlobal,15);assert.equal(saldoMisto.limiteDisponivel,10.5);
    await request('/api/vendas',cashier.token,'POST',{...mistoBody,pagamentos:[{forma:'PIX',valor:9},{forma:'A_PRAZO',valor:11}],cliente:{id:liberado.id}},400);
    await request('/api/vendas-gestao/'+misto.vendaId+'/cancelar',supervisor.token,'POST',{motivo:'Cancelar venda mista de teste'});
    assert.equal(await get('SELECT id FROM contas_receber WHERE venda_id=?',[misto.vendaId]),undefined);
    await request('/api/vendas-gestao/'+dentro.vendaId+'/cancelar',supervisor.token,'POST',{motivo:'Cancelar venda dentro do limite de teste'});
    await request('/api/caixas/'+aberta.id+'/operador',cashier.token,'POST',{operador:'01 - MARCOS'});
    const autorizada=await request('/api/vendas',cashier.token,'POST',{...saleM(1,'A_PRAZO'),cliente:{id:cliente.id},autorizarExcessoCredito:true},201);
    const detCredito=await request('/api/vendas-gestao/'+autorizada.vendaId,admin);
    assert.equal(detCredito.autorizacaoCredito.operador,'01 - MARCOS');
    assert.equal(detCredito.autorizacaoCredito.limiteCredito,0);
    assert.equal(detCredito.autorizacaoCredito.excesso,autorizada.valorTotal);
    assert.ok(detCredito.autorizacaoCredito.data);
    const histCredito=(await request('/api/caixas/'+aberta.id,admin)).vendasHistorico.find(v=>v.id===autorizada.vendaId);
    assert.equal(histCredito.autorizacaoCredito.operador,'01 - MARCOS');
    assert.equal(autorizada.dividaRegistrada,true);
    assert.equal((await get('SELECT saldo FROM contas_receber WHERE venda_id=?',[autorizada.vendaId])).saldo,autorizada.valorTotal);
    await request('/api/vendas-gestao/'+autorizada.vendaId+'/cancelar',supervisor.token,'POST',{motivo:'Cancelar autorização de teste'});
    assert.equal(await get('SELECT id FROM contas_receber WHERE venda_id=?',[autorizada.vendaId]),undefined);

    const hortiBody={ean:'9910000000000000004',operador:'01 - MARCOS'};
    const horti=(await request('/api/vendas/pdv/hortifruti',cashier.token,'POST',hortiBody)).produto;
    const mussarela=(await request('/api/vendas/pdv/hortifruti',cashier.token,'POST',{ean:'9910000000000000007',operador:'01 - MARCOS'})).produto;
    assert.equal(mussarela.nome,'Mussarela');assert.equal(mussarela.precoVariavel,true);
    const outros=(await request('/api/vendas/pdv/hortifruti',cashier.token,'POST',{ean:'OUTROS',nome:'Queijo colonial pesado',operador:'01 - MARCOS'})).produto;
    assert.equal(outros.nome,'Queijo colonial pesado');assert.equal(outros.precoVariavel,true);assert.match(outros.ean,/^992\d{16}$/);
    assert.equal((await request('/api/vendas/pdv/hortifruti',cashier.token,'POST',{ean:'OUTROS',nome:'Queijo colonial pesado',operador:'01 - MARCOS'})).produto.id,outros.id);
    assert.equal((await request('/api/vendas/pdv/produto/'+outros.ean,cashier.token)).produto.precoVariavel,true);
    assert.equal(horti.nome,'Tomate');assert.equal(horti.precoVariavel,true);assert.equal(horti.precoVenda,0);
    assert.equal((await request('/api/vendas/pdv/hortifruti',cashier.token,'POST',hortiBody)).produto.id,horti.id);
    const vendaHorti=(valor)=>({...saleM(1,'PIX',valor),itens:[{produtoId:horti.id,quantidade:1,valorHortifruti:valor}]});
    await request('/api/vendas',cashier.token,'POST',{...saleM(1,'PIX',5.70),itens:[{produtoId:horti.id,quantidade:1}]},400);
    await request('/api/vendas',cashier.token,'POST',{...saleM(1,'PIX',5.70),itens:[{produtoId:productId,quantidade:1,valorHortifruti:5.70}]},400);
    const vHorti=await request('/api/vendas',cashier.token,'POST',vendaHorti(5.70),201);
    assert.equal(vHorti.valorTotal,5.70);
    assert.equal((await get('SELECT preco_venda FROM produtos_lojas WHERE produto_id=? AND loja_id=1',[horti.id])).preco_venda,0);
    assert.equal(await get('SELECT id FROM estoque_saldos WHERE produto_id=?',[horti.id]),undefined);
    await request('/api/vendas-gestao/'+vHorti.vendaId+'/cancelar',supervisor.token,'POST',{motivo:'Cancelar hortifruti teste'});
    assert.equal(await get('SELECT id FROM estoque_saldos WHERE produto_id=?',[horti.id]),undefined);
    const basePreco=await get('SELECT preco_venda,preco_custo FROM produtos_lojas WHERE produto_id=? AND loja_id=1',[productId]);
    const global=await get('SELECT preco_venda,preco_custo FROM produtos WHERE id=?',[productId]);
    const filial=await get('SELECT preco_venda,preco_custo FROM produtos_lojas WHERE produto_id=? AND loja_id=?',[productId,store2]);
    const saldo=await get('SELECT quantidade FROM estoque_saldos WHERE produto_id=? AND local_id=1',[productId]);
    const anterior=Number(basePreco.preco_venda);
    const ajustesAntes=await get('SELECT COUNT(*) AS total FROM vendas');
    const payload=(novoPreco,precoAnterior=anterior)=>({operador:'01 - MARCOS',produtoId:productId,novoPreco,precoAnterior});
    for(const invalid of [payload(0),payload(-2),payload(8.123),payload(8,anterior+1),{...payload(8),lojaId:store2},{...payload(8),operador:'Operador Falso'}]) await request('/api/vendas/pdv/ajustar-preco',cashier.token,'POST',invalid,[400,403]);
    await request('/api/vendas',cashier.token,'POST',{...saleM(1,'PIX',8),itens:[{produtoId:productId,quantidade:1,ajustePreco:{tipo:'VENDA',precoAnterior:anterior,novoPreco:8,motivo:'Preço teste'}}]},400);
    const atualizada=await request('/api/vendas/pdv/ajustar-preco',cashier.token,'POST',payload(11));
    assert.equal(atualizada.produto.precoVenda,11);
    assert.ok(atualizada.ajustePrecoId);
    const renomeada=await request('/api/vendas/pdv/ajustar-preco',cashier.token,'POST',{produtoId:productId,nomeAnterior:atualizada.produto.nome,nome:'Café teste renomeado',precoAnterior:11,novoPreco:11,operador:'01 - MARCOS'});
    assert.equal(renomeada.produto.nome,'Café teste renomeado');assert.equal(renomeada.produto.precoVenda,11);assert.equal(renomeada.ajustePrecoId,null);
    assert.deepEqual(await get('SELECT COUNT(*) AS total FROM vendas'),ajustesAntes);
    assert.deepEqual(await get('SELECT quantidade FROM estoque_saldos WHERE produto_id=? AND local_id=1',[productId]),saldo);
    const hist=(await request('/api/caixas/'+aberta.id,admin)).ajustesPrecoHistorico;
    assert.equal(hist.length,1);
    assert.equal(hist[0].precoAnterior,anterior);assert.equal(hist[0].novoPreco,11);assert.equal(hist[0].operador,'01 - MARCOS');assert.equal(hist[0].motivo,undefined);
    assert.equal((await request('/api/vendas/pdv/produto/7890000000001',cashier.token)).produto.precoVenda,11);
    assert.equal((await get('SELECT preco_custo FROM produtos_lojas WHERE produto_id=? AND loja_id=1',[productId])).preco_custo,basePreco.preco_custo);
    assert.deepEqual(await get('SELECT preco_venda,preco_custo FROM produtos WHERE id=?',[productId]),global);
    assert.deepEqual(await get('SELECT preco_venda,preco_custo FROM produtos_lojas WHERE produto_id=? AND loja_id=?',[productId,store2]),filial);
    const vinculo={...saleM(2,'PIX',11),itens:[{produtoId:productId,quantidade:2,ajustePrecoId:atualizada.ajustePrecoId}]};
    await request('/api/vendas',cashier.token,'POST',{...vinculo,itens:[{produtoId:productId,quantidade:2,ajustePrecoId:999999}]},400);
    const venda=await request('/api/vendas',cashier.token,'POST',vinculo,201);
    assert.equal(venda.valorTotal,22);
    const det=await request('/api/vendas-gestao/'+venda.vendaId,admin);
    assert.equal(det.itens[0].precoUnitario,11);assert.equal(det.ajustesPreco[0].novoPreco,11);assert.equal(det.ajustesPreco[0].tipo,'MATRIZ');assert.equal(det.ajustesPreco[0].motivo,undefined);
    const normal=await request('/api/vendas',cashier.token,'POST',saleM(1,'PIX',11),201);
    assert.equal(normal.valorTotal,11);
    await request('/api/vendas-gestao/'+venda.vendaId+'/cancelar',supervisor.token,'POST',{motivo:'Cancelar teste'});
    await request('/api/vendas-gestao/'+normal.vendaId+'/cancelar',supervisor.token,'POST',{motivo:'Cancelar teste'});
    assert.deepEqual(await get('SELECT quantidade FROM estoque_saldos WHERE produto_id=? AND local_id=1',[productId]),saldo);
    assert.equal((await get('SELECT preco_venda FROM produtos_lojas WHERE produto_id=? AND loja_id=1',[productId])).preco_venda,11);
    await request('/api/caixas/'+aberta.id+'/fechar',cashier.token,'POST',{operador:'01 - MARCOS',valorContado:0});
  });

  await t.test('ticket médio diário, semanal e mensal da Matriz considera compras concluídas e separa testes',async()=>{
    const executor=(await get('SELECT id FROM executores WHERE usuario_id=?',[cashier.id])).id;
    const registrar=async(abertoEm,registros,novo=true)=>{
      const caixa=await run("INSERT INTO caixas_sessoes(loja_id,local_id,usuario_id,loja_nome,local_nome,usuario_nome,saldo_inicial,aberto_em,status) VALUES(1,1,?,'Matriz','Área de venda','Caixa Teste',0,?,'FECHADO')",[cashier.id,abertoEm]);
      if(novo)await run("INSERT INTO auditoria_operacoes(executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao) VALUES(?,?,'PDV','ABERTURA_PDV_MATRIZ','caixas_sessoes',?,'Operador de teste')",[executor,cashier.id,caixa]);
      for(const [valor,status,horario,forma] of registros){
        const venda=await run("INSERT INTO vendas(loja_id,local_id,usuario_id,executor_id,status,valor_total,caixa_sessao_id,criado_em) VALUES(1,1,?,?,?,?,?,?)",[cashier.id,executor,status,valor,caixa,horario]);
        await run("INSERT INTO venda_pagamentos(venda_id,forma_pagamento,valor) VALUES(?,?,?)",[venda,forma,valor]);
      }
    };
    await registrar('2027-02-01T03:00:00Z',[[10,'CONCLUIDA','2027-02-01T03:00:00Z','PIX'],[20,'CONCLUIDA','2027-02-01T15:00:00Z','A_PRAZO'],[50,'CANCELADA','2027-02-01T15:10:00Z','DINHEIRO']]);
    await registrar('2027-02-02T03:00:00Z',[[100,'CONCLUIDA','2027-02-03T02:59:59Z','PIX']]);
    await registrar('2027-02-02T03:00:00Z',[[500,'CONCLUIDA','2027-02-02T15:00:00Z','PIX']],false);
    await registrar('2027-02-05T03:00:00Z',[[30,'CONCLUIDA','2027-02-08T02:59:59Z','PIX']]);
    await registrar('2027-02-08T03:00:00Z',[[40,'CONCLUIDA','2027-02-08T03:00:00Z','PIX']]);
    const rota='/api/caixas/relatorio-ticket-medio?lojaId=1&data=2027-02-02';
    const dia=await request(rota+'&periodo=dia',cashier.token);
    assert.deepEqual(dia.real,{quantidade:1,total:100,ticketMedio:100});
    const semana=await request(rota+'&periodo=semana',supervisor.token);
    assert.equal(semana.inicio,'2027-02-01');assert.equal(semana.fim,'2027-02-07');
    assert.deepEqual(semana.real,{quantidade:4,total:160,ticketMedio:40});
    assert.equal(semana.dias[0].real.ticketMedio,15);
    assert.equal(semana.dias[2].real.ticketMedio,null);
    assert.equal(semana.dias[6].real.ticketMedio,30);
    const mes=await request(rota+'&periodo=mes',admin);
    assert.deepEqual(mes.real,{quantidade:5,total:200,ticketMedio:40});
    assert.equal(mes.dias.length,28);
    assert.deepEqual(mes.teste,{quantidade:0,total:0,ticketMedio:null});
    if(!['2026-12-31','2027-01-01'].includes(session.diaOperacional)){
      const virada=await request('/api/caixas/relatorio-ticket-medio?lojaId=1&data=2027-01-01&periodo=semana',admin);
      assert.deepEqual(virada.real,{quantidade:1,total:17,ticketMedio:17});
      assert.deepEqual(virada.teste,{quantidade:2,total:27,ticketMedio:13.5});
    }
    await request(rota+'&periodo=semana',salesManager.token,'GET',undefined,403);
    await request(rota+'&periodo=semana',other.token,'GET',undefined,[400,403]);
    await request('/api/caixas/relatorio-ticket-medio?lojaId='+store2+'&data=2027-02-02&periodo=mes',admin,'GET',undefined,400);
    await request('/api/caixas/relatorio-ticket-medio?lojaId=1&data=2027-02-30&periodo=mes',admin,'GET',undefined,400);
    await request(rota+'&periodo=ano',admin,'GET',undefined,400);
    assert.equal(await get('SELECT id FROM fechamentos_diarios WHERE loja_id=1 AND data_referencia=?',['2027-02-02']),undefined);
  });

});
