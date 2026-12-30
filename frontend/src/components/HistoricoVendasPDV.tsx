import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import Dialog from './Dialog';
import { caixaRequest } from './CaixaLifecycle';

type Item = {id:number; descricao:string; quantidade:number; precoUnitario:number; subtotal:number};
type Pagamento = {id:number; formaPagamento:string; valor:number};
type Venda = {id:number; status:string; data:string; total:number; operador:string|null; caixaId:number; modoTeste:boolean; dividaRegistrada?:boolean; observacao:string|null; itens:Item[]; pagamentos:Pagamento[]};
type Despesa = {id:number;caixaId:number;data:string;valor:number;motivo:string;operador:string};
type Historico = {data:string; pagina:number; quantidade:number; totalPaginas:number; realTotal:number; testeTotal:number; totalDespesas?:number; despesas?:Despesa[]; vendas:Venda[]};
const moeda = (valor:number) => Number(valor).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const hojePdv = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const horario = new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'});
function horarioVenda(raw:string) {
  const iso = raw.replace(' ','T');
  const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : iso+'Z');
  return Number.isFinite(date.getTime()) ? horario.format(date) : raw;
}
const formas:Record<string,string> = {PIX:'Pix',DINHEIRO:'Dinheiro',DEBITO:'Débito',CREDITO:'Crédito',DEBITO_LARANJA:'Laranja · Débito',CREDITO_LARANJA:'Laranja · Crédito',DEBITO_AMARELA:'Amarela · Débito',CREDITO_AMARELA:'Amarela · Crédito',VALE_ALIMENTACAO:'Vale-alimentação',A_PRAZO:'A prazo'};
const forma = (codigo:string) => formas[codigo] || codigo.replaceAll('_',' ');

