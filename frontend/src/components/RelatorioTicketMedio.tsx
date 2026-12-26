import { useEffect, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import './RelatorioTicketMedio.css';

type Totais = {quantidade:number; total:number; ticketMedio:number|null};
type Periodo = 'dia'|'semana'|'mes';
type Relatorio = {periodo:Periodo;inicio:string;fim:string;real:Totais;teste:Totais;dias:{dia:string;real:Totais;teste:Totais}[]};
const moeda=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const hoje=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const dataBr=(d:string)=>d.split('-').reverse().join('/');
function useTicket(lojaId:number,data:string,periodo:Periodo,ativo:boolean=true) {
  const [resultado,setResultado]=useState<Relatorio|null>(null);
  const [erro,setErro]=useState('');
  const [carregando,setCarregando]=useState(true);
  const [versao,setVersao]=useState(0);
  useEffect(()=>{
    if(!ativo)return;
    const controller=new AbortController();
    setResultado(null);setErro('');setCarregando(true);
    const params=new URLSearchParams({lojaId:String(lojaId),data,periodo});
    apiFetch('/api/caixas/relatorio-ticket-medio?'+params,{headers:{Authorization:'Bearer '+(localStorage.getItem('token')||'')},signal:controller.signal})
      .then(async r=>{const d=await r.json();if(!r.ok||!d.sucesso)throw new Error(d.erro||'Não foi possível consultar o ticket médio.');return d;})
      .then(d=>{if(!controller.signal.aborted)setResultado(d);})
      .catch(e=>{if(!controller.signal.aborted)setErro(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setCarregando(false);});
    return ()=>controller.abort();
  },[lojaId,data,periodo,versao,ativo]);
  return {resultado,erro,carregando,atualizar:()=>setVersao(v=>v+1)};
}
function ValoresTicket({totais,titulo}:{totais:Totais;titulo:string}) {
  return <div className="ticket-valores"><span>{titulo}</span><strong>{moeda(totais.ticketMedio)}</strong><small>{totais.quantidade} venda(s) · {moeda(totais.total)} em vendas</small></div>;
}
export function TicketMedioDia({lojaId,data,ativo=true}:{lojaId:number;data:string;ativo?:boolean}) {
  const {resultado,erro,carregando}=useTicket(lojaId,data,'dia',ativo);
  if(!ativo)return null;
  return <section className="ticket-dia" aria-label="Ticket médio do dia">
    <h3>Ticket médio do dia</h3>
    {carregando?<small role="status">Calculando…</small>:erro?<small role="alert">{erro}</small>:resultado&&<div className="ticket-resultados">
      <ValoresTicket totais={resultado.real} titulo="Vendas reais"/>
      {resultado.teste.quantidade>0&&<ValoresTicket totais={resultado.teste} titulo="Teste — não contabilizado"/>}
      {!resultado.real.quantidade&&!resultado.teste.quantidade&&<p>Nenhuma venda do PDV nesta data.</p>}
    </div>}
    <small>Valor das compras concluídas ÷ número de vendas. Inclui compras a prazo, não os recebimentos posteriores.</small>
  </section>;
}
export default function RelatorioTicketMedio({lojaId,dataInicial}:{lojaId:number;dataInicial?:string}) {
  const [data,setData]=useState(dataInicial||hoje);
  const [periodo,setPeriodo]=useState<Periodo>('semana');
  const {resultado,erro,carregando,atualizar}=useTicket(lojaId,data,periodo);
  const [mostrarTeste,setMostrarTeste]=useState(false);
  return <section className="ticket-relatorio">
    <div className="ticket-filtros">
      <label>Período<select value={periodo} onChange={e=>setPeriodo(e.target.value as Periodo)}><option value="dia">Diário</option><option value="semana">Semanal</option><option value="mes">Mensal</option></select></label>
      <label>Data de referência<input type="date" value={data} max={hoje()} onChange={e=>{if(e.target.value)setData(e.target.value);}}/></label>
      <button type="button" className="secondary-button" onClick={atualizar}>Atualizar</button>
    </div>
    {carregando&&<p role="status">Calculando relatório…</p>}
    {erro&&<p role="alert">{erro}</p>}
    {resultado&&<>
      <p className="ticket-periodo">{dataBr(resultado.inicio)} a {dataBr(resultado.fim)}{resultado.fim>hoje()?' · Período em andamento':''}</p>
      <div className="ticket-resultados"><ValoresTicket totais={resultado.real} titulo="Ticket médio real do período"/>{resultado.teste.quantidade>0&&<ValoresTicket totais={resultado.teste} titulo="Ticket médio de teste (separado)"/>}</div>
      {resultado.teste.quantidade>0&&<label className="ticket-teste"><input type="checkbox" checked={mostrarTeste} onChange={e=>setMostrarTeste(e.target.checked)}/> Exibir detalhamento das vendas de teste</label>}
      <div className="ticket-tabela"><table><thead><tr><th>Dia</th><th>Vendas</th><th>Total vendido</th><th>Ticket médio</th>{mostrarTeste&&resultado.teste.quantidade>0&&<th>Ticket de teste</th>}</tr></thead>
        <tbody>{resultado.dias.map(r=><tr key={r.dia}><td>{dataBr(r.dia)}</td><td>{r.real.quantidade}</td><td>{moeda(r.real.total)}</td><td>{moeda(r.real.ticketMedio)}</td>{mostrarTeste&&resultado.teste.quantidade>0&&<td>{moeda(r.teste.ticketMedio)}</td>}</tr>)}</tbody>
        <tfoot><tr><th>Total do período</th><th>{resultado.real.quantidade}</th><th>{moeda(resultado.real.total)}</th><th>{moeda(resultado.real.ticketMedio)}</th>{mostrarTeste&&resultado.teste.quantidade>0&&<th>{moeda(resultado.teste.ticketMedio)}</th>}</tr></tfoot>
      </table></div>
      {!resultado.real.quantidade&&<p>Nenhuma venda real registrada no PDV no período selecionado.</p>}
    </>}
    <p><small>O ticket semanal e mensal é calculado pelo total vendido dividido pelo número de vendas do período (não pela média dos tickets diários). Semana de segunda a domingo. Vendas canceladas, testes, recebimentos de fiado e movimentações de caixa não entram no indicador real.</small></p>
  </section>;
}
