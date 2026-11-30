import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { apiFetch } from '../../services/apiClient';
import './custos-implantacao.css';

const endpoint = '/api/financeiro/custos-implantacao';
const headers = { 'X-Loja-Id': '1', 'Content-Type': 'application/json' };
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

type Registro = {
  id: string;
  unidade: string;
  categoria: string;
  data: string;
  descricao: string;
  fornecedor: string;
  valor_centavos: number;
  versao: number;
};

type Painel = { registros: Registro[]; unidades: string[]; categorias: string[] };
type Formulario = Omit<Registro, 'valor_centavos'> & { valor: string };

async function consultar<T>(suffix = '', init: RequestInit = {}): Promise<T> {
  const resposta = await apiFetch(endpoint + suffix, { ...init, headers });
  const resultado = await resposta.json();
  if (!resposta.ok || !resultado.sucesso) {
    throw new Error(resultado.erro || 'Não foi possível acessar os custos de implantação.');
  }
  return resultado;
}

function mensagem(erro: unknown) {
  return erro instanceof Error ? erro.message : 'Não foi possível concluir a operação.';
}

export default function CustosImplantacao({ voltar }: { voltar: () => void }) {
  const [painel, setPainel] = useState<Painel | null>(null);
  const [unidade, setUnidade] = useState('');
  const [form, setForm] = useState<Formulario | null>(null);
  const [erro, setErro] = useState('');
  const [status, setStatus] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async (signal?: AbortSignal) => {
    setCarregando(true);
    setErro('');
    try {
      setPainel(await consultar<Painel>('', { signal }));
    } catch (erro) {
      if (!signal?.aborted) setErro(mensagem(erro));
    } finally {
      if (!signal?.aborted) setCarregando(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void carregar(controller.signal);
    return () => controller.abort();
  }, [carregar]);

  const registros = painel?.registros ?? [];
  const visiveis = registros.filter(registro => !unidade || registro.unidade === unidade);
  const total = (lista: Registro[]) => moeda.format(lista.reduce((soma, item) => soma + item.valor_centavos, 0) / 100);

  function abrir(registro?: Registro) {
    setErro('');
    setStatus('');
    setForm(registro
      ? { ...registro, valor: (registro.valor_centavos / 100).toFixed(2).replace('.', ',') }
      : {
          id: crypto.randomUUID(), versao: 0, unidade: unidade || painel!.unidades[0],
          categoria: painel!.categorias[0],
          data: new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date()),
          descricao: '', fornecedor: '', valor: '',
        });
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (!form || salvando || carregando) return;
    const valor = form.valor.trim().replace(/^R\$\s*/, '');
    const normalizado = valor.includes(',') ? valor.replace(/\./g, '').replace(',', '.') : valor;
    const centavos = Math.round(Number(normalizado) * 100);
    if (!/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2})$/.test(valor)
        || !Number.isSafeInteger(centavos) || centavos <= 0 || centavos > 999_999_999_999) {
      setErro('Informe um valor válido em reais.');
      return;
    }
    setSalvando(true);
    setErro('');
    try {
      await consultar('/' + form.id, {
        method: 'PUT',
        body: JSON.stringify({ ...form, valor_centavos: centavos }),
      });
      setUnidade(form.unidade);
      setForm(null);
      setStatus('Custo registrado.');
      await carregar();
    } catch (erro) {
      setErro(mensagem(erro));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className="financeiro-page financeiro-redesign custos-implantacao">
      <header className="financeiro-header">
        <div>
          <h1>Custos de Implantação</h1>
          <p>Despesas de construção e implantação por unidade.</p>
        </div>
        <div className="financeiro-header-acoes">
          <button type="button" className="financeiro-btn-fechamento" disabled={salvando} onClick={voltar}>Voltar ao Financeiro</button>
          <button type="button" className="financeiro-btn-fechamento" disabled={carregando || salvando} onClick={() => void carregar()}>Atualizar</button>
          <button type="button" className="financeiro-btn-primary" disabled={!painel || !!form || carregando} onClick={() => abrir()}>Novo custo</button>
        </div>
      </header>
      {erro && <p role="alert" className="financeiro-mensagem erro">{erro}</p>}
      {status && <p role="status" className="financeiro-mensagem sucesso">{status}</p>}
      {carregando && <p role="status">Carregando custos de implantação…</p>}

      {painel && (
        <>
          <div className="implantacao-resumo" aria-label="Custo por unidade">
            {['', ...painel.unidades].map(nome => (
              <button type="button" key={nome} aria-pressed={unidade === nome} onClick={() => setUnidade(nome)}>
                <span>{nome || 'Total geral'}</span>
                <strong>{total(nome ? registros.filter(item => item.unidade === nome) : registros)}</strong>
              </button>
            ))}
          </div>

          {form && (
            <form className="implantacao-form" onSubmit={salvar}>
              <h2>{form.versao ? 'Editar custo' : 'Novo custo'}</h2>
              <fieldset disabled={salvando}>
                <label>Unidade
                  <select value={form.unidade} onChange={event => setForm({ ...form, unidade: event.target.value })}>
                    {painel.unidades.map(nome => <option key={nome}>{nome}</option>)}
                  </select>
                </label>
                <label>Categoria
                  <select value={form.categoria} onChange={event => setForm({ ...form, categoria: event.target.value })}>
                    {painel.categorias.map(nome => <option key={nome}>{nome}</option>)}
                  </select>
                </label>
                <label>Data
                  <input required type="date" value={form.data} onChange={event => setForm({ ...form, data: event.target.value })} />
                </label>
                <label>Valor (R$)
                  <input required inputMode="decimal" placeholder="0,00" value={form.valor} onChange={event => setForm({ ...form, valor: event.target.value })} />
                </label>
                <label>Descrição
                  <input required maxLength={240} value={form.descricao} onChange={event => setForm({ ...form, descricao: event.target.value })} />
                </label>
                <label>Fornecedor (opcional)
                  <input maxLength={160} value={form.fornecedor} onChange={event => setForm({ ...form, fornecedor: event.target.value })} />
                </label>
              </fieldset>
              <div className="financeiro-header-acoes">
                <button type="submit" className="financeiro-btn-primary" disabled={salvando || carregando}>{salvando ? 'Salvando…' : 'Salvar custo'}</button>
                <button type="button" className="financeiro-btn-fechamento" disabled={salvando} onClick={() => { setForm(null); setErro(''); }}>Cancelar</button>
              </div>
            </form>
          )}

          <div className="implantacao-lista">
            <h2>{unidade || 'Todas as unidades'}</h2>
            {visiveis.length === 0 ? <p>Nenhum custo lançado.</p> : (
              <div className="implantacao-tabela">
                <table>
                  <thead>
                    <tr><th>Data</th><th>Unidade</th><th>Categoria</th><th>Descrição</th><th>Fornecedor</th><th>Valor</th><th>Ações</th></tr>
                  </thead>
                  <tbody>
                    {visiveis.map(item => (
                      <tr key={item.id}>
                        <td>{item.data.split('-').reverse().join('/')}</td><td>{item.unidade}</td><td>{item.categoria}</td>
                        <td>{item.descricao}</td><td>{item.fornecedor || '—'}</td><td>{total([item])}</td>
                        <td><button type="button" className="financeiro-btn-fechamento" disabled={!!form || carregando} aria-label={`Editar ${item.descricao}`} onClick={() => abrir(item)}>Editar</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
