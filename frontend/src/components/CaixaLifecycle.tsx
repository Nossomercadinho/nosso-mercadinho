import CampoValor from './CampoValor';
import { calcularVariacaoCaixa, exibirVariacaoCaixa } from '../services/variacaoCaixaPdv';
import { totaisMovimentosCaixa, calcularTotalConferidoCaixa } from '../services/movimentosCaixa';
import type { MovimentoCaixa } from '../services/movimentosCaixa';
import { apiFetch } from '../services/apiClient';
import { useEffect, useState } from 'react';
import Dialog from './Dialog';
import Icon from './Icon';
import './CaixaLifecycle.css';

export type LoginCaixa = {email:string;autorizado:boolean};
export type MercadoCaixa = { id: number; nome: string; matriz?: boolean; locais: { id: number; nome: string }[] };
export type SessaoCaixa = {
  id: number; lojaId: number; lojaNome: string; localId: number; localNome: string;
  usuarioId: number; usuarioNome: string; abertoEm: string; fechadoEm?: string;
  status: string; operador?: string | null; matriz?: boolean; modoTeste?: boolean; legado?: boolean; caixaAnterior?: boolean; diaOperacional?: string; conferenciaPendente?: {dia:string;horario:string} | null; saldoInicial: number; valorContado?: number; valorEsperado?: number; diferenca?: number; totalEntradas?:number;totalAPrazo?:number;maquininhaLaranja?:number;maquininhaAmarela?:number; totalSangrias?:number; retiradaFinal?:number; saldoAposRetirada?:number; conferidosMaquinas?:{laranja:number;amarela:number}; ticketMedio?:number|null;
};
type ResumoCaixa = { quantidadeVendas: number; totalVendas: number; ticketMedio?:number|null; dinheiro: number; valorEsperado: number; porForma: { formaPagamento: string; total: number }[]; entradasPorForma?:{formaPagamento:string;total:number}[];totalEntradas?:number;totalAPrazo?:number;maquininhaLaranja?:number;maquininhaAmarela?:number; movimentos?: MovimentoCaixa[] };
const moeda = (value: unknown) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export async function caixaRequest(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${localStorage.getItem('token') || ''}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await apiFetch(`/api/caixas${path}`, { ...options, headers });
  const data = await response.json();
  if (!response.ok || !data.sucesso) throw new Error(data.erro || 'Não foi possível consultar o caixa.');
  return data;
}

