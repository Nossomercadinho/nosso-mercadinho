import { useState } from 'react';
import type { FormEvent } from 'react';
import Dialog from './Dialog';
import { caixaRequest } from './CaixaLifecycle';

export default function SenhaCancelamentoPDV({lojaId,close}:{lojaId?:number;close:()=>void}){
  const [senha,setSenha]=useState('');
  const [confirmacao,setConfirmacao]=useState('');
  const [salvando,setSalvando]=useState(false);
  const [erro,setErro]=useState('');
  const [salva,setSalva]=useState(false);
  async function salvar(event:FormEvent){
    event.preventDefault();setErro('');
    if(salvando || !lojaId)return;
    if(senha.trim().length<8 || new TextEncoder().encode(senha).length>72){setErro('A senha precisa ter pelo menos 8 caracteres (máximo de 72 bytes).');return;}
    if(senha!==confirmacao){setErro('As senhas não conferem.');return;}
    setSalvando(true);
    try{
      await caixaRequest('/senha-cancelamento',{method:'PUT',body:JSON.stringify({lojaId,senha})});
      setSenha('');setConfirmacao('');setSalva(true);
    }catch(e){setErro(e instanceof Error?e.message:'Não foi possível salvar a senha.');}
    finally{setSalvando(false);}
  }
  return <Dialog open title="Senha de cancelamento · Marcos" close={()=>{if(!salvando)close();}}>
    {salva ? <div className="cash-closing-form"><p className="pos-cancelamento-sucesso" role="status">Senha exclusiva cadastrada. Marcos já pode autorizar cancelamentos no caixa aberto.</p><button className="primary-button" type="button" onClick={close}>Concluir</button></div>
      : <form className="cash-closing-form" onSubmit={salvar}>
        <p>Cadastre uma senha exclusiva para Marcos, diferente da senha compartilhada do caixa. Ela será exigida em cada cancelamento.</p>
        <label>Nova senha<input type="password" minLength={8} maxLength={72} required autoComplete="new-password" value={senha} onChange={e=>setSenha(e.target.value)} disabled={salvando}/></label>
        <label>Confirmar nova senha<input type="password" minLength={8} maxLength={72} required autoComplete="new-password" value={confirmacao} onChange={e=>setConfirmacao(e.target.value)} disabled={salvando}/></label>
        {erro && <p role="alert" className="pos-history-error">{erro}</p>}
        <button type="submit" className="primary-button" disabled={salvando||!lojaId}>{salvando?'Salvando…':'Cadastrar senha exclusiva'}</button>
      </form>}
  </Dialog>;
}
