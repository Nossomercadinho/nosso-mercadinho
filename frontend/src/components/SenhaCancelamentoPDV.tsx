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
    if(senha.length!==4 || !/^[0-9]{4}$/.test(senha)){setErro('A senha precisa ter exatamente 4 dígitos numéricos.');return;}
    if(senha!==confirmacao){setErro('As senhas não conferem.');return;}
    setSalvando(true);
    try{
      await caixaRequest('/senha-cancelamento',{method:'PUT',body:JSON.stringify({lojaId,senha})});
      setSenha('');setConfirmacao('');setSalva(true);
    }catch(e){setErro(e instanceof Error?e.message:'Não foi possível salvar a senha.');}
    finally{setSalvando(false);}
  }
  return <Dialog open title="Senha de autorização do PDV" close={()=>{if(!salvando)close();}}>
    {salva ? <div className="cash-closing-form"><p className="pos-cancelamento-sucesso" role="status">Senha cadastrada. Protege os cancelamentos de Marcos e os aumentos de limite no PDV.</p><button className="primary-button" type="button" onClick={close}>Concluir</button></div>
      : <form className="cash-closing-form" onSubmit={salvar}>
        <p>Cadastre a senha de 4 dígitos de autorização, diferente da senha compartilhada do caixa. Ela será exigida nos cancelamentos de Marcos e nos aumentos de limite efetuados pelo PDV.</p>
        <label>Nova senha<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required autoComplete="new-password" value={senha} onChange={e=>setSenha(e.target.value.replace(/[^0-9]/g,'').slice(0,4))} disabled={salvando}/></label>
        <label>Confirmar nova senha<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required autoComplete="new-password" value={confirmacao} onChange={e=>setConfirmacao(e.target.value.replace(/[^0-9]/g,'').slice(0,4))} disabled={salvando}/></label>
        {erro && <p role="alert" className="pos-history-error">{erro}</p>}
        <button type="submit" className="primary-button" disabled={salvando||!lojaId||senha.length!==4||confirmacao.length!==4}>{salvando?'Salvando…':'Cadastrar senha exclusiva'}</button>
      </form>}
  </Dialog>;
}
