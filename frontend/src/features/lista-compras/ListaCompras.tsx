import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useDadosCompartilhados } from '../../hooks/useDadosCompartilhados';
import { apiFetch } from '../../services/apiClient';
import './lista-compras.css';

type Unidade = { id: number; nome: string };

type Item = {
  id: string;
  produto: string;
  quantidade_comprada: number | null;
  pego: boolean;
  custo_centavos: number | null;
  custo_anterior_centavos: number | null;
  versao: number;
};

type ItemDaUnidade = Item & { unidade: Unidade };

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export default function ListaCompras({ unidades, geral }: { unidades: Unidade[]; geral: boolean }) {
  const [itens, setItens] = useState<ItemDaUnidade[] | null>(null);
  const [destino, setDestino] = useState(() => unidades.length === 1 ? String(unidades[0].id) : '');
  const [produto, setProduto] = useState('');
  const [erro, setErro] = useState('');
  const [erroConexao, setErroConexao] = useState(false);
  const [gravando, setGravando] = useState(false);
  const pendentes = useRef(new Set<string>());
  const leitura = useRef(0);
  const idInclusao = useRef<string | null>(null);

  async function carregar() {
    const ordem = ++leitura.current;
    try {
      const listas = await Promise.all(unidades.map(async unidade => {
        const resposta = await apiFetch('/api/lista-compras', {
          headers: { 'X-Loja-Id': String(unidade.id) },
          cache: 'no-store',
        });
        if (!resposta.ok) throw new Error();
        const dados: { itens: Item[] } = await resposta.json();
        return dados.itens.map(item => ({ ...item, unidade }));
      }));
      if (ordem === leitura.current) {
        setItens(listas.flat().sort((a, b) =>
          Number(a.pego) - Number(b.pego)
          || a.produto.localeCompare(b.produto, 'pt-BR')
          || a.unidade.nome.localeCompare(b.unidade.nome, 'pt-BR'),
        ));
        setErroConexao(false);
      }
    } catch {
      if (ordem === leitura.current) setErroConexao(true);
    }
  }

  useEffect(() => { void carregar(); }, []);
  useDadosCompartilhados(carregar, 3000);

  async function salvar(loja: number, id: string, dados: object) {
    const chave = loja + ":" + id;
    if (pendentes.current.has(chave)) return false;
    pendentes.current.add(chave);
    setErro('');
    try {
      const resposta = await apiFetch('/api/lista-compras/' + id, {
        method: 'PUT',
        headers: { 'X-Loja-Id': String(loja), 'Content-Type': 'application/json' },
        body: JSON.stringify(dados),
      });
      if (!resposta.ok) {
        const falha = await resposta.json();
        throw new Error(falha.erro || 'Não foi possível salvar a alteração.');
      }
      return true;
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Não foi possível salvar. Confira a conexão.');
      return false;
    } finally {
      await carregar();
      pendentes.current.delete(chave);
    }
  }

  async function adicionar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!produto.trim()) {
      setErro('Informe o produto.');
      return;
    }
    if (!unidades.some(unidade => unidade.id === Number(destino))) {
      setErro('Selecione a unidade do item.');
      return;
    }
    idInclusao.current ??= crypto.randomUUID();
    setGravando(true);
    if (await salvar(Number(destino), idInclusao.current, { acao: 'adicionar', produto })) {
      setProduto('');
      idInclusao.current = null;
    }
    setGravando(false);
  }

  const pegos = itens?.filter(item => item.pego).length ?? 0;
  return (
    <section className="lista-compras" aria-label="Lista de compras">
      <form className="lista-compras-adicionar" data-geral={geral} onSubmit={adicionar}>
        <label>Produto
          <input required maxLength={160} value={produto} disabled={gravando}
            onChange={e => { idInclusao.current = null; setProduto(e.target.value); }} placeholder="Ex. Água mineral 500 ml" />
        </label>
        {geral && <label>Unidade do item
          <select required value={destino} disabled={gravando}
            onChange={e => { idInclusao.current = null; setDestino(e.target.value); }}>
            <option value="">Selecione a unidade</option>
            {unidades.map(unidade => <option value={unidade.id} key={unidade.id}>{unidade.nome}</option>)}
          </select>
        </label>}
        <button type="submit" disabled={gravando}>{gravando ? 'Adicionando…' : 'Adicionar item'}</button>
      </form>

      {erro && <p role="alert" className="error-message">{erro}</p>}
      {erroConexao && <p role="status">Não foi possível atualizar a lista. Tentando reconectar…</p>}
      {itens && <p className="lista-compras-contagem">{pegos} de {itens.length} itens pegos</p>}
      {!itens && !erroConexao && <p>Carregando lista…</p>}
      {itens?.length === 0 && <p>A lista está vazia.</p>}
      <ul className="lista-compras-itens">
        {itens?.map(item => <Linha key={item.unidade.id + ":" + item.id} item={item} mostrarUnidade={geral} salvar={salvar} informarErro={setErro} />)}
      </ul>
    </section>
  );
}