export function AberturaCaixa({ lojas, operadores, onOpened, onHistory, ultimoFechamento, lojaInicialId, loginCaixa }: {
  lojas: MercadoCaixa[]; operadores: string[]; onOpened: (session: SessaoCaixa) => void; onHistory?: () => void; ultimoFechamento?: SessaoCaixa | null; lojaInicialId?: number; loginCaixa?: LoginCaixa | null;
}) {
  const [lojaId, setLojaId] = useState(lojas.some(item => item.id === lojaInicialId) ? String(lojaInicialId) : lojas.length === 1 ? String(lojas[0].id) : '');
  const matrizUnica = lojas.length === 1 && Boolean(lojas[0].matriz);
  const bloqueado = Boolean(loginCaixa && !loginCaixa.autorizado);
  const loja = lojas.find(item => String(item.id) === lojaId);
  const [localId, setLocalId] = useState(loja?.locais.length === 1 ? String(loja.locais[0].id) : '');
  const [operador, setOperador] = useState('');
  const [saldo, setSaldo] = useState('');
  const saldoValido = saldo.trim() !== '' && Number.isFinite(Number(saldo)) && Number(saldo) >= 0 && Number(saldo) <= 999999999.99;
  const [observacao, setObservacao] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const usuario = (() => { try { return JSON.parse(localStorage.getItem('usuarioLogado') || '{}'); } catch { return {}; } })();

  async function abrir(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (bloqueado) { setError('Entre com o login do caixa para abrir o expediente.'); return; }
    if (!lojaId || !localId) { setError('Escolha o mercado e o local de venda.'); return; }
    if (loja?.matriz && !operador) { setError('Selecione quem estará operando.'); return; }
    if (!saldoValido) { setError('Informe o valor inicial em caixa antes de abrir.'); return; }
    setSaving(true);
    try {
      const data = await caixaRequest('/abrir', { method: 'POST', body: JSON.stringify({ lojaId: Number(lojaId), localId: Number(localId), saldoInicial: Number(saldo), observacao, operador }) });
      onOpened(data.sessao);
    } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível abrir o caixa.'); }
    finally { setSaving(false); }
  }

  return <div className="cash-opening-layout">
    <div className="cash-opening-intro"><span className="page-kicker">INÍCIO DO EXPEDIENTE</span><h1>Vamos abrir o caixa?</h1><p>{matrizUnica ? 'Confirme o operador e informe o fundo de troco da Matriz. As vendas ficam vinculadas ao expediente.' : 'Escolha onde vai trabalhar e informe o fundo de troco. As vendas ficam vinculadas ao seu acesso e a este expediente.'}</p><div className="cash-operator"><span><Icon name="users" size={23} /></span><div><small>Responsável pela abertura</small><strong>{loginCaixa?.email || usuario.email || usuario.nome || 'Usuário conectado'}</strong><small>{bloqueado ? 'Conectado: '+(usuario.nome || 'Administrador') : usuario.papelNome || usuario.perfil}</small></div></div>{onHistory && <button type="button" className="cash-history-link" onClick={onHistory}><Icon name="clock" size={17} />Consultar histórico dos caixas<Icon name="arrow" size={16} /></button>}</div>
    <form className="cash-opening-form" onSubmit={abrir}>
      {ultimoFechamento && <div className="cash-closed-notice" role="status"><Icon name="check" size={18} /><div><strong>Caixa #{ultimoFechamento.id} encerrado</strong><small>Caixa inicial: {moeda(ultimoFechamento.saldoInicial)}</small><small>Dinheiro contado: {moeda(ultimoFechamento.valorContado)}</small>{ultimoFechamento.matriz && <small>Diferença do caixa (final − inicial): {exibirVariacaoCaixa(calcularVariacaoCaixa(ultimoFechamento.saldoInicial,ultimoFechamento.saldoAposRetirada ?? ultimoFechamento.valorContado))}</small>}{ultimoFechamento.maquininhaLaranja!==undefined && <><small>Máquina laranja: {moeda(ultimoFechamento.conferidosMaquinas?.laranja ?? ultimoFechamento.maquininhaLaranja)}</small><small>Máquina amarela: {moeda(ultimoFechamento.conferidosMaquinas?.amarela ?? ultimoFechamento.maquininhaAmarela)}</small><small>Retirada: {ultimoFechamento.retiradaFinal==null?"—":moeda(ultimoFechamento.retiradaFinal)}</small></>}</div></div>}
      <div className="cash-form-heading"><Icon name="store" size={21} /><div><h2>Abertura de caixa</h2><p>{matrizUnica ? 'Matriz · Área de venda' : 'PDV disponível conforme seu acesso'}</p></div></div>
      {!lojas.length ? <div className="cash-empty-access"><Icon name="shield" size={24} /><strong>PDV da Matriz indisponível</strong><p>Peça ao administrador que libere o acesso ao PDV da Matriz.</p></div> : <>
        {!matrizUnica && <label>Mercado<select required value={lojaId} onChange={event => { const next = lojas.find(item => String(item.id) === event.target.value); setLojaId(event.target.value); setLocalId(next?.locais.length === 1 ? String(next.locais[0].id) : ''); setSaldo(''); setOperador(''); }}><option value="">Escolha o mercado</option>{lojas.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></label>}
        {(!matrizUnica || (loja?.locais.length || 0)>1) && <label>Local de venda<select required value={localId} disabled={!lojaId} onChange={event => { setLocalId(event.target.value); setSaldo(''); }}><option value="">Escolha o local</option>{loja?.locais.map(local => <option key={local.id} value={local.id}>{local.nome}</option>)}</select></label>}
        {loja?.matriz && <label>Quem estará operando?<select required value={operador} onChange={event => {setOperador(event.target.value);setSaldo('');}}><option value="">Selecione o operador</option>{operadores.map(nome => <option key={nome}>{nome}</option>)}</select><small>{operadores.length ? 'O login permanece registrado como responsável pela operação.' : 'Solicite à administração a configuração da lista de operadores.'}</small></label>}
        {(!loja?.matriz || operador) && <label>Valor inicial em caixa<CampoValor aria-label="Valor inicial em caixa" required value={saldo} onChange={setSaldo}/><small>Informe o dinheiro que já está no caixa antes da primeira venda. Se começar sem dinheiro, digite 0,00. Abertura prevista às 09h.</small></label>}
        <label>Observações <span className="cash-optional">opcional</span><textarea rows={2} maxLength={1000} value={observacao} onChange={event => setObservacao(event.target.value)} placeholder="Alguma informação para este expediente?" /></label>
        {bloqueado && <div className="pos-alert" role="status">Para abrir e vender, entre com o login {loginCaixa?.email}. Este acesso administrativo pode consultar e configurar o PDV.</div>}
        {error && <div className="pos-alert" role="alert">{error}</div>}
        <button className="cash-open-submit" type="submit" disabled={bloqueado || saving || !lojaId || !localId || !saldoValido || (loja?.matriz && !operador)}><Icon name="check" size={19} />{saving ? 'Abrindo caixa...' : 'Abrir caixa e começar'}</button>
      </>}
    </form>
  </div>;
}

export function FechamentoCaixa({ open, session, close, onClosed }: { open: boolean; session: SessaoCaixa; close: () => void; onClosed: (session: SessaoCaixa) => void }) {
  const [resumo, setResumo] = useState<ResumoCaixa | null>(null);
  const [contado, setContado] = useState('');
  const [conferidos, setConferidos] = useState({laranja:'',amarela:''});
  const [retirada, setRetirada] = useState('');
  const [observacao, setObservacao] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true; setLoading(true); setError(''); setContado(''); setConferidos({laranja:'',amarela:''}); setRetirada(''); setObservacao(''); setResumo(null);
    caixaRequest(`/${session.id}`).then(data => { if (live) setResumo(data.resumo); }).catch(err => { if (live) setError(err.message); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [open, session.id]);
  async function fechar(event: React.FormEvent) {
    event.preventDefault(); if (saving || !resumo || !valoresPreenchidos) return; setSaving(true); setError('');
    try { const data = await caixaRequest(`/${session.id}/fechar`, { method: 'POST', body: JSON.stringify({ valorContado: Number(contado), observacao, operador: session.operador, ...(session.matriz ? {conferidosMaquinas:conferidos, retiradaFinal:retirada, contadoAposRetirada:true} : {}) }) }); onClosed({...data.sessao, totalSangrias: totaisMovimentosCaixa(data.resumo?.movimentos ?? resumo?.movimentos).sangrias}); }
    catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível encerrar o caixa.');
      // Um recebimento pode ter ocorrido entre a abertura da conferência e o envio.
      if (session.matriz && err instanceof Error && err.message.includes('divergência')) {
        try { const data = await caixaRequest(`/${session.id}`); setResumo(data.resumo); } catch { /* conservar o erro e os valores digitados */ }
      }
    }
    finally { setSaving(false); }
  }
  const entradas=resumo?.entradasPorForma||resumo?.porForma||[];
  const totalGrupo=(formas:string[])=>entradas.filter(f=>formas.includes(f.formaPagamento)).reduce((s,f)=>s+f.total,0);
  const laranja=resumo?.maquininhaLaranja??totalGrupo(['PIX','DEBITO_LARANJA','CREDITO_LARANJA']);
  const amarela=resumo?.maquininhaAmarela??totalGrupo(['DEBITO_AMARELA','CREDITO_AMARELA','VALE_ALIMENTACAO']);
  const movimentos = totaisMovimentosCaixa(resumo?.movimentos);
  const valoresPreenchidos = contado !== '' && (!session.matriz || (conferidos.laranja !== '' && conferidos.amarela !== '' && retirada !== ''));
  const totalDinheiroConferido = (Math.round(Number(contado)*100)+Math.round(Number(retirada)*100))/100;
  const totalRecebidoSistema = resumo?.totalEntradas ?? (resumo ? Math.round((Number(resumo.dinheiro)+laranja+amarela)*100)/100 : 0);
  const totalConferido = calcularTotalConferidoCaixa(session.saldoInicial,contado,retirada,conferidos.laranja,conferidos.amarela,movimentos);
  const difere = (valor:string, esperado:number) => valor!=='' && Math.round(Number(valor)*100)!==Math.round(esperado*100);
  const divergencia = Boolean(resumo && (session.matriz ? ((contado!=='' && retirada!=='' && Math.round(totalDinheiroConferido*100)!==Math.round(resumo.valorEsperado*100)) || difere(conferidos.laranja,laranja) || difere(conferidos.amarela,amarela)) : difere(contado,resumo.valorEsperado)));
  return <Dialog open={open} title={`Fechar caixa #${session.id}`} close={() => { if (!saving) close(); }}><form className="cash-closing-form" onSubmit={fechar}>
    <p className="dialog-description">{session.lojaNome} · {session.localNome}<br />Login: {session.usuarioNome}{session.operador && <> · Operador: {session.operador}</>}</p>
    {loading && <p className="dialog-description">Conferindo as vendas deste expediente...</p>}
    {resumo && (session.matriz ? <>
      {session.modoTeste && <p className="cash-closing-test">Modo teste — fechamento somente no histórico.</p>}
      {session.legado && <p className="cash-closing-test">O fechamento diário anterior será preservado.</p>}
      <div className="cash-closing-simple">
        <div className="cash-close-opening" aria-label="Total de vendas do expediente">
          <div><strong>Total de vendas{session.modoTeste ? ' (teste)' : ''}</strong><small>{resumo.quantidadeVendas} venda(s) · Inclui a prazo: {moeda(resumo.totalAPrazo ?? 0)}</small><small>Total de recebimentos no sistema: {moeda(totalRecebidoSistema)}</small></div>
          <output>{moeda(resumo.totalVendas)}</output>
        </div>
        <div className="cash-close-opening" aria-label="Caixa inicial, somente leitura">
          <div><strong><Icon name="shield" size={16}/> Caixa inicial</strong><small>Valor registrado na abertura · não editável</small></div>
          <output aria-label="Valor do caixa inicial">{moeda(session.saldoInicial)}</output>
        </div>
        <label className="cash-close-value cash-close-money">
          <span>Dinheiro contado no caixa</span>
          <small>Dinheiro que ficou na gaveta após a retirada.</small>
          <small className="cash-close-expense-info">Despesas do expediente: − {moeda(movimentos.despesas)} · Já deduzidas do dinheiro esperado.</small>
          <small>Esperado antes da retirada: {moeda(resumo.valorEsperado)}</small>
          <CampoValor required aria-label="Dinheiro contado no caixa" value={contado} onChange={setContado}/>
          <small className="cash-close-fund-difference"><span>Diferença do caixa (final − inicial)</span><output aria-label="Diferença entre caixa final e inicial">{exibirVariacaoCaixa(calcularVariacaoCaixa(session.saldoInicial,contado))}</output></small>
        </label>
        <label className="cash-close-value cash-close-orange">
          <span>Máquina laranja</span>
          <small>Pix e débito · Sistema: {moeda(laranja)}</small>
          <CampoValor required aria-label="Máquina laranja" value={conferidos.laranja} onChange={valor=>setConferidos(v=>({...v,laranja:valor}))}/>
        </label>
        <label className="cash-close-value cash-close-yellow">
          <span>Máquina amarela</span>
          <small>Débito, crédito e vale-alimentação · Sistema: {moeda(amarela)}</small>
          <CampoValor required aria-label="Máquina amarela" value={conferidos.amarela} onChange={valor=>setConferidos(v=>({...v,amarela:valor}))}/>
        </label>
        <label className="cash-close-value cash-close-withdrawal">
          <span>Retirada</span>
          <small>Dinheiro separado para retirar agora, além das sangrias anteriores.</small>
          <CampoValor required aria-label="Retirada" value={retirada} onChange={setRetirada}/>
          {contado!=='' && retirada!=='' && <small>Dinheiro total conferido: {moeda(totalDinheiroConferido)} · Sistema: {moeda(resumo.valorEsperado)}</small>}
        </label>
        <div className="cash-close-opening" aria-label="Total recebido conferido">
          <div><strong>Total conferido</strong><small>Dinheiro + máquinas, sem fundo inicial e com ajuste de movimentos.</small></div>
          <output aria-live="polite">{totalConferido===null ? '—' : moeda(totalConferido)}</output>
        </div>
      </div>
      {divergencia && <label className="cash-close-reason">Motivo da diferença<textarea required rows={2} maxLength={1000} value={observacao} onChange={event=>setObservacao(event.target.value)} placeholder="Informe o motivo da diferença na conferência."/></label>}
    </> : <>
      <div className="cash-closing-summary"><div><small>{resumo.quantidadeVendas} venda(s) no expediente</small><strong>{moeda(resumo.totalVendas)}</strong></div></div>
      <p className="cash-closing-help">Conte somente o dinheiro físico, incluindo o fundo de troco. Pix e cartões ficam registrados no histórico, separados do dinheiro.</p>
      <section className="cash-physical-summary" aria-label="Conferência do dinheiro físico"><h3>Dinheiro físico do caixa</h3><dl><div><dt>Fundo inicial</dt><dd>{moeda(session.saldoInicial)}</dd></div><div><dt>Entradas em dinheiro</dt><dd>{moeda(resumo.dinheiro)}</dd></div><div><dt>Suprimentos</dt><dd>+ {moeda(movimentos.suprimentos)}</dd></div><div className="cash-sangria"><dt>Sangrias (retiradas)</dt><dd>− {moeda(movimentos.sangrias)}</dd></div>{movimentos.despesas>0 && <div><dt>Despesas em dinheiro</dt><dd>− {moeda(movimentos.despesas)}</dd></div>}<div className="cash-expected"><dt>Dinheiro esperado no caixa</dt><dd>{moeda(resumo.valorEsperado)}</dd></div></dl></section>
      <label>Dinheiro contado no caixa<CampoValor required value={contado} onChange={setContado}/></label>
      {contado !== '' && <div className={`cash-difference ${Math.abs(Number(contado) - resumo.valorEsperado) < .005 ? 'balanced' : ''}`}><span>Diferença da conferência</span><strong>{moeda(Number(contado) - resumo.valorEsperado)}</strong></div>}
      <label>Observações<textarea rows={2} maxLength={1000} value={observacao} onChange={event => setObservacao(event.target.value)} placeholder="Informe o motivo se houver diferença." /></label>
    </>)}
    {error && <div className="pos-alert" role="alert">{error}</div>}
    <div className="cash-close-actions"><button type="button" className="secondary-button" disabled={saving} onClick={close}>Continuar trabalhando</button><button type="submit" className="primary-button" disabled={saving || !resumo || !valoresPreenchidos || Boolean(session.matriz && divergencia && !observacao.trim())}>{saving ? 'Encerrando...' : 'Confirmar fechamento'}</button></div>
  </form></Dialog>;
}