export default function HistoricoVendasPDV({close,caixaAbertoId,podeCancelar=false}:{close:()=>void;caixaAbertoId?:number;podeCancelar?:boolean}) {
  const [data,setData] = useState(hojePdv);
  const [pagina,setPagina] = useState(1);
  const [revisao,setRevisao] = useState(0);
  const [historico,setHistorico] = useState<Historico|null>(null);
  const [carregando,setCarregando] = useState(true);
  const [erro,setErro] = useState('');
  const [vendaCancelar,setVendaCancelar]=useState<Venda|null>(null);
  const [senha,setSenha]=useState('');
  const [motivo,setMotivo]=useState('');
  const [cancelando,setCancelando]=useState(false);
  const [erroCancelamento,setErroCancelamento]=useState('');
  const [mensagem,setMensagem]=useState('');
  function fecharCancelamento(){
    if(cancelando)return;
    setVendaCancelar(null);setSenha('');setMotivo('');setErroCancelamento('');
  }
  async function confirmarCancelamento(event:FormEvent){
    event.preventDefault();
    if(cancelando || !vendaCancelar || !podeCancelar || vendaCancelar.caixaId!==caixaAbertoId)return;
    setCancelando(true);setErroCancelamento('');
    try{
      const r=await caixaRequest('/historico-vendas/'+vendaCancelar.id+'/cancelar',{method:'POST',body:JSON.stringify({senha,motivo})});
      setMensagem('Venda #'+vendaCancelar.id+' CANCELADA. '+(r.mensagem||''));
      setVendaCancelar(null);setSenha('');setMotivo('');setRevisao(r=>r+1);
    }catch(e){setSenha('');setErroCancelamento(e instanceof Error?e.message:'Não foi possível cancelar a venda.');}
    finally{setCancelando(false);}
  }
  useEffect(()=>{
    const controller = new AbortController();
    setCarregando(true);setErro('');setHistorico(null);
    caixaRequest('/historico-vendas?'+new URLSearchParams({data,pagina:String(pagina)}),{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted)setHistorico(result);})
      .catch(e=>{if(!controller.signal.aborted)setErro(e.message || 'Não foi possível consultar as vendas.');})
      .finally(()=>{if(!controller.signal.aborted)setCarregando(false);});
    return ()=>controller.abort();
  },[data,pagina,revisao]);
  return <Dialog open={true} title="Histórico de vendas e despesas · Matriz" close={()=>{if(!cancelando)close();}}>
    <section className="pos-sales-history">
      {mensagem && <p className="pos-cancelamento-sucesso" role="status">{mensagem}</p>}
      {vendaCancelar ? <form className="pos-cancelamento-form cash-closing-form" onSubmit={confirmarCancelamento}>
        <h3>Cancelar venda #{vendaCancelar.id} · {moeda(vendaCancelar.total)}</h3>
        <p>A venda permanecerá no histórico como CANCELADA e deixará de compor os totais do caixa aberto.</p>
        <p>Se o pagamento já foi recebido, devolva o valor ao cliente e faça o estorno na maquininha ou no Pix quando necessário. O sistema não faz esse estorno externo automaticamente.</p>
        <label>Motivo do cancelamento<textarea required minLength={5} maxLength={500} rows={2} value={motivo} onChange={e=>setMotivo(e.target.value)} disabled={cancelando}/></label>
        <label>Senha exclusiva de Marcos (4 dígitos)<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required autoComplete="off" value={senha} onChange={e=>setSenha(e.target.value.replace(/[^0-9]/g,'').slice(0,4))} disabled={cancelando}/></label>
        {erroCancelamento && <p role="alert" className="pos-history-error">{erroCancelamento}</p>}
        <div className="pos-cancelamento-actions"><button type="button" className="secondary-button" onClick={fecharCancelamento} disabled={cancelando}>Voltar sem cancelar</button><button type="submit" className="pos-cancelar-venda" disabled={cancelando||senha.length!==4||motivo.trim().length<5}>{cancelando?'Cancelando…':'Confirmar cancelamento'}</button></div>
      </form> : <>
      <div className="pos-history-filter">
        <label>Data do histórico<input type="date" value={data} max={hojePdv()} required onChange={e=>{if(e.target.value){setData(e.target.value);setPagina(1);}}}/></label>
        <button type="button" onClick={()=>{setData(hojePdv());setPagina(1);setRevisao(r=>r+1);}}>Hoje</button>
        <button type="button" onClick={()=>setRevisao(r=>r+1)}>Atualizar</button>
      </div>
      {carregando && <p role="status">Carregando histórico…</p>}
      {erro && <p role="alert" className="pos-history-error">{erro}</p>}
      {historico && <>
        <div className="pos-history-totals">
          <div><span>Vendas reais</span><strong>{moeda(historico.realTotal)}</strong></div>
          <div><span>Vendas de teste (fora do faturamento)</span><strong>{moeda(historico.testeTotal)}</strong></div>
          <div><span>Registros no dia</span><strong>{historico.quantidade}</strong></div>
          <div className="pos-history-expense-total"><span>Despesas em dinheiro</span><strong>− {moeda(historico.totalDespesas||0)}</strong></div>
        </div>
        <section className="pos-history-expenses" aria-label="Despesas do dia">
          <h3>Despesas do dia</h3>
          {historico.despesas?.length ? historico.despesas.map(d=><div className="pos-history-expense" key={d.id}>
            <div><strong>{d.motivo || 'Despesa'}</strong><small>{horarioVenda(d.data)} · Caixa #{d.caixaId} · {d.operador || 'Operador não registrado'}</small></div><strong>− {moeda(d.valor)}</strong>
          </div>) : <p>Nenhuma despesa registrada nesta data.</p>}
          <small>Despesas são deduzidas do dinheiro esperado no caixa, sem alterar o faturamento.</small>
        </section>
        {!historico.vendas.length && <p>Nenhuma venda nesta página para a data escolhida.</p>}
        <div className="pos-history-list">
          {historico.vendas.map(v=><details key={v.id} className="pos-history-sale">
            <summary>
              <div><strong>Venda #{v.id}</strong><span>{horarioVenda(v.data)} · Caixa #{v.caixaId}</span><span>{v.operador || 'Operador não registrado'}</span></div>
              <div><strong>{moeda(v.total)}</strong><span>{v.pagamentos.map(p=>forma(p.formaPagamento)).join(' + ') || 'Sem pagamento'}</span><span className="pos-history-tags">{v.modoTeste && <b>Teste</b>}{v.modoTeste && v.dividaRegistrada && <b className="concluida">Dívida real</b>}<b className={v.status==='CONCLUIDA'?'concluida':'cancelada'}>{v.status==='CONCLUIDA'?'Concluída':v.status==='CANCELADA'?'Cancelada':v.status}</b></span></div>
            </summary>
            <div className="pos-history-detail">
              <h3>Produtos</h3>
              {v.itens.map(i=><div className="pos-history-line" key={i.id}><span>{Number(i.quantidade).toLocaleString('pt-BR')} × {i.descricao} <small>({moeda(i.precoUnitario)})</small></span><strong>{moeda(i.subtotal)}</strong></div>)}
              <h3>Pagamentos</h3>
              {v.pagamentos.map(p=><div className="pos-history-line" key={p.id}><span>{forma(p.formaPagamento)}</span><strong>{moeda(p.valor)}</strong></div>)}
              {v.observacao && <p><strong>Observação:</strong> {v.observacao}</p>}
              {podeCancelar && v.status==='CONCLUIDA' && v.caixaId===caixaAbertoId && <button type="button" className="pos-cancelar-venda" onClick={()=>{setVendaCancelar(v);setSenha('');setMotivo('');setErroCancelamento('');setMensagem('');}}>Cancelar venda (Marcos)</button>}
            </div>
          </details>)}
        </div>
        <div className="pos-history-pagination"><button type="button" disabled={pagina<=1} onClick={()=>setPagina(p=>p-1)}>Anterior</button><span>Página {pagina} de {historico.totalPaginas}</span><button type="button" disabled={pagina>=historico.totalPaginas} onClick={()=>setPagina(p=>p+1)}>Próxima</button></div>
      </>}
      <button type="button" className="pos-history-back" onClick={close}>Voltar ao PDV</button>
      </>}
    </section>
  </Dialog>;
}
