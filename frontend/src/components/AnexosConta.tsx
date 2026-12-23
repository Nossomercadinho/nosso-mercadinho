import { useEffect, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import Dialog from './Dialog';
import './AnexosConta.css';

type Tipo = 'BOLETO' | 'NOTA_FISCAL';
type Anexo = { tipo: Tipo; nome: string; tamanho: number; atualizado_em: string };
const tipos: { tipo: Tipo; titulo: string }[] = [
  { tipo: 'BOLETO', titulo: 'Boleto' },
  { tipo: 'NOTA_FISCAL', titulo: 'Nota fiscal' },
];

async function jsonResposta(response: Response) {
  const dados = await response.json().catch(() => ({}));
  if (!response.ok || !dados.sucesso) throw new Error(dados.erro || 'Não foi possível acessar os anexos. Tente novamente.');
  return dados;
}

function lerArquivo(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] || '');
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    leitor.readAsDataURL(arquivo);
  });
}

export default function AnexosConta({ id, descricao, fechar }: { id: number; descricao: string; fechar: () => void }) {
  const [anexos, setAnexos] = useState<Anexo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [disponivel, setDisponivel] = useState(false);
  const [ocupado, setOcupado] = useState<Tipo | null>(null);
  const [erro, setErro] = useState('');
  const [mensagem, setMensagem] = useState('');
  const url = '/api/financeiro/' + id + '/anexos';

  async function carregar() {
    setCarregando(true); setErro(''); setDisponivel(false);
    try {
      const dados = await jsonResposta(await apiFetch(url));
      setAnexos(dados.anexos); setDisponivel(true);
    } catch (e) { setErro((e as Error).message); }
    finally { setCarregando(false); }
  }
  useEffect(() => { void carregar(); }, [id]);

  async function enviar(tipo: Tipo, arquivo: File) {
    const anterior = anexos.find(a => a.tipo === tipo);
    setErro(''); setMensagem('');
    if (!arquivo.size || arquivo.size > 3 * 1024 * 1024) { setErro('Escolha um arquivo de até 3 MB.'); return; }
    if (anterior && !window.confirm('Substituir o documento já anexado?')) return;
    setOcupado(tipo);
    try {
      const conteudo = await lerArquivo(arquivo);
      await jsonResposta(await apiFetch(url + '/' + tipo, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome: arquivo.name, conteudo, anterior: anterior?.atualizado_em ?? null }),
      }));
      await carregar();
      setMensagem('Documento anexado com sucesso.');
    } catch (e) { setErro((e as Error).message); }
    finally { setOcupado(null); }
  }

  async function baixar(anexo: Anexo) {
    setOcupado(anexo.tipo); setErro('');
    try {
      const resposta = await apiFetch(url + '/' + anexo.tipo);
      if (!resposta.ok) throw new Error('Não foi possível baixar o documento.');
      const objeto = URL.createObjectURL(await resposta.blob());
      const link = document.createElement('a');
      link.href = objeto; link.download = anexo.nome;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(objeto), 30000);
    } catch (e) { setErro((e as Error).message); }
    finally { setOcupado(null); }
  }

  return <Dialog open title="Anexar boleto e nota fiscal" close={() => { if (!ocupado) fechar(); }}>
    <div className="anexos-conta">
      <p><strong>{descricao}</strong></p>
      <p>PDF, JPG, PNG ou WEBP · até 3 MB por documento.</p>
      {erro && <p className="financeiro-mensagem erro" role="alert">{erro}</p>}
      {mensagem && <p className="financeiro-mensagem sucesso" role="status">{mensagem}</p>}
      {carregando ? <p>Carregando documentos…</p> : !disponivel ?
        <button type="button" className="financeiro-btn-secundario" onClick={carregar}>Tentar novamente</button> :
        tipos.map(({ tipo, titulo }) => {
          const anexo = anexos.find(a => a.tipo === tipo);
          return <section key={tipo} className="anexos-conta-campo">
            <strong>{titulo}</strong>
            <small>{anexo ? anexo.nome : 'Nenhum documento anexado'}</small>
            <div className="anexos-conta-acoes">
              <label className="anexos-conta-upload">
                {ocupado === tipo ? 'Processando…' : anexo ? 'Substituir arquivo' : 'Anexar arquivo'}
                <input type="file" aria-label={'Anexar ' + titulo} accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" disabled={!!ocupado}
                  onChange={e => { const arquivo = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (arquivo) void enviar(tipo, arquivo); }} />
              </label>
              {anexo && <button className="financeiro-btn-secundario" type="button" disabled={!!ocupado} onClick={() => baixar(anexo)}>Baixar</button>}
            </div>
          </section>;
        })}
    </div>
  </Dialog>;
}
