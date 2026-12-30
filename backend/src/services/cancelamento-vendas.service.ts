import bcrypt from 'bcrypt';
import db from '../database/database';
import { UsuarioAcesso, lojaPermitida } from './acessos.service';
import { exigirSessaoAberta, garantirEstruturaCaixas, loginCaixaMatriz, operadorSessao, transacaoCaixa } from './caixas.service';
import { hortifrutiPdv } from '../domain/pdv-operacao';

function run(sql:string, params:any[]=[]):Promise<{lastID:number;changes:number}> {
  return new Promise((resolve,reject)=>db.run(sql,params,function(err){err?reject(err):resolve({lastID:this.lastID,changes:this.changes});}));
}
function get<T=any>(sql:string,params:any[]=[]):Promise<T|undefined>{
  return new Promise((resolve,reject)=>db.get(sql,params,(err,row)=>err?reject(err):resolve(row as T|undefined)));
}
function all<T=any>(sql:string,params:any[]=[]):Promise<T[]>{
  return new Promise((resolve,reject)=>db.all(sql,params,(err,rows)=>err?reject(err):resolve(rows as T[])));
}
const TENTATIVAS_MAX=5;
const BLOQUEIO_MS=5*60*1000;
export function operadorCancelamentoMarcos(operador:unknown) {
  return String(operador||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/^\s*\d+\s*[-–.]\s*/,'').trim().toUpperCase()==='MARCOS';
}
function senhaValida(senha:unknown): senha is string {
  return typeof senha==='string' && senha.length===4 && /^[0-9]{4}$/.test(senha);
}
// Chamar dentro de transacaoCaixa. Retornar o erro (sem lançar) permite
// gravar as tentativas incorretas antes de devolver a falha ao operador.
// A mesma credencial e o mesmo bloqueio protegem cancelamento e aumento de limite.
export async function verificarSenhaAutorizacaoPdv(lojaId:number,senha:unknown):Promise<string|null> {
  const config=await get('SELECT senha_hash,tentativas,bloqueado_ate FROM pdv_cancelamento_autorizacao WHERE loja_id=?',[lojaId]);
  if(!config) return 'A senha de autorização ainda não foi cadastrada pela administração.';
  const agora=Date.now();
  if(config.bloqueado_ate && Date.parse(config.bloqueado_ate)>agora) return 'Muitas tentativas incorretas. Aguarde 5 minutos ou solicite à administração a redefinição.';
  if(!senhaValida(senha) || !await bcrypt.compare(senha,String(config.senha_hash))){
    const tentativas=(config.bloqueado_ate?0:Number(config.tentativas||0))+1;
    const bloqueado=tentativas>=TENTATIVAS_MAX;
    await run('UPDATE pdv_cancelamento_autorizacao SET tentativas=?,bloqueado_ate=? WHERE loja_id=?',[tentativas,bloqueado?new Date(agora+BLOQUEIO_MS).toISOString():null,lojaId]);
    return bloqueado?'Muitas tentativas incorretas. Aguarde 5 minutos.':'Senha exclusiva incorreta.';
  }
  await run('UPDATE pdv_cancelamento_autorizacao SET tentativas=0,bloqueado_ate=NULL WHERE loja_id=?',[lojaId]);
  return null;
}
function motivoValido(valor:unknown) {
  const motivo=String(valor||'').trim();
  if(motivo.length<5 || motivo.length>500) throw new Error('Informe o motivo do cancelamento (5 a 500 caracteres).');
  return motivo;
}
export async function configurarSenhaCancelamento(usuario:UsuarioAcesso,lojaId:number,senha:unknown) {
  await garantirEstruturaCaixas();
  if(!usuario.permissoes.includes('usuarios') || !usuario.permissoes.includes('pdv') ||
    !lojaPermitida(usuario,lojaId) || (await get('SELECT tipo FROM lojas WHERE id=? AND ativo=1',[lojaId]))?.tipo!=='MATRIZ') {
    throw new Error('Apenas a administração autorizada pode cadastrar a senha exclusiva da Matriz.');
  }
  if(!senhaValida(senha)) throw new Error('Informe uma senha de exatamente 4 dígitos numéricos.');
  const hash=await bcrypt.hash(senha,12);
  await transacaoCaixa(async()=>{
    const existente=await get('SELECT loja_id FROM pdv_cancelamento_autorizacao WHERE loja_id=?',[lojaId]);
    const alteradoEm=new Date().toISOString();
    if(existente) await run('UPDATE pdv_cancelamento_autorizacao SET senha_hash=?,tentativas=0,bloqueado_ate=NULL,atualizado_em=? WHERE loja_id=?',[hash,alteradoEm,lojaId]);
    else await run('INSERT INTO pdv_cancelamento_autorizacao(loja_id,senha_hash,tentativas,atualizado_em) VALUES (?,?,0,?)',[lojaId,hash,alteradoEm]);
  });
}
export async function vendaSemBaixaEstoque(id:number) {
  return Boolean(await get("SELECT id FROM auditoria_operacoes WHERE modulo='PDV' AND acao='VENDA' AND entidade='vendas' AND entidade_id=? AND descricao LIKE 'Venda de teste sem baixa de estoque.%' LIMIT 1",[id])) ||
    Boolean(await get("SELECT id FROM movimentacoes_estoque WHERE tipo='AJUSTE_ENTRADA' AND referencia=? LIMIT 1",['PDV-TESTE-ESTORNO-'+id]));
}
// Deve ser chamada dentro da mesma transação que verifica a autorização e o caixa.
async function cancelarVendaEmTransacao(usuario:UsuarioAcesso,venda:any,motivo:string,operador?:string) {
  if(!lojaPermitida(usuario,Number(venda.loja_id))) throw new Error('Você não tem acesso ao mercado desta venda.');
  if(venda.caixa_sessao_id) {
    const caixa=await get('SELECT status FROM caixas_sessoes WHERE id=?',[venda.caixa_sessao_id]);
    if(!caixa || caixa.status!=='ABERTO') throw new Error('Esta venda pertence a um caixa encerrado. O fechamento e seu histórico devem ser preservados.');
  }
  if(venda.status!=='CONCLUIDA') throw new Error('Somente uma venda concluída pode ser cancelada.');
  const id=Number(venda.id);
  const itens=await all('SELECT * FROM venda_itens WHERE venda_id=?',[id]);
  const conta=await get('SELECT * FROM contas_receber WHERE venda_id=?',[id]);
  if(conta && (Number(conta.valor_pago||0)>0 || await get('SELECT id FROM contas_receber_recebimentos WHERE conta_receber_id=? LIMIT 1',[conta.id]))) {
    throw new Error('A venda possui recebimento A Prazo. Solicite a conferência administrativa antes de cancelar.');
  }
  const semBaixaEstoque=await vendaSemBaixaEstoque(id);
  for(const item of semBaixaEstoque?[]:itens.filter(i=>!hortifrutiPdv(i.ean))){
    let saldo=await get('SELECT id FROM estoque_saldos WHERE produto_id=? AND loja_id=? AND local_id=? LIMIT 1',[item.produto_id,venda.loja_id,venda.local_id]);
    if(!saldo){
      const novo=await run('INSERT INTO estoque_saldos (produto_id,loja_id,local_id,quantidade,custo_medio) VALUES (?,?,?,0,0)',[item.produto_id,venda.loja_id,venda.local_id]);
      saldo={id:novo.lastID};
    }
    await run('UPDATE estoque_saldos SET quantidade=quantidade+?,atualizado_em=CURRENT_TIMESTAMP WHERE id=?',[Number(item.quantidade),saldo.id]);
  }
  if(conta) await run('DELETE FROM contas_receber WHERE id=?',[conta.id]);
  const anotacao=operador?`Cancelamento por ${operador}: ${motivo}`:`Cancelamento: ${motivo}`;
  await run(`UPDATE vendas SET status='CANCELADA',cancelado_em=CURRENT_TIMESTAMP,atualizado_em=CURRENT_TIMESTAMP,
      observacao=CASE WHEN observacao IS NULL OR TRIM(observacao)='' THEN ? ELSE observacao || ' | ' || ? END WHERE id=?`,[anotacao,anotacao,id]);
  await run('INSERT INTO vendas_correcoes (venda_id,usuario_id,motivo,dados_antes,dados_depois) VALUES (?,?,?,?,?)',
    [id,usuario.id,motivo,JSON.stringify({venda,itens,contaReceber:conta||null}),JSON.stringify({status:'CANCELADA',...(operador?{operador,origem:'PDV'}:{})})]);
  if(operador) {
    await run(`INSERT INTO auditoria_operacoes (executor_id,usuario_sessao_id,modulo,acao,entidade,entidade_id,descricao)
      VALUES (?,?,'PDV','CANCELAMENTO_VENDA','vendas',?,?)`,[venda.executor_id,usuario.id,id,JSON.stringify({operador,motivo,caixaId:venda.caixa_sessao_id})]);
  }
  return {sucesso:true,mensagem:semBaixaEstoque?'Venda de teste cancelada sem movimentar estoque.':'Venda cancelada. Estoque e valores do caixa atualizados.'};
}
export async function cancelarVendaGestao(usuario:UsuarioAcesso,id:number,motivoInformado:unknown){
  const motivo=motivoValido(motivoInformado);
  await garantirEstruturaCaixas();
  return transacaoCaixa(async()=>{
    const venda=await get('SELECT * FROM vendas WHERE id=?',[id]);
    if(!venda) throw new Error('Venda não encontrada.');
    if(venda.caixa_sessao_id && (await get('SELECT tipo FROM lojas WHERE id=?',[venda.loja_id]))?.tipo==='MATRIZ'){
      const fixa=await loginCaixaMatriz(Number(venda.loja_id));
      // A conta compartilhada não pode contornar a senha chamando a rota de gestão.
      if(fixa?.id===usuario.id || usuario.perfil==='CAIXA') throw new Error('Cancele pelo Histórico de vendas do PDV, com a autorização exclusiva de Marcos.');
    }
    return cancelarVendaEmTransacao(usuario,venda,motivo);
  });
}
export async function cancelarVendaPdv(usuario:UsuarioAcesso,id:number,dados:{senha?:unknown;motivo?:unknown}){
  const motivo=motivoValido(dados.motivo);
  await garantirEstruturaCaixas();
  if(!Number.isSafeInteger(id)||id<1) throw new Error('Venda inválida.');
  const resultado=await transacaoCaixa(async()=>{
    const sessao=await exigirSessaoAberta(usuario);
    const operador=await operadorSessao(Number(sessao.id));
    if(!sessao.matriz || !operadorCancelamentoMarcos(operador)) throw new Error('Apenas Marcos, como operador atual da Matriz, pode cancelar vendas.');
    const venda=await get('SELECT * FROM vendas WHERE id=?',[id]);
    if(!venda || Number(venda.caixa_sessao_id)!==Number(sessao.id) || Number(venda.loja_id)!==Number(sessao.lojaId) || Number(venda.local_id)!==Number(sessao.localId)) throw new Error('Só é possível cancelar vendas do seu caixa aberto.');
    if(venda.status!=='CONCLUIDA') throw new Error('Esta venda não está concluída ou já foi cancelada.');
    const erroSenha=await verificarSenhaAutorizacaoPdv(Number(sessao.lojaId),dados.senha);
    if(erroSenha) return {sucesso:false,mensagem:erroSenha};
    return cancelarVendaEmTransacao(usuario,venda,motivo,String(operador));
  });
  if(!resultado.sucesso) throw new Error(resultado.mensagem);
  return resultado;
}