function Linha({ item, mostrarUnidade, salvar, informarErro }: {
  item: ItemDaUnidade;
  mostrarUnidade: boolean;
  salvar: (loja: number, id: string, dados: object) => Promise<boolean>;
  informarErro: (erro: string) => void;
}) {
  const [editando, setEditando] = useState<{ quantidade: string; custo: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const versaoCusto = useRef(item.versao);
  const valorSalvo = item.custo_centavos == null ? '' : (item.custo_centavos / 100).toFixed(2).replace('.', ',');

  const quantidadeSalva = item.quantidade_comprada == null ? '' : String(item.quantidade_comprada).replace('.', ',');
  const valoresSalvos = { quantidade: quantidadeSalva, custo: valorSalvo };

  function editar(campo: 'quantidade' | 'custo', valor: string) {
    if (!editando) versaoCusto.current = item.versao;
    setEditando({ ...(editando ?? valoresSalvos), [campo]: valor });
  }

  async function atualizar(dados: object, versao = item.versao) {
    setOcupado(true);
    try {
      return await salvar(item.unidade.id, item.id, { ...dados, versao });
    } finally {
      setOcupado(false);
    }
  }

  async function registrarCusto(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const valores = editando ?? valoresSalvos;
    const texto = valores.custo.trim().replace(',', '.');
    const quantidade = valores.quantidade.trim().replace(',', '.');
    if (!/^\d{1,6}(?:\.\d{1,3})?$/.test(quantidade) || Number(quantidade) < 0.001 || Number(quantidade) > 999999) {
      informarErro('Informe a quantidade comprada.');
      return;
    }
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(texto) || Number(texto) <= 0) {
      informarErro('Informe um custo unitário válido, como 4,59.');
      return;
    }
    if (await atualizar({ acao: 'registrar_compra', quantidadeComprada: Number(quantidade), custo: Math.round(Number(texto) * 100) }, versaoCusto.current)) {
      setEditando(null);
    }
  }

  return (
    <li className="lista-compras-item" data-pego={item.pego}>
      <label className="lista-compras-check">
        <input type="checkbox" checked={item.pego} disabled={ocupado}
          onChange={e => void atualizar({ acao: 'marcar', pego: e.target.checked })} />
        <span className="lista-compras-identificacao">
          <strong>{item.produto}</strong>
          {mostrarUnidade && <span className="lista-compras-unidade-item">{item.unidade.nome}</span>}
        </span>
      </label>
      <p>Último custo unitário <strong>{item.custo_anterior_centavos == null ? 'Sem histórico' : moeda.format(item.custo_anterior_centavos / 100)}</strong></p>
      <form className="lista-compras-custo" onSubmit={registrarCusto}>
        <label>Quantidade comprada
          <input inputMode="decimal" value={editando?.quantidade ?? quantidadeSalva} disabled={ocupado}
            onChange={e => editar('quantidade', e.target.value)} />
        </label>
        <label>Novo custo unitário (R$)
          <input inputMode="decimal" value={editando?.custo ?? valorSalvo} disabled={ocupado}
            onChange={e => editar('custo', e.target.value)} />
        </label>
        <button type="submit" disabled={ocupado || editando == null}>Registrar compra</button>
      </form>
      {editando != null && <button type="button" disabled={ocupado}
        onClick={() => setEditando(null)}>Cancelar edição</button>}
      <button type="button" className="lista-compras-arquivar" disabled={ocupado || editando != null}
        onClick={() => {
          if (item.pego || window.confirm('Retirar este item da lista?')) void atualizar({ acao: 'arquivar' });
        }}>{item.pego ? 'Arquivar compra' : 'Retirar da lista'}</button>
    </li>
  );
}
