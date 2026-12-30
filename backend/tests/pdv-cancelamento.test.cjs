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

test('cancelamento exclusivo de Marcos no caixa aberto', { timeout: 60000 }, async t => {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mercadinho-cancelamento-test-'));
  fs.mkdirSync(path.join(temp, 'src', 'database'), { recursive: true });
  const port = await new Promise(resolve => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
  let logs = '', db;
  const child = spawn(process.execPath, ['-r', require.resolve('ts-node/register/transpile-only'), path.join(root, 'src/app.ts')], {
    cwd: temp, windowsHide: true,
    env: { ...process.env, PDV_PERMITIR_FILIAIS:'0', DB_CLIENT: "sqlite", DATABASE_URL: "", PORT: String(port), JWT_SECRET: randomBytes(32).toString('hex'), TS_NODE_PROJECT: path.join(root, 'tsconfig.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  t.after(async () => {
    if (db) await new Promise(resolve => db.close(resolve));
    if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('mercadinho-cancelamento-test-'));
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
  await run('INSERT INTO usuarios (nome,email,senha,perfil) VALUES (?,?,?,?)', ['Administradora', 'admin@cancelamento.test', hash, 'ADMINISTRADOR']);
  const admin = (await request('/api/auth/login', null, 'POST', { email: 'admin@cancelamento.test', senha: password })).token;

  const caixaId=await run('INSERT INTO usuarios(nome,email,senha,perfil) VALUES (?,?,?,?)',['Caixa teste','caixa@cancelamento.test',hash,'CAIXA']);
  const caixa=(await request('/api/auth/login',null,'POST',{email:'caixa@cancelamento.test',senha:password})).token;
  await request('/api/caixas/operadores',admin,'PUT',{lojaId:1,nomes:['01 - MARCOS','03 - LUCIA','05 - ANA FLAVIA'],loginCaixa:'caixa@cancelamento.test'});
  const exclusiva='0'+String(randomInt(1000)).padStart(3,'0');
  const incorreta='1'+exclusiva.slice(1);
  const config='/api/caixas/senha-cancelamento';
  await request(config,caixa,'PUT',{lojaId:1,senha:exclusiva},400);
  for(const invalida of ['123','12345','12a4','1234\n',1234]) await request(config,admin,'PUT',{lojaId:1,senha:invalida},400);
  const prod=await request('/api/produtos',admin,'POST',{ean:'7890000001234',nome:'Produto fictício',precoVenda:10,precoCusto:5,estoqueInicial:20,unidadeMedida:'UN'},201);
  const sessao=(await request('/api/caixas/abrir',caixa,'POST',{lojaId:1,localId:1,saldoInicial:100,operador:'03 - LUCIA'},201)).sessao;
  const estoqueAntes=(await get('SELECT quantidade FROM estoque_saldos WHERE produto_id=? AND local_id=1',[prod.id])).quantidade;
  const venda=await request('/api/vendas',caixa,'POST',{operador:'03 - LUCIA',itens:[{produtoId:prod.id,quantidade:1}],pagamentos:[{forma:'DINHEIRO',valor:10}]},201);
  const rota='/api/caixas/historico-vendas/'+venda.vendaId+'/cancelar';
  const body={motivo:'Venda lançada em duplicidade',senha:exclusiva};
  await request(rota,caixa,'POST',body,400);
  await request(config,admin,'PUT',{lojaId:1,senha:exclusiva});
  const segredo=await get('SELECT senha_hash,tentativas FROM pdv_cancelamento_autorizacao WHERE loja_id=1');
  assert.notEqual(segredo.senha_hash,exclusiva);assert.equal(await bcrypt.compare(exclusiva,segredo.senha_hash),true);
  assert.equal(segredo.tentativas,0);
  await request(rota,caixa,'POST',body,400); // outro operador, mesmo com a senha
  await request('/api/vendas-gestao/'+venda.vendaId+'/cancelar',caixa,'POST',{motivo:body.motivo},400);
  await request('/api/caixas/'+sessao.id+'/operador',caixa,'POST',{operador:'01 - MARCOS'});
  const clienteLimite=(await request('/api/vendas/pdv/clientes-prazo',caixa,'POST',{nome:'Cliente fictício limite de teste',limiteCredito:20,operador:'01 - MARCOS'},201)).cliente;
  const rotaLimite='/api/vendas/pdv/clientes-prazo/'+clienteLimite.id+'/limite';
  const aumento={limiteCredito:40,limiteAnterior:20,operador:'01 - MARCOS',senha:exclusiva};
  await request(rotaLimite,caixa,'PATCH',{...aumento,senha:incorreta},400);
  for(let i=0;i<4;i++) await request(rota,caixa,'POST',{...body,senha:incorreta},400);
  assert.equal((await get('SELECT tentativas FROM pdv_cancelamento_autorizacao WHERE loja_id=1')).tentativas,5);
  await request(rota,caixa,'POST',body,400);
  await request(rotaLimite,caixa,'PATCH',aumento,400); // bloqueio compartilhado
  assert.equal((await get('SELECT limite_credito FROM clientes WHERE id=?',[clienteLimite.id])).limite_credito,20);
  assert.equal((await get('SELECT status FROM vendas WHERE id=?',[venda.vendaId])).status,'CONCLUIDA');
  await request(config,admin,'PUT',{lojaId:1,senha:exclusiva}); // desbloqueio administrativo
  const aumentado=(await request(rotaLimite,caixa,'PATCH',aumento)).cliente;
  assert.equal(aumentado.limiteCredito,40);
  assert.equal((await get('SELECT tentativas FROM pdv_cancelamento_autorizacao WHERE loja_id=1')).tentativas,0);
  // Exceção para bloqueio temporário: somente Marcos com a senha correta,
  // sem apagar a dívida e sem levantar bloqueio definitivo.
  const clienteTemp=(await request('/api/vendas/pdv/clientes-prazo',caixa,'POST',{nome:'Cliente fictício em cobrança',operador:'01 - MARCOS'},201)).cliente;
  await run('UPDATE clientes SET limite_apos_quitacao=150 WHERE id=?',[clienteTemp.id]);
  const conta=await run("INSERT INTO contas_receber(cliente_id,loja_id,origem,valor_original,valor_pago,saldo,status) VALUES (?,1,'SALDO_ANTERIOR',120,0,120,'ABERTO')",[clienteTemp.id]);
  const rotaTemp='/api/vendas/pdv/clientes-prazo/'+clienteTemp.id+'/limite';
  const liberar={limiteAnterior:0,limiteCredito:180,operador:'01 - MARCOS',senha:exclusiva};
  await request(rotaTemp,caixa,'PATCH',{...liberar,senha:undefined},400);
  await request(rotaTemp,caixa,'PATCH',{...liberar,senha:incorreta},400);
  await request(rotaTemp,caixa,'PATCH',{...liberar,limiteCredito:0},400);
  assert.equal((await get('SELECT limite_apos_quitacao FROM clientes WHERE id=?',[clienteTemp.id])).limite_apos_quitacao,150);
  await request('/api/caixas/'+sessao.id+'/operador',caixa,'POST',{operador:'05 - ANA FLAVIA'});
  await request(rotaTemp,caixa,'PATCH',{...liberar,operador:'05 - ANA FLAVIA'},400);
  await request(rotaTemp,caixa,'PATCH',liberar,400);
  await request('/api/caixas/'+sessao.id+'/operador',caixa,'POST',{operador:'01 - MARCOS'});
  await run('UPDATE clientes SET credito_bloqueado=1 WHERE id=?',[clienteTemp.id]);
  await request(rotaTemp,caixa,'PATCH',liberar,400);
  assert.equal((await get('SELECT limite_credito FROM clientes WHERE id=?',[clienteTemp.id])).limite_credito,0);
  await run('UPDATE clientes SET credito_bloqueado=0 WHERE id=?',[clienteTemp.id]);
  const liberado=(await request(rotaTemp,caixa,'PATCH',liberar)).cliente;
  assert.equal(liberado.limiteCredito,180);assert.equal(liberado.limiteAposQuitacao,null);
  assert.equal(liberado.saldoDevedorGlobal,120);assert.equal(liberado.limiteDisponivel,60);
  assert.equal((await get('SELECT saldo FROM contas_receber WHERE id=?',[conta])).saldo,120);
  const evento=(await request('/api/caixas/'+sessao.id,caixa)).limitesAlteradosHistorico.find(e=>e.clienteId===clienteTemp.id);
  assert.equal(evento.liberacaoAntecipada,true);assert.equal(evento.limiteAposQuitacaoAnterior,150);assert.equal(evento.autorizadoPorSenha,true);assert.equal(evento.operador,'01 - MARCOS');assert.ok(evento.data);
  assert.ok(!('senha' in evento));
  const antes=(await request('/api/caixas/'+sessao.id,caixa)).resumo;
  assert.equal(antes.totalVendas,10);
  await request(rota,caixa,'POST',body);
  const estado=await get('SELECT status,observacao,cancelado_em FROM vendas WHERE id=?',[venda.vendaId]);
  assert.equal(estado.status,'CANCELADA');assert.ok(estado.cancelado_em);assert.match(estado.observacao,/MARCOS/);
  assert.equal((await get('SELECT quantidade FROM estoque_saldos WHERE produto_id=? AND local_id=1',[prod.id])).quantidade,estoqueAntes);
  const auditoria=await get("SELECT descricao FROM auditoria_operacoes WHERE acao='CANCELAMENTO_VENDA' AND entidade_id=?",[venda.vendaId]);
  assert.equal(JSON.parse(auditoria.descricao).operador,'01 - MARCOS'); assert.deepEqual(Object.keys(JSON.parse(auditoria.descricao)).sort(),['caixaId','motivo','operador']);
  assert.equal((await request('/api/caixas/'+sessao.id,caixa)).resumo.totalVendas,0);
  const historico=await request('/api/caixas/historico-vendas?data='+sessao.diaOperacional,caixa);
  assert.equal(historico.vendas.find(v=>v.id===venda.vendaId).status,'CANCELADA');
  await request(rota,caixa,'POST',body,400); // não devolve o estoque duas vezes
  const cliente=(await request('/api/vendas/pdv/clientes-prazo',caixa,'POST',{nome:'Cliente fictício de teste',limiteCredito:100,operador:'01 - MARCOS'},201)).cliente;
  const prazo=()=>request('/api/vendas',caixa,'POST',{operador:'01 - MARCOS',cliente:{id:cliente.id},itens:[{produtoId:prod.id,quantidade:1}],pagamentos:[{forma:'A_PRAZO',valor:10}]},201);
  const fiado=await prazo();
  assert.equal((await get('SELECT saldo FROM contas_receber WHERE venda_id=?',[fiado.vendaId])).saldo,10);
  await request('/api/caixas/historico-vendas/'+fiado.vendaId+'/cancelar',caixa,'POST',body);
  assert.equal(await get('SELECT id FROM contas_receber WHERE venda_id=?',[fiado.vendaId]),undefined);
  const fiadoPago=await prazo();
  await run("UPDATE contas_receber SET valor_pago=2,saldo=8,status='PARCIAL' WHERE venda_id=?",[fiadoPago.vendaId]);
  await request('/api/caixas/historico-vendas/'+fiadoPago.vendaId+'/cancelar',caixa,'POST',body,400);
  assert.equal((await get('SELECT saldo FROM contas_receber WHERE venda_id=?',[fiadoPago.vendaId])).saldo,8);
  const segunda=await request('/api/vendas',caixa,'POST',{operador:'01 - MARCOS',itens:[{produtoId:prod.id,quantidade:1}],pagamentos:[{forma:'PIX',valor:10}]},201);
  // Simula uma venda de outro expediente já fechado, sem fechar o caixa de teste atual.
  const caixaFechado=await run("INSERT INTO caixas_sessoes(loja_id,local_id,usuario_id,loja_nome,local_nome,usuario_nome,saldo_inicial,status) VALUES (1,1,?,'Matriz','Área de venda','Caixa teste',0,'FECHADO')",[caixaId]);
  await run('UPDATE vendas SET caixa_sessao_id=? WHERE id=?',[caixaFechado,segunda.vendaId]);
  await request('/api/caixas/historico-vendas/'+segunda.vendaId+'/cancelar',caixa,'POST',body,400);
  assert.equal((await get('SELECT status FROM vendas WHERE id=?',[segunda.vendaId])).status,'CONCLUIDA');
  // Despesas do dia no histórico, dedução única de dinheiro e nenhum lançamento financeiro.
  const saldoAntes=(await request('/api/caixas/'+sessao.id,caixa)).resumo.valorEsperado;
  const financeiroAntes=(await get('SELECT COUNT(*) AS quantidade FROM financeiro_lancamentos')).quantidade;
  const rotaMov='/api/caixas/'+sessao.id+'/movimentar';
  await request(rotaMov,caixa,'POST',{tipo:'DESPESA',valor:12.30,motivo:'Despesa fictícia A',operador:'01 - MARCOS'});
  const mov=(await request(rotaMov,caixa,'POST',{tipo:'DESPESA',valor:3.70,motivo:'Despesa fictícia B',operador:'01 - MARCOS'})).sessao;
  assert.equal(mov.valorEsperado,Math.round((saldoAntes-16)*100)/100);
  const histRota='/api/caixas/historico-vendas?data='+sessao.diaOperacional;
  for(const token of [caixa,admin]){
    const hist=await request(histRota,token);
    assert.equal(hist.totalDespesas,16);assert.equal(hist.despesas.length,2);
    assert.ok(hist.despesas.every(d=>d.operador==='01 - MARCOS' && d.caixaId===sessao.id && d.data));
    assert.deepEqual(hist.despesas.map(d=>d.valor).sort((a,b)=>a-b),[3.7,12.3]);
  }
  const semVendasPagina=await request(histRota+'&pagina=2',caixa);
  assert.equal(semVendasPagina.vendas.length,0);assert.equal(semVendasPagina.totalDespesas,16);
  assert.equal((await get('SELECT COUNT(*) AS quantidade FROM financeiro_lancamentos')).quantidade,financeiroAntes);
  const detalhes=(await request('/api/caixas/'+sessao.id,caixa)).resumo;
  assert.equal(detalhes.movimentos.filter(m=>m.tipo==='DESPESA').reduce((s,m)=>s+m.valor,0),16);
  assert.equal(detalhes.valorEsperado,mov.valorEsperado);

});
