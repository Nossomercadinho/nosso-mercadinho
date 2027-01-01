import { filaVazia, enfileirarLeitura, concluirLeitura, resolverFalhaLeitura, iniciarConsultaLeitura } from '../services/filaLeiturasPdv';
import type { LeituraPdv } from '../services/filaLeiturasPdv';
import { instalarFocoLeitor } from '../services/focoLeitorPdv';
import { colocarItemNoTopo } from '../services/carrinhoPdv';
import { calcularPagamentoPdv, prepararProximaParcelaPdv } from '../services/pagamentosPdv';
import { chaveVendaEmEspera, lerVendaEmEspera, guardarVendaEmEspera, retirarVendaEmEspera } from '../services/vendaEmEsperaPdv';
import type { VendaEmEspera } from '../services/vendaEmEsperaPdv';
import CampoValor from '../components/CampoValor';
import { useLoja } from '../contexts/LojaContext';
import { apiFetch } from '../services/apiClient';
import { AberturaCaixa, FechamentoCaixa, caixaRequest } from '../components/CaixaLifecycle';
import type { MercadoCaixa, SessaoCaixa, LoginCaixa } from '../components/CaixaLifecycle';
import Brand from "../components/Brand";
import Icon from "../components/Icon";
import Dialog from "../components/Dialog";
import HistoricoVendasPDV from "../components/HistoricoVendasPDV";
import SenhaCancelamentoPDV from "../components/SenhaCancelamentoPDV";
import RelogioPdv from "../components/RelogioPdv";
import "./PDV.css";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { motivoLimiteIndisponivelPdv, operadorMarcosPdv } from '../services/creditoPdv';
import { ordenarClientesBuscaPdv } from "../services/buscaClientesPdv";

import type { FormEvent } from "react";

const API = "/api";
const HORTIFRUTI = ['Batata','Limão','Laranja','Tomate','Alho','Cebola','Mussarela','Presunto','Bacon','Linguiça','Mortadela','Salsichão','Salsicha'].map((nome,i)=>({nome,ean:'991'+String(i+1).padStart(16,'0')}));
function podeCadastrarCliente(operador:unknown) {
  const nome=String(operador||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/^\s*\d+\s*[-–.]\s*/,'').trim().toUpperCase();
  return nome==='MARCOS' || nome==='ANA FLAVIA';
}

function FotoProdutoPdv({ src }: { src?: string | null }) {
  const [indisponivel, setIndisponivel] = useState(false);
  useEffect(() => setIndisponivel(false), [src]);
  return (
    <span className="pos-product-photo" aria-hidden="true">
      {src && !indisponivel ? (
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setIndisponivel(true)} />
      ) : <Icon name="box" size={20} />}
    </span>
  );
}

type LocalPdv = {
  id: number;
  lojaId?: number;
  loja_id?: number;
  lojaNome?: string;
  loja_nome?: string;
  localNome?: string;
  local_nome?: string;
  nome?: string;
};

type ProdutoPdv = {
  id: number;
  ean: string;
  nome: string;
  marca?: string | null;
  foto?: string | null;
  precoVenda?: number;
  preco_venda?: number;
  precoVariavel?: boolean;
  unidadeMedida?: string | null;
  unidade_medida?: string | null;
  quantidadeDisponivel?: number;
  quantidade_disponivel?: number;
};

type ItemCarrinho = {
  produtoId: number;
  ean: string;
  nome: string;
  marca: string;
  foto?: string | null;
  unidadeMedida: string;
  precoUnitario: number;
  ajustePrecoId?: number;
  precoVariavel?: boolean;
  quantidadeDisponivel: number;
  quantidade: number;
};

type ClientePrazoPdv = {
  id: number;
  nome: string;
  cpf: string | null;
  telefone: string | null;
  limiteCredito?: number;
  creditoBloqueado?: number;
  limiteAposQuitacao?: number | null;
  saldoDevedor?: number;
  saldoDevedorGlobal?: number;
  limiteDisponivel?: number;
};

type ClienteContaPdv = {id:number;vendaId:number|null;criadoEm:string;vendaCriadaEm?:string|null;valorOriginal:number;valorPago:number;saldo:number;itens?:{id:number;descricao:string;quantidade:number;precoUnitario:number;subtotal:number}[]};
type ClienteRecebimentoPdv={id:number;valor:number;formaPagamento:string;recebidoEm:string;observacao?:string};
function dataHoraCliente(data:string){
  const d=new Date(data.includes('T')?data.replace(/(T\d{2}:\d{2}:\d{2})$/,'$1Z'):data.replace(' ','T')+'Z');
  return Number.isNaN(d.getTime())?data:d.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'});
}
type FormaPagamento =
  | "PIX"
  | "DINHEIRO"
  | "CARTAO_DEBITO"
  | "CARTAO_CREDITO"
  | "A_PRAZO" | "DEBITO_LARANJA" | "DEBITO_AMARELA" | "CREDITO_AMARELA" | "VALE_ALIMENTACAO";

function moeda(valor: number | null | undefined) {
  return Number(valor || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function numero(valor: unknown) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

// A lista fica fora do painel de pagamentos, que tem altura limitada no monitor do caixa.
function SugestoesClientePdv({campo, clientes, buscando, erro, selecionar, fechar}: {
  campo: HTMLInputElement;
  clientes: ClientePrazoPdv[];
  buscando: boolean;
  erro: string;
  selecionar: (cliente: ClientePrazoPdv) => void;
  fechar: () => void;
}) {
  const lista = useRef<HTMLDivElement>(null);
  const [posicao, setPosicao] = useState<{left:number; top?:number; bottom?:number; width:number; maxHeight:number}>({left:0, top:0, width:0, maxHeight:0});
  useLayoutEffect(() => {
    function posicionar() {
      const r = campo.getBoundingClientRect();
      const margem = 8;
      const abaixo = window.innerHeight - r.bottom - margem;
      const acima = r.top - margem;
      const abrirAcima = abaixo < 220 && acima > abaixo;
      const maxHeight = Math.max(0, Math.min(320, abrirAcima ? acima : abaixo));
      setPosicao({left:r.left, ...(abrirAcima ? {bottom: window.innerHeight - r.top + 4} : {top: r.bottom + 4}), width:r.width, maxHeight});
    }
    posicionar();
    window.addEventListener('resize', posicionar);
    window.addEventListener('scroll', posicionar, true);
    return () => {
      window.removeEventListener('resize', posicionar);
      window.removeEventListener('scroll', posicionar, true);
    };
  }, [campo, clientes, buscando, erro]);
  useEffect(() => {
    function cliqueFora(event: PointerEvent) {
      if (event.target instanceof Node && !campo.contains(event.target) && !lista.current?.contains(event.target)) fechar();
    }
    document.addEventListener('pointerdown', cliqueFora, true);
    return () => document.removeEventListener('pointerdown', cliqueFora, true);
  }, [campo, fechar]);
  return createPortal(
    <div ref={lista} className="pos-client-results pos-client-suggestions" style={posicao} aria-label="Sugestões de clientes a prazo">
      {buscando ? <div className="pos-client-search-status" role="status">Buscando clientes...</div>
        : erro ? <div className="pos-client-search-status" role="status">{erro}</div>
        : !clientes.length ? <div className="pos-client-search-status" role="status">Nenhum cliente encontrado.</div>
        : clientes.map(cliente => (
          <button key={cliente.id} type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>selecionar(cliente)}>
            <strong className="pos-credit-name">{cliente.nome}{numero(cliente.creditoBloqueado)>0 && <span className="pos-no-credit-label">NÃO VENDER MAIS FIADO</span>}</strong>
            <small>Em aberto: {moeda(cliente.saldoDevedorGlobal ?? cliente.saldoDevedor)} · Limite: {moeda(cliente.limiteCredito)} · Disponível: {moeda(cliente.limiteDisponivel)}</small>
          </button>
        ))}
    </div>, document.body
  );
}

function fetchAutenticado(input: RequestInfo | URL, init: RequestInit = {}) {
  const token = localStorage.getItem("token");
  const headers = new Headers(init.headers);

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (
    init.body &&
    !(init.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  return apiFetch(input, {
    ...init,
    headers,
  });
}

type PDVProps = {
  podeConsultarHistorico: boolean;
  onLogout?: () => void;
};

export default function PDV({ podeConsultarHistorico, onLogout }: PDVProps) {
  const {lojaAtiva, selecionarLoja} = useLoja();
  const [locais, setLocais] = useState<LocalPdv[]>([]);
  const [mercados, setMercados] = useState<MercadoCaixa[]>([]);
  const [configOperadores, setConfigOperadores] = useState(false);
  const [configSenhaCancelamento,setConfigSenhaCancelamento]=useState(false);
  const [historicoVendasAberto, setHistoricoVendasAberto] = useState(false);
  const [podeConfigurar, setPodeConfigurar] = useState(false);
  const [listaOperadores, setListaOperadores] = useState('');
  const [loginCaixa, setLoginCaixa] = useState<LoginCaixa|null>(null);
  const [loginConfigurado, setLoginConfigurado] = useState('');
  const [operadores, setOperadores] = useState<string[]>([]);
  const [operadorConfirmado, setOperadorConfirmado] = useState(false);
  const [operadorEscolhido, setOperadorEscolhido] = useState('');
  const conferenciaVersao = useRef(0);
  const [movimento, setMovimento] = useState('');
  const [movValor, setMovValor] = useState('');
  const [movMotivo, setMovMotivo] = useState('');
  const [itemPreco, setItemPreco] = useState<ItemCarrinho | null>(null);
  const [novoPreco, setNovoPreco] = useState('');
  const [novoNome,setNovoNome]=useState('');
  const inputNovoPreco = useRef<HTMLInputElement>(null);
  const [salvandoPreco, setSalvandoPreco] = useState(false);
  const [erroPreco, setErroPreco] = useState('');
  const [rapido, setRapido] = useState<ProdutoPdv | null>(null);
  const [rapidoNome, setRapidoNome] = useState('');
  const [consultaEan, setConsultaEan] = useState<'buscando'|'encontrado'|'manual'|'indisponivel'|''>('');
  const [origemEan,setOrigemEan] = useState('');
  const [rapidoVenda, setRapidoVenda] = useState('');
  const [rapidoCusto, setRapidoCusto] = useState('');
  const [salvandoOperacao, setSalvandoOperacao] = useState(false);
  const [erroOperacao, setErroOperacao] = useState('');
  const [pagamentosExtras, setPagamentosExtras] = useState<{forma: FormaPagamento; valor: string}[]>([]);
  const [sessao, setSessao] = useState<SessaoCaixa | null>(null);
  const [contextoCarregado, setContextoCarregado] = useState(false);
  const [fecharAberto, setFecharAberto] = useState(false);
  const [ultimoFechamento, setUltimoFechamento] = useState<SessaoCaixa | null>(null);
  const [localId, setLocalId] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [recebido, setRecebido] = useState("");
  const [activeResult, setActiveResult] = useState(0);
  const paymentFieldset = useRef<HTMLFieldSetElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchVersion = useRef(0);
  const [ean, setEan] = useState("");
  const [filaLeituras, setFilaLeituras] = useState(() => filaVazia<ProdutoPdv>());
  const numeroLeitura = useRef(0);
  const leituraAtual = filaLeituras.pendentes[0];
  const falhaLeitura = filaLeituras.falhas[0];
  const leiturasPendentes = filaLeituras.pendentes.length;
  const leiturasNaoResolvidas = leiturasPendentes > 0 || filaLeituras.falhas.length > 0;
  const leituraEmDialogo = useRef<LeituraPdv<ProdutoPdv> | null>(null);
  const [leitorEmFoco, setLeitorEmFoco] = useState(false);
  const [formaPagamento, setFormaPagamento] = useState<FormaPagamento | null>(null);
  const [itens, setItens] = useState<ItemCarrinho[]>([]);
  const [observacaoVenda, setObservacaoVenda] = useState('');
  const [vendaEmEspera, setVendaEmEspera] = useState<VendaEmEspera<ItemCarrinho>|null>(null);
  const [esperaAberta, setEsperaAberta] = useState(false);
  const [erroEspera, setErroEspera] = useState('');
  const chaveEspera = sessao?.matriz ? chaveVendaEmEspera(sessao.id,sessao.usuarioId,sessao.lojaId) : '';
  useLayoutEffect(()=>{
    setEsperaAberta(false);
    setErroEspera('');
    setVendaEmEspera(null);
    if (!chaveEspera) return;
    try {setVendaEmEspera(lerVendaEmEspera<ItemCarrinho>(sessionStorage,chaveEspera));}
    catch {setErroEspera('Não foi possível acessar a venda em espera neste navegador.');}
  },[chaveEspera]);
  const [clienteBusca, setClienteBusca] = useState("");
  const [clientesPrazo, setClientesPrazo] = useState<ClientePrazoPdv[]>([]);
  const [clienteSelecionado, setClienteSelecionado] =
    useState<ClientePrazoPdv | null>(null);
  const [buscandoClientes, setBuscandoClientes] = useState(false);
  const [buscaClienteAberta, setBuscaClienteAberta] = useState(false);
  const [erroBuscaCliente, setErroBuscaCliente] = useState("");
  const campoBuscaCliente = useRef<HTMLInputElement>(null);
  const buscaClienteAbort = useRef<AbortController | null>(null);
  const [cadastroClienteAberto, setCadastroClienteAberto] = useState(false);
  const [clienteLimite, setClienteLimite] = useState<ClientePrazoPdv|null>(null);
  const [senhaLimite, setSenhaLimite] = useState('');
  const [clienteRecebimento,setClienteRecebimento]=useState<ClientePrazoPdv|null>(null);
  const [clienteHistorico,setClienteHistorico]=useState<ClientePrazoPdv|null>(null);
  const [historicoContas,setHistoricoContas]=useState<ClienteContaPdv[]>([]);
  const [historicoRecebimentos,setHistoricoRecebimentos]=useState<ClienteRecebimentoPdv[]>([]);
  const [carregandoHistoricoCliente,setCarregandoHistoricoCliente]=useState(false);
  const [erroHistoricoCliente,setErroHistoricoCliente]=useState('');
  const historicoClienteVersao=useRef(0);
  const [valorRecebimento,setValorRecebimento]=useState('');
  const [formaRecebimento,setFormaRecebimento]=useState<FormaPagamento|''>('');
  const [observacaoRecebimento,setObservacaoRecebimento]=useState('');
  const [salvandoRecebimento,setSalvandoRecebimento]=useState(false);
  const [erroRecebimento,setErroRecebimento]=useState('');
  const chaveRecebimento=useRef('');
  const travaRecebimento=useRef(false);
  const dadosRecebimentoPendente=useRef<{valor:number;formaPagamento:FormaPagamento;observacao:string}|null>(null);
  const [hortiAberto,setHortiAberto] = useState(false);
  const [hortiEan,setHortiEan] = useState('');
  const [hortiValor,setHortiValor] = useState('');
  const [hortiNome,setHortiNome]=useState('');
  const [hortiEdicao,setHortiEdicao] = useState(false);
  const [hortiSalvando,setHortiSalvando] = useState(false);
  const [hortiErro,setHortiErro] = useState('');
  const inputHorti = useRef<HTMLInputElement>(null);
  const [cadastroCliente, setCadastroCliente] = useState({nome:'',cpf:'',telefone:'',limiteCredito:''});
  const liberacaoAntecipadaLimite = clienteLimite?.limiteAposQuitacao != null;
  const novoLimiteInformado = numero(cadastroCliente.limiteCredito.trim().replace(',','.'));
  const exigeSenhaLimite = Boolean(clienteLimite && (liberacaoAntecipadaLimite || novoLimiteInformado > numero(clienteLimite.limiteCredito)));
  const [salvandoCliente, setSalvandoCliente] = useState(false);
  const [erroCliente, setErroCliente] = useState('');
  const buscaClienteVersao = useRef(0);
  const [carregando, setCarregando] = useState(false);
  const [finalizando, setFinalizando] = useState(false);
  const [erro, setErro] = useState("");
  const [mensagem, setMensagem] = useState("");
  const [resultadosBusca, setResultadosBusca] = useState<ProdutoPdv[]>([]);
  const [pesquisandoNome, setPesquisandoNome] = useState(false);
  const inputEan = useRef<HTMLInputElement | null>(null);
  const pausaLeitorAtalho=useRef(false);
  const scanner = useRef<HTMLFormElement>(null);
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false,
  );

  const [compactarCarrinho,setCompactarCarrinho] = useState(()=>typeof window !== "undefined" && window.innerWidth>900);
  const [listaCarrinho,setListaCarrinho] = useState<HTMLDivElement|null>(null);
  const [capacidadeCarrinho,setCapacidadeCarrinho] = useState(6);
  const [paginaCarrinho,setPaginaCarrinho] = useState(1);

  useEffect(() => {
    const atualizarMobile = () => {
      setMobile(window.innerWidth <= 900);
      setCompactarCarrinho(window.innerWidth > 900);
    };
    atualizarMobile();
    window.addEventListener("resize", atualizarMobile);
    return () => window.removeEventListener("resize", atualizarMobile);
  }, []);

  // Mede a área real do carrinho: todas as linhas que cabem ficam na tela
  // e compras maiores são paginadas, sem ocultar itens em uma barra de rolagem.
  useEffect(()=>{
    if(!compactarCarrinho || !listaCarrinho)return;
    const medir=()=>{
      const alturaLinha=Number.parseFloat(getComputedStyle(listaCarrinho).getPropertyValue('--pos-cart-row-height'))||44;
      if(listaCarrinho.clientHeight>0) setCapacidadeCarrinho(Math.max(1,Math.floor(listaCarrinho.clientHeight/alturaLinha)));
    };
    medir();
    const observer = new ResizeObserver(medir);
    observer.observe(listaCarrinho);
    return ()=>observer.disconnect();
  },[compactarCarrinho,listaCarrinho]);

  const paginasCarrinho=compactarCarrinho ? Math.max(1,Math.ceil(itens.length/capacidadeCarrinho)) : 1;
  const paginaVisivelCarrinho=Math.min(paginaCarrinho,paginasCarrinho);
  const inicioCarrinho=compactarCarrinho?(paginaVisivelCarrinho-1)*capacidadeCarrinho:0;
  const itensVisiveisCarrinho=compactarCarrinho?itens.slice(inicioCarrinho,inicioCarrinho+capacidadeCarrinho):itens;

  const localSelecionado = useMemo(
    () => locais.find((local) => String(local.id) === String(localId)) || null,
    [locais, localId],
  );

  const lojaId = useMemo(
    () => numero(localSelecionado?.lojaId ?? localSelecionado?.loja_id),
    [localSelecionado],
  );

  const total = useMemo(
    () =>
      itens.reduce(
        (soma, item) => soma + item.precoUnitario * item.quantidade,
        0,
      ),
    [itens],
  );

  const pagamento = calcularPagamentoPdv(total, formaPagamento, pagamentosExtras);
  const valorPrazo = pagamento.pagamentos.find(p=>p.forma==='A_PRAZO')?.valor ?? 0;
  const temPrazo = valorPrazo > 0;
  const selecionouPrazo = formaPagamento==='A_PRAZO' || pagamentosExtras.some(p=>p.forma==='A_PRAZO');

  const quantidadeTotal = useMemo(
    () => itens.reduce((soma, item) => soma + item.quantidade, 0),
    [itens],
  );

  useEffect(() => {
    carregarLocais();
  }, []);

  const leitorDisponivel = Boolean(
    contextoCarregado && sessao && localId && !finalizando &&
    (!sessao.matriz || (operadorConfirmado && !sessao.caixaAnterior && !sessao.legado && !sessao.conferenciaPendente)) &&
    !esperaAberta && !historicoVendasAberto && !configOperadores && !configSenhaCancelamento && !fecharAberto && !movimento && !rapido && !itemPreco && !cadastroClienteAberto && !clienteLimite && !clienteRecebimento && !clienteHistorico && !hortiAberto && !(mobile && checkoutOpen)
  );

  // O leitor USB simula um teclado. O campo é o foco padrão da tela, inclusive
  // em janelas estreitas e ao retomar o app instalado. Outros campos só ficam
  // com o foco enquanto o operador os estiver preenchendo deliberadamente.
  const receberPrimeiroCaractere = useEffectEvent((caractere: string) => {
    flushSync(() => alterarPesquisa(caractere));
  });

  useLayoutEffect(() => {
    if (!leitorDisponivel) {
      setLeitorEmFoco(false);
      return;
    }
    return instalarFocoLeitor({
      obterInput: () => inputEan.current,
      obterPagamentos: () => paymentFieldset.current,
      pausaLeitorAtalho,
      informarFoco: setLeitorEmFoco,
      receberCaractere: caractere => receberPrimeiroCaractere(caractere),
    });
  }, [leitorDisponivel, localId]);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => { if (!scanner.current?.contains(event.target as Node)) fecharSugestoes(); };
    document.addEventListener('pointerdown', dismiss);
    return () => { document.removeEventListener('pointerdown', dismiss); searchVersion.current++; if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, []);
  function fecharSugestoes() { searchVersion.current++; if (searchTimer.current) clearTimeout(searchTimer.current); setResultadosBusca([]); setPesquisandoNome(false); }

  async function carregarLocais() {
    setCarregando(true); setErro('');
    try {
      const dados = await caixaRequest('/contexto');
      const lojas: MercadoCaixa[] = Array.isArray(dados.lojas) ? dados.lojas : [];
      setMercados(lojas); setLoginCaixa(dados.loginCaixa || null); setOperadores(dados.operadores || []); setPodeConfigurar(Boolean(dados.podeConfigurarOperadores)); setOperadorConfirmado(false);
      aplicarSessao(dados.sessao || null, lojas);
    } catch (error) { setErro(error instanceof Error ? error.message : 'Não foi possível consultar seu caixa.'); }
    finally { setCarregando(false); setContextoCarregado(true); }
  }
  function aplicarSessao(session: SessaoCaixa | null, lojas = mercados) {
    setSessao(session);
    if (!session) { setLocais([]); setLocalId(''); return; }
    const loja = lojas.find(item => item.id === session.lojaId);
    setLocais((loja?.locais || [{id: session.localId, nome: session.localNome}]).map(local => ({id: local.id, lojaId: session.lojaId, lojaNome: session.lojaNome, localNome: local.nome})));
    setLocalId(String(session.localId));
    setErro(''); setMensagem('');
  }
  function verHistorico() {
    if (window.location.pathname.toLowerCase().startsWith('/pdv')) window.location.assign('/#Hist%C3%B3rico%20do%20caixa');
    else window.location.hash = encodeURIComponent('Histórico do caixa');
  }

  function adicionarProdutoAoCarrinho(produto: ProdutoPdv) {
    if (sessao?.matriz && produto.precoVariavel) { abrirHorti(produto.ean); return; }
    if (sessao?.matriz && numero(produto.precoVenda ?? produto.preco_venda) <= 0) {
      setRapido(produto); setRapidoNome(produto.nome); setRapidoVenda(''); setRapidoCusto(''); setErroOperacao(''); fecharSugestoes(); return;
    }
    const disponivel = numero(
      produto.quantidadeDisponivel ?? produto.quantidade_disponivel,
    );
    const preco = numero(produto.precoVenda ?? produto.preco_venda);

    setItens((atuais) => {
      const existente = atuais.find((item) => item.produtoId === produto.id);

      if (existente) {
        return colocarItemNoTopo(atuais, {
          ...existente,
          quantidade: existente.quantidade + 1,
          quantidadeDisponivel: disponivel,
          precoUnitario: preco,
          ajustePrecoId: existente.precoUnitario === preco ? existente.ajustePrecoId : undefined,
        });
      }

      return colocarItemNoTopo(atuais, {
          produtoId: produto.id,
          ean: produto.ean,
          nome: produto.nome,
          marca: produto.marca || "",
          foto: produto.foto || null,
          unidadeMedida: produto.unidadeMedida ?? produto.unidade_medida ?? "",
          precoUnitario: preco,
          quantidadeDisponivel: disponivel,
          quantidade: 1,
      });
    });
    setPaginaCarrinho(1);
  }

  async function pesquisarPorNome(termo: string) {
    const version = searchVersion.current;
    if (!localSelecionado || !lojaId || termo.trim().length < 2) {
      setResultadosBusca([]);
      return;
    }

    setPesquisandoNome(true);
    setErro("");

    try {
      const resposta = await fetchAutenticado(
        `${API}/vendas/pdv/pesquisar?q=${encodeURIComponent(
          termo.trim(),
        )}&lojaId=${lojaId}&localId=${localSelecionado.id}`,
      );
      const dados = await resposta.json();

      if (!resposta.ok || !dados.sucesso) {
        throw new Error(
          dados.erro || "Não foi possível pesquisar os produtos.",
        );
      }

      if (version !== searchVersion.current) return;
      setResultadosBusca(Array.isArray(dados.produtos) ? dados.produtos : []);
    } catch (error: any) {
      if (version !== searchVersion.current) return;
      setResultadosBusca([]);
      setErro(error?.message || "Não foi possível pesquisar os produtos.");
    } finally {
      if (version === searchVersion.current) setPesquisandoNome(false);
    }
  }

  function alterarPesquisa(valor: string) {
    setEan(valor);
    setResultadosBusca([]);
    searchVersion.current++;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setPesquisandoNome(false);
    setActiveResult(0);
    setMensagem("");

    const texto = valor.trim();

    if (!texto) {
      setResultadosBusca([]);
      return;
    }

    // Sugestões discretas para nomes e prefixos de código; o leitor continua usando Enter.
    if (texto.length >= 2) {
      searchTimer.current = setTimeout(() => void pesquisarPorNome(texto), 250);
    } else {
      setResultadosBusca([]);
    }
  }

  function registrarLeitura(codigo: string, produto?: ProdutoPdv) {
    if (!leitorDisponivel || !localSelecionado || !lojaId || !codigo.trim()) return;
    const leitura = {id: ++numeroLeitura.current, codigo: produto?.ean || codigo.trim(), produto: produto?.ean ? undefined : produto};
    // Consumir o código imediatamente: a próxima leitura começa em campo vazio,
    // mesmo enquanto a consulta anterior ainda está na rede.
    flushSync(() => {
      alterarPesquisa('');
      setFilaLeituras(fila => enfileirarLeitura(fila, leitura));
    });
    inputEan.current?.focus({preventScroll:true});
  }

  function buscarProduto(event?: FormEvent) {
    event?.preventDefault();
    const codigo = (inputEan.current?.value ?? ean).trim();
    if (!codigo) { inputEan.current?.focus({preventScroll:true}); return; }
    if ((!/^\d+$/.test(codigo) || codigo.length < 8) && resultadosBusca.length > 0) {
      const produto = resultadosBusca[activeResult] || resultadosBusca[0];
      registrarLeitura(codigo, produto);
      return;
    }
    registrarLeitura(codigo);
  }

  const aplicarLeitura = useEffectEvent((leitura: LeituraPdv<ProdutoPdv>, produto: ProdutoPdv) => {
    // Produtos que exigem cadastro/valor pausam a fila até o operador concluir
    // ou cancelar explicitamente. O código seguinte permanece intacto.
    if (sessao?.matriz && (produto.precoVariavel || numero(produto.precoVenda ?? produto.preco_venda) <= 0)) {
      leituraEmDialogo.current = leitura;
    }
    adicionarProdutoAoCarrinho(produto);
    setFilaLeituras(fila => concluirLeitura(fila, leitura.id));
  });

  useEffect(() => {
    if (!leitorDisponivel || !leituraAtual || !localSelecionado || !lojaId) return;
    return iniciarConsultaLeitura(
      leituraAtual,
      async (codigo, signal) => {
        const resposta = await fetchAutenticado(
          `${API}/vendas/pdv/produto/${encodeURIComponent(codigo)}?lojaId=${lojaId}&localId=${localSelecionado.id}`,
          {signal},
        );
        const dados = await resposta.json();
        if (!resposta.ok || !dados.sucesso || !dados.produto) throw new Error(dados.erro || 'Produto não encontrado.');
        return dados.produto as ProdutoPdv;
      },
      (leitura, produto) => aplicarLeitura(leitura, produto),
      (leitura, mensagem) => setFilaLeituras(fila => concluirLeitura(fila, leitura.id, mensagem)),
    );
  }, [leitorDisponivel, leituraAtual, lojaId, localSelecionado]);

  function cancelarProdutoPendente() {
    const leitura = leituraEmDialogo.current;
    if (!leitura) return;
    leituraEmDialogo.current = null;
    setFilaLeituras(fila => ({...fila, falhas: [...fila.falhas, {leitura, mensagem: 'Cadastro ou valor não informado. Repita ou descarte esta leitura.'}]}));
  }


  async function pesquisarClientesPrazo(termo: string) {
    const versao = ++buscaClienteVersao.current;
    const q = termo.trim();
    setClienteBusca(termo);
    setClienteSelecionado(null);
    setBuscaClienteAberta(Boolean(q));
    setErroBuscaCliente("");
    setClientesPrazo([]);
    buscaClienteAbort.current?.abort();
    if (!q) {
      setBuscandoClientes(false);
      return;
    }
    const controller = new AbortController();
    buscaClienteAbort.current = controller;
    setBuscandoClientes(true);
    try {
      // Aguarda brevemente a digitação e descarta resultados de pesquisas antigas.
      await new Promise(resolve => setTimeout(resolve, 140));
      if (controller.signal.aborted || versao !== buscaClienteVersao.current) return;
      const resposta = await fetchAutenticado(
        `${API}/clientes-prazo?q=${encodeURIComponent(q)}`,
        { headers: {"X-Loja-Id": String(sessao?.lojaId || lojaId)}, signal: controller.signal },
      );
      const dados = await resposta.json();
      if (!resposta.ok || !dados.sucesso)
        throw new Error(dados.erro || "Não foi possível buscar os clientes.");
      if (versao !== buscaClienteVersao.current) return;
      setClientesPrazo(Array.isArray(dados.clientes) ? ordenarClientesBuscaPdv<ClientePrazoPdv>(dados.clientes, q) : []);
    } catch (error: any) {
      if (versao !== buscaClienteVersao.current) return;
      setClientesPrazo([]);
      setErroBuscaCliente(error?.message || "Não foi possível buscar os clientes.");
    } finally {
      if (versao === buscaClienteVersao.current) setBuscandoClientes(false);
    }
  }

  function selecionarClientePrazo(cliente: ClientePrazoPdv) {
    buscaClienteVersao.current++;
    buscaClienteAbort.current?.abort();
    setBuscaClienteAberta(false);
    setBuscandoClientes(false);
    setClienteSelecionado(cliente);
    setClienteBusca(cliente.nome);
    setClientesPrazo([]);
    setErro("");
    // O cliente foi selecionado: não é mais necessário permanecer na busca de nomes.
    window.setTimeout(()=>{if(!document.querySelector('dialog[open]'))inputEan.current?.focus({preventScroll:true});},0);
  }

  async function abrirHistoricoCliente(cliente:ClientePrazoPdv){
    const versao=++historicoClienteVersao.current;
    setClienteHistorico(cliente);setHistoricoContas([]);setHistoricoRecebimentos([]);setErroHistoricoCliente('');setCarregandoHistoricoCliente(true);
    try {
      const resposta=await fetchAutenticado(`${API}/clientes-prazo/${cliente.id}`,{headers:{"X-Loja-Id":String(sessao?.lojaId || lojaId)}});
      const dados=await resposta.json();
      if(!resposta.ok||!dados.sucesso)throw new Error(dados.erro||'Não foi possível carregar o histórico.');
      if(versao!==historicoClienteVersao.current)return;
      setClienteHistorico(dados.cliente);setHistoricoContas(dados.contas||[]);setHistoricoRecebimentos(dados.recebimentos||[]);
      if(clienteSelecionado?.id===cliente.id)setClienteSelecionado(dados.cliente);
    }catch(e:any){if(versao===historicoClienteVersao.current)setErroHistoricoCliente(e.message||'Falha ao consultar histórico.');}
    finally{if(versao===historicoClienteVersao.current)setCarregandoHistoricoCliente(false);}
  }
  function fecharHistoricoCliente(){historicoClienteVersao.current++;setClienteHistorico(null);}
  function abrirRecebimentoCliente(cliente:ClientePrazoPdv) {
    if(!sessao?.matriz || sessao.conferenciaPendente || finalizando || numero(cliente.saldoDevedor)<=0 || travaRecebimento.current)return;
    setClienteRecebimento(cliente);
    setValorRecebimento(numero(cliente.saldoDevedor).toFixed(2).replace('.',','));
    setFormaRecebimento('');setObservacaoRecebimento('');setErroRecebimento('');
    chaveRecebimento.current=crypto.randomUUID();dadosRecebimentoPendente.current=null;
  }
  function fecharRecebimentoCliente(){
    if(travaRecebimento.current)return;
    if(dadosRecebimentoPendente.current&&!window.confirm('O status do pagamento ainda não foi confirmado. Confira o histórico antes de lançar novamente. Deseja fechar?'))return;
    setClienteRecebimento(null);dadosRecebimentoPendente.current=null;
  }
  async function salvarRecebimentoCliente(event:FormEvent){
    event.preventDefault();
    if(!clienteRecebimento || !sessao?.matriz || sessao.conferenciaPendente || travaRecebimento.current)return;
    const texto=valorRecebimento.trim();
    const valor=/^\d+(?:[.,]\d{1,2})?$/.test(texto)?Number(texto.replace(',','.')):NaN;
    if(!Number.isFinite(valor)||valor<=0||valor>numero(clienteRecebimento.saldoDevedor)+.001||!formaRecebimento){setErroRecebimento('Informe um valor entre R$ 0,01 e o saldo em aberto e escolha a forma de pagamento.');return;}
    const pendente=dadosRecebimentoPendente.current;
    if(pendente&&(pendente.valor!==valor||pendente.formaPagamento!==formaRecebimento||pendente.observacao!==observacaoRecebimento)){setErroRecebimento('Um envio anterior ainda precisa ser confirmado. Repita com o mesmo valor e forma, ou confira o histórico antes de reabrir.');return;}
    if(!pendente&&!window.confirm('Confirma o recebimento de '+moeda(valor)+' de '+clienteRecebimento.nome+'? Registre apenas se o pagamento já foi efetivamente recebido.'))return;
    travaRecebimento.current=true;setSalvandoRecebimento(true);setErroRecebimento('');
    dadosRecebimentoPendente.current={valor,formaPagamento:formaRecebimento,observacao:observacaoRecebimento};
    try{
      const resposta=await fetchAutenticado(`${API}/vendas/pdv/clientes-prazo/${clienteRecebimento.id}/recebimentos`,{method:'POST',body:JSON.stringify({valor,formaPagamento:formaRecebimento,observacao:observacaoRecebimento,chaveRecebimento:chaveRecebimento.current,saldoEsperado:numero(clienteRecebimento.saldoDevedor),operador:sessao.operador,lojaId:sessao.lojaId,localId:sessao.localId})});
      const dados=await resposta.json();
      if(!resposta.ok||!dados.sucesso){if(resposta.status>=400&&resposta.status<500)dadosRecebimentoPendente.current=null;throw new Error(dados.erro||'Não foi possível confirmar o recebimento.');}
      dadosRecebimentoPendente.current=null;selecionarClientePrazo(dados.cliente);setClienteRecebimento(null);
      setMensagem('Pagamento recebido: '+moeda(dados.valorRecebido)+' · Saldo em aberto: '+moeda(dados.cliente.saldoDevedor));
    }catch(e:any){setErroRecebimento((e.message||'Falha no recebimento.')+(dadosRecebimentoPendente.current?' Confira o pagamento ou repita o mesmo envio; o sistema não duplicará o lançamento.':''));}
    finally{travaRecebimento.current=false;setSalvandoRecebimento(false);}
  }

  function abrirHorti(codigo='',editar=false) {
    if (!sessao?.matriz || sessao.conferenciaPendente || finalizando) return;
    fecharSugestoes();
    setHortiNome('');setHortiEan(codigo); setHortiValor(editar ? (itens.find(i=>i.ean===codigo)?.precoUnitario||0).toFixed(2) : '');
    setHortiEdicao(editar); setHortiErro(''); setHortiAberto(true);
  }
  useEffect(()=>{
    if (!hortiAberto || !hortiEan || hortiEan==='OUTROS') return;
    const timer=window.setTimeout(()=>{inputHorti.current?.focus(); inputHorti.current?.select();},0);
    return ()=>window.clearTimeout(timer);
  },[hortiAberto,hortiEan]);

  async function salvarHorti(event:FormEvent) {
    event.preventDefault();
    if (!sessao?.matriz || sessao.conferenciaPendente || hortiSalvando || finalizando) return;
    const valor=numero(hortiValor);
    if (!(HORTIFRUTI.some(p=>p.ean===hortiEan) || /^992\d{16}$/.test(hortiEan) || (hortiEan==='OUTROS' && hortiNome.trim().length>=2)) || valor<.01 || valor>999999999.99 || Math.abs(valor*100-Math.round(valor*100))>.0001) {setHortiErro('Escolha o produto e informe o valor total.');return;}
    setHortiSalvando(true);setHortiErro('');
    try {
      const resposta=await fetchAutenticado(`${API}/vendas/pdv/hortifruti`,{method:'POST',body:JSON.stringify({ean:hortiEan,nome:hortiNome,operador:sessao.operador,lojaId,localId:sessao.localId})});
      const dados=await resposta.json();
      if (!resposta.ok || !dados.sucesso) throw new Error(dados.erro || 'Não foi possível adicionar o hortifruti.');
      const produto=dados.produto as ProdutoPdv;
      setItens(atuais=>{
        const existente=atuais.find(i=>i.produtoId===produto.id);
        const total=Math.round(((hortiEdicao ? 0 : existente?.precoUnitario || 0)+valor)*100)/100;
        if (existente) {
          const atualizado = {...existente,precoUnitario:total,quantidade:1,precoVariavel:true};
          return hortiEdicao ? atuais.map(i=>i.produtoId===produto.id ? atualizado:i) : colocarItemNoTopo(atuais,atualizado);
        }
        return colocarItemNoTopo(atuais,{produtoId:produto.id,ean:produto.ean,nome:produto.nome,marca:'',unidadeMedida:'',precoUnitario:total,precoVariavel:true,quantidade:1,quantidadeDisponivel:0});
      });
      if (!hortiEdicao) setPaginaCarrinho(1);
      leituraEmDialogo.current=null;setHortiAberto(false);setRecebido('');setPagamentosExtras([]);setErro('');
    } catch(e:any) { setHortiErro(e.message||'Não foi possível adicionar o hortifruti.'); }
    finally {setHortiSalvando(false);}
  }
  function abrirCadastroCliente() {
    if (!sessao?.matriz || !podeCadastrarCliente(sessao.operador) || sessao.conferenciaPendente || finalizando) return;
    setClienteLimite(null);
    setSenhaLimite('');
    setCadastroCliente({nome:'',cpf:'',telefone:'',limiteCredito:''});
    setErroCliente('');
    setCadastroClienteAberto(true);
  }

  function abrirLimiteCliente(cliente: ClientePrazoPdv) {
    if (!sessao?.matriz || !podeCadastrarCliente(sessao.operador) || sessao.conferenciaPendente || finalizando) return;
    if (motivoLimiteIndisponivelPdv(true,sessao.operador,cliente)) return;
    setClienteLimite(cliente);
    setSenhaLimite('');
    setCadastroCliente({nome:cliente.nome,cpf:cliente.cpf||'',telefone:cliente.telefone||'',limiteCredito:Number(cliente.limiteCredito||0).toFixed(2).replace('.',',')});
    setErroCliente('');
    setCadastroClienteAberto(true);
  }

  async function salvarClientePrazo(event: FormEvent) {
    event.preventDefault();
    if (!sessao?.matriz || !podeCadastrarCliente(sessao.operador) || sessao.conferenciaPendente || salvandoCliente || finalizando) return;
    const textoLimite=cadastroCliente.limiteCredito.trim();
    const limiteCredito=!textoLimite && !clienteLimite ? 0 : /^\d+(?:[.,]\d{1,2})?$/.test(textoLimite) ? Number(textoLimite.replace(',','.')) : NaN;
    if (!Number.isFinite(limiteCredito) || limiteCredito<0 || limiteCredito>999999999.99 || Math.abs(limiteCredito*100-Math.round(limiteCredito*100))>0.0001) {setErroCliente('Informe um limite válido, maior ou igual a zero.');return;}
    if (liberacaoAntecipadaLimite && limiteCredito<=0) {setErroCliente('Informe um limite maior que zero para liberar antecipadamente.');return;}
    if (exigeSenhaLimite && !/^[0-9]{4}$/.test(senhaLimite)) {setErroCliente('Informe a senha de autorização de 4 dígitos.');return;}
    setSalvandoCliente(true);
    setErroCliente('');
    try {
      const rota = clienteLimite ? `${API}/vendas/pdv/clientes-prazo/${clienteLimite.id}/limite` : `${API}/vendas/pdv/clientes-prazo`;
      const resposta = await fetchAutenticado(rota,{
        method:clienteLimite?'PATCH':'POST', body:JSON.stringify({...(!clienteLimite ? cadastroCliente : {limiteAnterior:numero(clienteLimite.limiteCredito),...(exigeSenhaLimite?{senha:senhaLimite}:{})}),limiteCredito,operador:sessao.operador,lojaId,localId:sessao.localId})
      });
      const dados = await resposta.json();
      if (!resposta.ok || !dados.sucesso) throw new Error(dados.erro || 'Não foi possível salvar o cadastro ou limite.');
      selecionarClientePrazo(dados.cliente);
      setMensagem(clienteLimite ? 'Limite atualizado com sucesso: '+moeda(dados.cliente.limiteCredito) : 'Cliente cadastrado · Limite: '+moeda(dados.cliente.limiteCredito));
      setCadastroClienteAberto(false);
      setClienteLimite(null);
    } catch (e:any) {
      setErroCliente(e.message || 'Não foi possível salvar o cadastro ou limite.');
    } finally { setSenhaLimite(''); setSalvandoCliente(false); }
  }

  useEffect(() => {
    if (!itemPreco) return;
    const timer = window.setTimeout(()=>{inputNovoPreco.current?.focus(); inputNovoPreco.current?.select();},0);
    return ()=>window.clearTimeout(timer);
  },[itemPreco]);
  function abrirAjustePreco(item: ItemCarrinho) {
    if (!sessao?.matriz || finalizando || sessao.conferenciaPendente) return;
    fecharSugestoes();
    setItemPreco(item);
    setNovoPreco(item.precoUnitario.toFixed(2));
    setNovoNome(item.nome);
    setErroPreco('');
  }
  function cancelarAjustePreco() {
    if (salvandoPreco) return;
    setItemPreco(null);
    setErroPreco('');
  }
  async function salvarAjustePreco(event: FormEvent) {
    event.preventDefault();
    if (!sessao?.matriz || !itemPreco || finalizando || salvandoPreco || sessao.conferenciaPendente) return;
    const precoAnterior = itemPreco.precoUnitario;
    const preco = Number(novoPreco);
    if (!Number.isFinite(preco) || preco < 0.01 || preco > 999999999.99 || Math.abs(preco * 100 - Math.round(preco * 100)) > 0.0001) {
      setErroPreco('Informe um preço positivo, com até duas casas decimais.'); return;
    }
    const ajustado = Math.round(preco*100)/100;
    if (!novoNome.trim()) {setErroPreco('Informe o nome do produto.');return;}
    if (ajustado === precoAnterior && novoNome.trim()===itemPreco.nome) {cancelarAjustePreco();return;}
    setSalvandoPreco(true); setErroPreco('');
    try {
      const resposta = await fetchAutenticado(`${API}/vendas/pdv/ajustar-preco`,{method:'POST',body:JSON.stringify({produtoId:itemPreco.produtoId,precoAnterior,novoPreco:ajustado,nome:novoNome,nomeAnterior:itemPreco.nome,operador:sessao.operador,lojaId,localId:sessao.localId})});
      const dados=await resposta.json();
      if (!resposta.ok || !dados.sucesso) throw new Error(dados.erro || 'Não foi possível salvar o preço.');
      setItens(atuais=>atuais.map(item=>item.produtoId!==itemPreco.produtoId ? item : {...item,nome:dados.produto.nome,precoUnitario:numero(dados.produto.precoVenda),ajustePrecoId:dados.ajustePrecoId??item.ajustePrecoId}));
      setRecebido('');
      if (pagamentosExtras.length) setPagamentosExtras([]);
      setMensagem(pagamentosExtras.length ? 'Produto atualizado. Informe novamente o pagamento misto.' : 'Produto atualizado.');
      setErro('');setItemPreco(null);
    } catch(error) {setErroPreco(error instanceof Error ? error.message : 'Não foi possível salvar o preço.');}
    finally {setSalvandoPreco(false);}
  }
  function resetarPagamentoAoEsvaziar(produtoId: number) {
    if (itens.length!==1 || itens[0].produtoId!==produtoId) return;
    setFormaPagamento(null);setPagamentosExtras([]);setRecebido('');
    buscaClienteVersao.current++;buscaClienteAbort.current?.abort();
    setBuscaClienteAberta(false);setBuscandoClientes(false);setClienteBusca('');setClientesPrazo([]);setClienteSelecionado(null);
  }
  function alterarQuantidade(produtoId: number, novaQuantidade: number) {
    setErro("");
    if (novaQuantidade<=0) resetarPagamentoAoEsvaziar(produtoId);

    setItens((atuais) =>
      atuais.flatMap((item) => {
        if (item.produtoId !== produtoId) {
          return [item];
        }

        if (novaQuantidade <= 0) {
          return [];
        }

        return [
          {
            ...item,
            quantidade: novaQuantidade,
          },
        ];
      }),
    );

    window.setTimeout(() => inputEan.current?.focus(), 0);
  }

  function removerItem(produtoId: number) {
    resetarPagamentoAoEsvaziar(produtoId);
    setItens((atuais) => atuais.filter((item) => item.produtoId !== produtoId));
    setErro("");
    window.setTimeout(() => inputEan.current?.focus(), 0);
  }

  function limparVenda() {
    leituraEmDialogo.current = null;
    setFilaLeituras(filaVazia<ProdutoPdv>());
    searchVersion.current++;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setRecebido("");
    setItemPreco(null);
    setPagamentosExtras([]);
    setItens([]); setPaginaCarrinho(1);
    setObservacaoVenda('');
    setEan("");
    setFormaPagamento(null);
    buscaClienteVersao.current++;
    buscaClienteAbort.current?.abort();
    setBuscaClienteAberta(false);
    setBuscandoClientes(false);
    setClienteBusca("");
    setClientesPrazo([]);
    setClienteSelecionado(null);
    setCheckoutOpen(false);
    setErro("");
    setMensagem("");
    setResultadosBusca([]);
    setPesquisandoNome(false);
    window.setTimeout(() => inputEan.current?.focus(), 0);
  }

  const podeSuspender = Boolean(leitorDisponivel && itens.length && !leiturasNaoResolvidas && !ean.trim() && !vendaEmEspera && !erroEspera);
  const podeRetomar = Boolean(sessao?.matriz && operadorConfirmado && !sessao.caixaAnterior && !sessao.legado && !sessao.conferenciaPendente && !finalizando && !itens.length && !leiturasNaoResolvidas && !ean.trim() && !rapido && !hortiAberto && !itemPreco);
  function suspenderVenda() {
    if (!podeSuspender || !chaveEspera || !sessao) return;
    if (recebido.trim() || pagamentosExtras.some(p=>p.valor.trim())) {
      setErro('Não suspenda uma venda com valores de pagamento preenchidos. Confira o recebimento primeiro.');return;
    }
    if (!window.confirm('Colocar esta venda em espera? Faça isso somente antes de receber qualquer pagamento. Os produtos e a observação serão guardados; ao retomar, escolha novamente o pagamento e o cliente.')) return;
    const venda: VendaEmEspera<ItemCarrinho> = {itens, observacao:observacaoVenda, operador:sessao.operador||'', aguardandoDesde:new Date().toISOString()};
    try {
      guardarVendaEmEspera(sessionStorage,chaveEspera,venda);
      limparVenda();
      setVendaEmEspera(venda);
      setMensagem('Venda em espera. Pode atender o próximo cliente.');
    } catch(e) {setErro(e instanceof Error?e.message:'Não foi possível guardar a venda. Os itens continuam aqui.');}
  }
  function retomarVenda() {
    if (!podeRetomar || !chaveEspera || !vendaEmEspera) return;
    try {
      const venda = retirarVendaEmEspera<ItemCarrinho>(sessionStorage,chaveEspera);
      if (!venda) {setErroEspera('A venda em espera não foi localizada.');return;}
      limparVenda();
      setItens(venda.itens);setObservacaoVenda(venda.observacao);
      setVendaEmEspera(null);setEsperaAberta(false);
      setMensagem('Venda retomada. Confira os produtos e escolha o pagamento.');
    } catch(e) {setErroEspera(e instanceof Error?e.message:'Não foi possível retomar a venda.');}
  }
  function descartarVendaEmEspera() {
    if (!chaveEspera || !vendaEmEspera || finalizando || !window.confirm('Cancelar definitivamente a venda em espera? Nenhuma venda ou pagamento será registrado.')) return;
    try {
      retirarVendaEmEspera<ItemCarrinho>(sessionStorage,chaveEspera);
      setVendaEmEspera(null);setEsperaAberta(false);setErroEspera('');
      setMensagem('Venda em espera cancelada.');
    } catch(e) {setErroEspera(e instanceof Error?e.message:'Não foi possível cancelar a venda.');}
  }

  async function finalizarVenda() {
    if (finalizando) return;
    if (leiturasNaoResolvidas || ean.trim()) {setErro('Conclua as leituras pendentes antes de finalizar a venda.');return;}
    if (sessao?.matriz && (!operadorConfirmado || sessao.caixaAnterior || sessao.legado || sessao.conferenciaPendente)) { setErro('Confirme o operador e a data do caixa.'); return; }
    if (!sessao) { setErro('Abra seu caixa antes de registrar a venda.'); return; }
    if (pagamento.erro) { setErro(pagamento.erro); return; }
    if (pagamento.dinheiro > 0 && recebido !== "" && Math.round(numero(recebido)*100) < Math.round(pagamento.dinheiro*100)) {
      setErro("O valor recebido em dinheiro é menor que a parte da venda em dinheiro.");
      return;
    }
    if (!localSelecionado || !lojaId) {
      setErro("Selecione a unidade/local do PDV.");
      return;
    }

    if (itens.length === 0) {
      setErro("Adicione pelo menos um produto à venda.");
      return;
    }


    let autorizarExcessoCredito=false;
    if (temPrazo) {
      if (!clienteSelecionado) {
        setErro("Selecione um cliente cadastrado para a venda A PRAZO.");
        return;
      }
      if (numero(clienteSelecionado.creditoBloqueado) || clienteSelecionado.limiteAposQuitacao != null) {setErro("Cliente bloqueado para compras a prazo.");return;}
      const limite = numero(clienteSelecionado.limiteCredito);
      const saldo = numero(clienteSelecionado.saldoDevedor);
      const disponivel = clienteSelecionado.limiteDisponivel != null ? numero(clienteSelecionado.limiteDisponivel) : Math.max(0, limite - saldo);
      if (limite <= 0 || valorPrazo > disponivel + 0.009) {
        if (!sessao.matriz || !podeCadastrarCliente(sessao.operador)) {
          setErro(limite<=0 ? "Cliente BLOQUEADO: limite de crédito não definido." : `Crédito insuficiente. Disponível: ${moeda(disponivel)}.`);
          return;
        }
        if (!window.confirm(`AUTORIZAR VENDA ACIMA DO LIMITE?\nCliente: ${clienteSelecionado.nome}\nLimite: ${moeda(limite)}\nEm aberto: ${moeda(clienteSelecionado.saldoDevedorGlobal ?? saldo)}\nDisponível: ${moeda(disponivel)}\nVenda: ${moeda(total)}\nParcela a prazo: ${moeda(valorPrazo)}\n\nA autorização será registrada em seu nome.`)) return;
        autorizarExcessoCredito=true;
      }
    }

    setFinalizando(true);
    setErro("");
    setMensagem("");

    try {
      const resposta = await fetchAutenticado(`${API}/vendas`, {
        method: "POST",
        body: JSON.stringify({
          lojaId,
          operador: sessao.operador,
          observacao: observacaoVenda.trim() || undefined,
          autorizarExcessoCredito,
          localId: localSelecionado.id,
          itens: itens.map((item) => ({
            produtoId: item.produtoId,
            quantidade: item.quantidade,
            ajustePrecoId: item.ajustePrecoId,
            valorHortifruti: item.precoVariavel ? item.precoUnitario : undefined,
          })),
          pagamentos: pagamento.pagamentos,
          cliente:
            temPrazo && clienteSelecionado
              ? {
                  id: clienteSelecionado.id,
                  nome: clienteSelecionado.nome,
                  cpf: clienteSelecionado.cpf,
                  telefone: clienteSelecionado.telefone,
                }
              : undefined,
        }),
      });

      const dados = await resposta.json();

      if (!resposta.ok || !dados.sucesso) {
        throw new Error(dados.erro || "Não foi possível finalizar a venda.");
      }

      const dataGravada = dados.criadoEm ? new Date(String(dados.criadoEm).includes('T') ? dados.criadoEm : String(dados.criadoEm).replace(' ','T')+'Z') : null;
      const horarioVenda = dataGravada && Number.isFinite(dataGravada.valueOf()) ? ' · '+dataGravada.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'}) : '';
      setMensagem(
        `${dados.modoTeste ? "Venda de teste" : "Venda"} #${dados.vendaId} concluída com sucesso — ${moeda(
          numero(dados.valorTotal ?? total),
        )}${horarioVenda}.${dados.dividaRegistrada ? " Dívida registrada no cadastro do cliente." : ""}`,
      );
      setItens([]); setPaginaCarrinho(1);
      setObservacaoVenda('');
      setPagamentosExtras([]);
      setCheckoutOpen(false);
      setRecebido("");
      setEan("");
      setFormaPagamento(null);
      buscaClienteVersao.current++;
      buscaClienteAbort.current?.abort();
      setBuscaClienteAberta(false);
      setBuscandoClientes(false);
      setClienteBusca("");
      setClientesPrazo([]);
      setClienteSelecionado(null);

      window.setTimeout(() => inputEan.current?.focus(), 0);
    } catch (error: any) {
      setErro(error?.message || "Não foi possível finalizar a venda.");
    } finally {
      setFinalizando(false);
    }
  }

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      searchVersion.current++;
    },
    [],
  );

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (event.key === "F2") {
        event.preventDefault();
        pausaLeitorAtalho.current=false;
        inputEan.current?.focus({preventScroll:true});
        inputEan.current?.select();
      }
      if (event.key === "F4" || event.key === "F12") {
        event.preventDefault();
        if (itens.length && !leiturasNaoResolvidas && !ean.trim()) {
          setCheckoutOpen(true);
          if (!mobile) {pausaLeitorAtalho.current=true;paymentFieldset.current?.querySelector<HTMLButtonElement>('button')?.focus();}
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [itens.length, mobile, leiturasNaoResolvidas, ean]);

  useEffect(() => {
    if (!itens.length && !vendaEmEspera && !leiturasNaoResolvidas && !ean.trim() && !rapido && !hortiAberto) return;
    const protegerVenda = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', protegerVenda);
    return () => window.removeEventListener('beforeunload', protegerVenda);
  }, [itens.length, vendaEmEspera, leiturasNaoResolvidas, ean, rapido, hortiAberto]);

  function sairDoPdv() {
    if (finalizando) return;
    if (vendaEmEspera) {setErro('Retome ou cancele a venda em espera antes de sair do PDV.');setEsperaAberta(true);return;}
    if (
      (itens.length || leiturasNaoResolvidas || ean.trim()) &&
      !window.confirm(
        "Há uma venda em andamento. Sair do PDV e descartar os itens?",
      )
    )
      return;
    if (onLogout) {
      onLogout();
      return;
    }
    if (window.location.pathname.toLowerCase().startsWith("/pdv"))
      window.location.assign("/");
    else window.location.hash = encodeURIComponent("Visão Geral");
  }

  useEffect(() => {
    if (!sessao?.matriz || sessao.legado || sessao.caixaAnterior) return;
    const id = sessao.id;
    let ativo = true;
    const conferirHorario = async () => {
      const versao = ++conferenciaVersao.current;
      try {
        const data = await caixaRequest(`/${id}/conferencia`);
        if (!ativo || versao !== conferenciaVersao.current) return;
        setSessao(atual => atual?.id === id ? {...atual, conferenciaPendente:data.pendente, caixaAnterior:data.caixaAnterior} : atual);
      } catch { /* O servidor continua bloqueando vendas sem conferência. */ }
    };
    void conferirHorario();
    const timer = window.setInterval(conferirHorario, 15000);
    window.addEventListener('focus', conferirHorario);
    return () => { ativo=false; window.clearInterval(timer); window.removeEventListener('focus', conferirHorario); };
  }, [sessao?.id, sessao?.matriz, sessao?.legado, sessao?.caixaAnterior]);
  const horarioPendente = sessao?.conferenciaPendente?.horario;
  useEffect(() => {
    if (horarioPendente) {
      setOperadorEscolhido(''); setErroOperacao(''); setItemPreco(null);
    }
  }, [horarioPendente]);
  async function confirmarConferencia(event: FormEvent) {
    event.preventDefault(); if (!sessao?.conferenciaPendente || !operadorEscolhido || salvandoOperacao) return;
    setSalvandoOperacao(true); setErroOperacao('');
    try {
      const data = await caixaRequest(`/${sessao.id}/conferencia`, {method:'POST',body:JSON.stringify({...sessao.conferenciaPendente,operador:operadorEscolhido})});
      conferenciaVersao.current++;
      aplicarSessao(data.sessao); setOperadorConfirmado(true);
      setMensagem('Operador confirmado. Continue a venda.');
    } catch(e) {setErroOperacao(e instanceof Error?e.message:'Não foi possível registrar conferência.');}
    finally {setSalvandoOperacao(false);}
  }
  async function salvarOperadores(event: FormEvent) {
    event.preventDefault(); if(salvandoOperacao)return;
    setSalvandoOperacao(true);setErroOperacao('');
    try { const data=await caixaRequest('/operadores',{method:'PUT',body:JSON.stringify({lojaId:mercados.find(l=>l.matriz)?.id,nomes:listaOperadores.split('\n').map(n=>n.trim()).filter(Boolean),loginCaixa:loginConfigurado.trim()})});setOperadores(data.operadores);setLoginCaixa(data.loginCaixa || null);setConfigOperadores(false); }
    catch(e){setErroOperacao(e instanceof Error?e.message:'Falha ao salvar operadores.');}
    finally{setSalvandoOperacao(false);}
  }
  async function confirmarOperador() {
    if (!sessao || !operadorEscolhido || salvandoOperacao) return;
    setSalvandoOperacao(true); setErroOperacao('');
    try { const data = await caixaRequest(`/${sessao.id}/operador`, {method:'POST',body:JSON.stringify({operador:operadorEscolhido})}); aplicarSessao(data.sessao); setOperadorConfirmado(true); }
    catch(e) { setErroOperacao(e instanceof Error ? e.message : 'Não foi possível confirmar o operador.'); }
    finally { setSalvandoOperacao(false); }
  }
  async function salvarMovimento(event: FormEvent) {
    event.preventDefault(); if (!sessao || salvandoOperacao) return;
    setSalvandoOperacao(true); setErroOperacao('');
    try { const data = await caixaRequest(`/${sessao.id}/movimentar`, {method:'POST',body:JSON.stringify({tipo:movimento,valor:Number(movValor),motivo:movMotivo,operador:sessao.operador})}); aplicarSessao(data.sessao); setMovimento(''); setMensagem(movimento==='DESPESA'?'Despesa de '+moeda(Number(movValor))+' registrada no histórico. Dinheiro esperado: '+moeda(data.sessao.valorEsperado)+'.':'Movimentação registrada.'); }
    catch(e) { setErroOperacao(e instanceof Error ? e.message : 'Não foi possível registrar.'); }
    finally { setSalvandoOperacao(false); }
  }
  function abrirCadastroSemCodigo() {
    if (!sessao?.matriz || finalizando || carregando || salvandoOperacao) return;
    fecharSugestoes();
    setRapido({id: 0, ean: '', nome: '', precoVenda: 0, quantidadeDisponivel: 0});
    setRapidoNome(ean.trim() && !/^\d+$/.test(ean.trim()) ? ean.trim().slice(0, 200) : '');
    alterarPesquisa('');
    setRapidoVenda('');
    setRapidoCusto('');
    setConsultaEan('');
    setErroOperacao('');
  }
  useEffect(() => {
    if (!rapido || rapido.id || !rapido.ean) { setConsultaEan(''); return; }
    let ativo = true;
    const controller = new AbortController();
    setConsultaEan('buscando'); setOrigemEan('');
    const consultar = async () => {
      try {
        const r = await fetchAutenticado(`${API}/vendas/pdv/consulta-ean/${encodeURIComponent(rapido.ean)}`, {signal: controller.signal});
        const data = await r.json();
        if (!ativo) return;
        if (r.ok && data.sucesso && typeof data.nome === 'string' && data.nome.trim()) {
          setRapidoNome(atual => atual.trim() ? atual : data.nome);
          setOrigemEan(data.origem || 'base de produtos');
          setConsultaEan(data.origem === 'catalogo' ? '' : 'encontrado');
        } else setConsultaEan(r.ok && data.sucesso ? 'manual' : 'indisponivel');
      } catch { if (ativo) setConsultaEan('indisponivel'); }
    };
    void consultar();
    return () => { ativo = false; controller.abort(); };
  }, [rapido]);
  async function salvarRapido(event: FormEvent) {
    event.preventDefault(); if (!rapido || !sessao || salvandoOperacao) return;
    setSalvandoOperacao(true); setErroOperacao('');
    try {
      const resposta = await fetchAutenticado(`${API}/vendas/pdv/cadastro-rapido`, {method:'POST',body:JSON.stringify({ean:rapido.ean,semCodigo:!rapido.ean,nome:rapidoNome,precoVenda:Number(rapidoVenda),precoCusto:rapidoCusto===''?null:Number(rapidoCusto),operador:sessao.operador,lojaId,localId:sessao.localId})});
      const data=await resposta.json(); if (!resposta.ok || !data.sucesso) throw new Error(data.erro || 'Falha no cadastro.');
      leituraEmDialogo.current=null; setRapido(null); adicionarProdutoAoCarrinho(data.produto);
    } catch(e) {setErroOperacao(e instanceof Error ? e.message : 'Falha no cadastro.');}
    finally {setSalvandoOperacao(false);}
  }
  const formas: [FormaPagamento,string,'transfer'|'wallet'|'receipt'|'users'][] = [
    ['PIX','Pix','transfer'], ['DINHEIRO','Dinheiro','wallet'],
    ...(sessao?.matriz ? [
      ['DEBITO_LARANJA','Laranja · Débito','receipt'],
      ['DEBITO_AMARELA','Amarela · Débito','receipt'],['CREDITO_AMARELA','Amarela · Crédito','receipt'],['VALE_ALIMENTACAO','Vale-alimentação','wallet']
    ] as [FormaPagamento,string,'receipt'|'wallet'][] : [['CARTAO_DEBITO','Débito','receipt'],['CARTAO_CREDITO','Crédito','receipt']] as [FormaPagamento,string,'receipt'][]),
    ['A_PRAZO','A prazo','users']
  ];
  const nomeFormaPrincipal = formas.find(f=>f[0]===formaPagamento)?.[1] || formaPagamento;
  const proximaParcela = prepararProximaParcelaPdv(total,formaPagamento,pagamentosExtras);
  const notaDaVenda = (
    <label className="pos-sale-note">Observação da venda (opcional)<textarea rows={2} maxLength={1000} value={observacaoVenda} onChange={e=>setObservacaoVenda(e.target.value)} placeholder="Ex.: cliente procurou um produto que não temos" /></label>
  );
  const dadosDoCaixa = (
    <div className="pos-session-badge"><Icon name="shield" size={16} /><span className="pos-session-info"><span>Operador: <strong>{sessao?.operador || sessao?.usuarioNome}</strong></span><span>Caixa #{sessao?.id} · {sessao?.lojaNome}</span>{sessao?.abertoEm && <span>Aberto em {new Date(sessao.abertoEm).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'})}</span>}</span></div>
  );
  const podeEditarCredito = Boolean(sessao?.matriz && podeCadastrarCliente(sessao.operador));
  const motivoLimiteIndisponivel = motivoLimiteIndisponivelPdv(podeEditarCredito,sessao?.operador,clienteSelecionado);
  const checkout = (
    <>
      <div className="pos-total">
        <span>Total a cobrar</span>
        <strong>{moeda(total)}</strong>
        <small>
          {quantidadeTotal} unidade(s) · {itens.length} produto(s)
        </small>
      </div>
      <div className="pos-checkout-body">
        <fieldset className="pos-payment-methods" ref={paymentFieldset}>
          <legend>{pagamentosExtras.length ? `Próximo pagamento: ${moeda(Math.max(0,pagamento.restante))}` : 'Escolha o pagamento'}</legend>
          {formas.map(([value, label, icon]) => (
            <button
              key={value}
              type="button"
              className={formaPagamento === value ? "selected" : ""}
              data-forma={value}
              aria-pressed={formaPagamento === value}
              disabled={!itens.length || finalizando}
              onClick={() => {
                setFormaPagamento(value);
                setErro("");
              }}
            >
              <Icon name={icon} size={18} />
              {label}
              {formaPagamento === value && <Icon name="check" size={14} />}
            </button>
          ))}
        </fieldset>
        {selecionouPrazo && sessao?.matriz && <div className="pos-credit-actions">
          <button type="button" className="pos-credit-edit" disabled={finalizando || !!sessao.conferenciaPendente || !!motivoLimiteIndisponivel}
            onClick={()=>{if(clienteSelecionado) abrirLimiteCliente(clienteSelecionado);else {setBuscaClienteAberta(true);campoBuscaCliente.current?.focus();}}}
            title={motivoLimiteIndisponivel || 'Selecione o cliente para alterar o limite de crédito'}><Icon name="wallet" size={17}/> Alterar limite</button>
          {podeEditarCredito && <button type="button" className="pos-new-client" onClick={abrirCadastroCliente} disabled={finalizando || !!sessao.conferenciaPendente}>+ Cadastrar cliente</button>}
          {motivoLimiteIndisponivel && <small role="status" className="pos-credit-action-hint">{motivoLimiteIndisponivel}</small>}
          {!clienteSelecionado && !motivoLimiteIndisponivel && <small className="pos-credit-action-hint">Selecione o cliente abaixo para alterar o limite.</small>}
        </div>}
        <div className="pos-payment-details">
        {sessao?.matriz && <div className="pos-mixed">
          {pagamentosExtras.map((p,i)=><div className="pos-mixed-row" key={i}><select aria-label={`Forma da parcela ${i+1}`} value={p.forma} onChange={e=>setPagamentosExtras(v=>v.map((x,j)=>j===i?{...x,forma:e.target.value as FormaPagamento}:x))}>{formas.map(f=><option value={f[0]} key={f[0]}>{f[1]}</option>)}</select><CampoValor aria-label={`Valor da parcela ${i+1}`} min={.01} value={p.valor} onChange={valor=>setPagamentosExtras(v=>v.map((x,j)=>j===i?{...x,valor}:x))}/><button type="button" onClick={()=>setPagamentosExtras(v=>v.filter((_,j)=>i!==j))}>Remover</button></div>)}
          <button type="button" className="secondary-button" onClick={()=>{if(proximaParcela){setPagamentosExtras(proximaParcela.parcelas);setFormaPagamento(proximaParcela.formaPrincipal);setErro('');}}} disabled={!proximaParcela}>{pagamentosExtras.length ? '+ Outro meio de pagamento' : '+ Pagamento misto'}</button>
          {pagamentosExtras.length>0 && <div className={`pos-mixed-summary ${pagamento.erro?'pos-mixed-invalid':pagamento.restante===0?'pos-mixed-complete':''}`} aria-live="polite">
            {pagamento.erro ? <strong>{pagamento.faltaForma && pagamento.erro==='Escolha a forma de pagamento para o valor restante.' ? `Falta escolher a forma para ${moeda(pagamento.restante)}` : pagamento.erro}</strong> : pagamento.restante===0 ? <strong>✓ Pagamento completo: {moeda(total)}</strong> : <strong>Saldo automático em {nomeFormaPrincipal}: {moeda(pagamento.restante)}</strong>}
            {!pagamento.erro && <div className="pos-mixed-distribution">{pagamento.pagamentos.map(p=><span key={p.forma}>{formas.find(f=>f[0]===p.forma)?.[1] || p.forma}: <b>{moeda(p.valor)}</b></span>)}</div>}
          </div>}
        </div>}
        {pagamento.dinheiro > 0 && (
          <div className="pos-cash">
            <label>
              Valor recebido em dinheiro
              {pagamentosExtras.length>0 && <small>Parte em dinheiro: {moeda(pagamento.dinheiro)}</small>}
              <CampoValor value={recebido} onChange={setRecebido} placeholder="0,00" />
            </label>
            <div>
              <span>Troco</span>
              <strong>{moeda(Math.max(0, Math.round(numero(recebido)*100)-Math.round(pagamento.dinheiro*100))/100)}</strong>
            </div>
          </div>
        )}
        {selecionouPrazo && (
          <div className="pos-credit">
            <label>
              Cliente cadastrado{temPrazo && ` · A prazo: ${moeda(valorPrazo)}`}
              <input
                ref={campoBuscaCliente}
                value={clienteBusca}
                onFocus={()=>setBuscaClienteAberta(true)}
                onClick={()=>setBuscaClienteAberta(true)}
                onBlur={event=>{if(event.relatedTarget instanceof Element && !event.relatedTarget.closest('.pos-client-suggestions'))setBuscaClienteAberta(false);}}
                onKeyDown={event=>{if(event.key==='Escape')setBuscaClienteAberta(false);}}
                onChange={(event) =>
                  void pesquisarClientesPrazo(event.target.value)
                }
                placeholder="Digite as primeiras letras do nome"
                autoComplete="off"
              />
            </label>
            {buscaClienteAberta && !clienteSelecionado && clienteBusca.trim() && campoBuscaCliente.current && (
              <SugestoesClientePdv campo={campoBuscaCliente.current} clientes={clientesPrazo} buscando={buscandoClientes}
                erro={erroBuscaCliente} selecionar={selecionarClientePrazo} fechar={()=>setBuscaClienteAberta(false)} />
            )}
            {clienteSelecionado && (
              <div className="pos-credit-selected">
                <div className="pos-credit-title"><strong className="pos-credit-name">{clienteSelecionado.nome}{numero(clienteSelecionado.creditoBloqueado)>0 && <span className="pos-no-credit-label">NÃO VENDER MAIS FIADO</span>}</strong><button type="button" className="pos-cliente-historico-button" onClick={()=>void abrirHistoricoCliente(clienteSelecionado)}><Icon name="clock" size={15}/> Histórico</button></div>
                <div className="pos-credit-values">{sessao?.matriz && numero(clienteSelecionado.saldoDevedor)>0 ? <button type="button" className="pos-receber-saldo" disabled={finalizando || !!sessao.conferenciaPendente} onClick={()=>abrirRecebimentoCliente(clienteSelecionado)}><span>Em aberto</span><b>{moeda(clienteSelecionado.saldoDevedor)}</b><small>Receber pagamento</small></button> : <span>Em aberto <b>{moeda(clienteSelecionado.saldoDevedorGlobal ?? clienteSelecionado.saldoDevedor)}</b></span>}<span>Limite de crédito <b>{moeda(clienteSelecionado.limiteCredito)}</b></span><span>Disponível para venda <b>{moeda(clienteSelecionado.limiteDisponivel)}</b></span></div>
                {numero(clienteSelecionado.creditoBloqueado)>0 ? null : clienteSelecionado.limiteAposQuitacao != null ? <small className="pos-client-blocked">{"BLOQUEADO até quitar. Limite após quitação: "+moeda(clienteSelecionado.limiteAposQuitacao)+(operadorMarcosPdv(sessao?.operador)?". Marcos pode liberar com senha.":"")}</small> : numero(clienteSelecionado.limiteCredito)<=0 && <small className="pos-client-blocked">{podeCadastrarCliente(sessao?.operador) ? "Sem limite cadastrado. Venda só com sua autorização." : "Aguardando liberação do limite pela administração."}</small>}
                {numero(clienteSelecionado.limiteCredito)>0 && valorPrazo>numero(clienteSelecionado.limiteDisponivel)+.009 && <small className="pos-client-blocked">{podeCadastrarCliente(sessao?.operador) ? "Acima do limite — confirme a autorização ao concluir." : "Crédito insuficiente — venda a prazo bloqueada."}</small>}
              </div>
            )}
          </div>
        )}
        {mobile && <>{notaDaVenda}{dadosDoCaixa}</>}
        {erro && mobile && (
          <div className="pos-alert" role="alert">
            {erro}
          </div>
        )}
        </div>
      </div>
      <div className="pos-checkout-actions">
        <button
          type="button"
          className="pos-charge"
          onClick={() => void finalizarVenda()}
          disabled={
            finalizando ||
            leiturasNaoResolvidas || !!ean.trim() ||
            !itens.length ||
            !localId || !!pagamento.erro || !pagamento.pagamentos.length ||
            (temPrazo && (!clienteSelecionado || numero(clienteSelecionado.creditoBloqueado)>0 || clienteSelecionado.limiteAposQuitacao != null || (!podeCadastrarCliente(sessao?.operador) && (numero(clienteSelecionado.limiteCredito)<=0 || valorPrazo>numero(clienteSelecionado.limiteDisponivel)+.009))))
          }
        >
          <Icon name="check" size={20} />
          {finalizando ? "Registrando venda..." : "Concluir venda"}
          <span>{moeda(total)}</span>
        </button>
        <p className="pos-checkout-note">
          {pagamento.faltaForma && itens.length ? 'Escolha a forma de pagamento para liberar a conclusão.' : 'Confira o recebimento antes de concluir.'}
        </p>
      </div>
    </>
  );

  return (
    <div className="pos">
      <header className="pos-topbar">
        <div className="pos-brand">
          <Brand compact />
          <div>
            <strong>Frente de caixa</strong>
            <small>{sessao ? `${sessao.lojaNome} · ${sessao.localNome}` : 'Nosso Mercadinho · Abertura de caixa'}</small>
          </div>
        </div>
        <RelogioPdv />
        <div className="pos-topbar-actions">{!sessao && mercados.some(l=>l.matriz) && <button type="button" className="pos-history-button" onClick={()=>setHistoricoVendasAberto(true)}><Icon name="clock" size={18}/>Histórico de vendas</button>}{!sessao && <a className="pos-session-close" href="/Nosso-Mercadinho-PDV.url" download>Baixar atalho do PDV</a>}{podeConfigurar && mercados.some(l=>l.matriz) && (!sessao || sessao.legado) && !itens.length && <button type="button" className="pos-session-close" onClick={()=>{setListaOperadores(operadores.join("\n"));setLoginConfigurado(loginCaixa?.email || '');setErroOperacao("");setConfigOperadores(true);}}>Configurar operadores</button>}
          {sessao?.matriz && operadorConfirmado && !sessao.caixaAnterior && !sessao.legado && !sessao.conferenciaPendente && <><button type="button" className="pos-session-close" disabled={itens.length>0||finalizando||leiturasNaoResolvidas||!!ean.trim()} onClick={()=>{setOperadorEscolhido('');setOperadorConfirmado(false);setErroOperacao('');}}>Trocar operador</button>{[['SUPRIMENTO','Suprimento'],['SANGRIA','Sangria'],['TROCA','Troca de dinheiro'],['DESPESA','Despesa']].map(([tipo,label])=><button key={tipo} type="button" className="pos-session-close" disabled={finalizando||itens.length>0||leiturasNaoResolvidas||!!ean.trim()} onClick={()=>{setMovimento(tipo);setMovValor('');setMovMotivo('');setErroOperacao('');}}>{label}</button>)}</>}
          {sessao && <button type="button" className="pos-session-close"  disabled={finalizando || itens.length > 0 || !!vendaEmEspera || leiturasNaoResolvidas || !!ean.trim() || Boolean(sessao.matriz && !operadorConfirmado)} title={vendaEmEspera ? 'Retome ou cancele a venda em espera antes de fechar o caixa' : itens.length ? 'Conclua ou limpe a venda antes de fechar o caixa' : 'Conferir e encerrar o expediente'} onClick={() => setFecharAberto(true)}><Icon name="calendar" size={16} />Fechar caixa</button>}
          <span className={sessao ? "pos-status ready" : "pos-status"}>
            <Icon name={sessao ? "check" : "clock"} size={15} />
            {carregando
              ? "Carregando"
              : sessao
                ? `Caixa #${sessao.id} aberto`
                : "Caixa fechado"}
          </span>
          <button
            type="button"
            className="pos-management"
            aria-label={onLogout ? 'Sair do sistema' : 'Voltar à gestão'}
            disabled={finalizando}
            onClick={sairDoPdv}
          >
            <Icon name="collapse" size={17} />
            <span>{onLogout ? 'Sair do sistema' : 'Voltar à gestão'}</span>
          </button>
        </div>
      </header>
      {!contextoCarregado ? <div className="pos-session-loading">Carregando seus mercados e seu expediente...</div> : !sessao ? <><AberturaCaixa loginCaixa={loginCaixa} lojaInicialId={mercados.find(l=>l.matriz)?.id || lojaAtiva?.id} lojas={mercados} operadores={operadores} onOpened={session => { selecionarLoja(session.lojaId); aplicarSessao(session); setOperadorConfirmado(true); setUltimoFechamento(null); }} onHistory={podeConsultarHistorico ? verHistorico : undefined} ultimoFechamento={ultimoFechamento} />{erro && <div className="pos-alert" role="alert">{erro}<button type="button" onClick={() => void carregarLocais()}>Tentar novamente</button></div>}</> : sessao.matriz && sessao.conferenciaPendente && !sessao.caixaAnterior && !sessao.legado && !finalizando ? <div className="cash-opening-layout"><div className="cash-opening-intro"><h1>Confirmação obrigatória das {sessao.conferenciaPendente.horario}</h1><p>Confirme ou troque o operador. A venda em andamento fica preservada. Não é necessário contar o dinheiro novamente.</p></div><form className="cash-opening-form" onSubmit={confirmarConferencia}><h2>Quem está no caixa?</h2><p>Login: {sessao.usuarioNome}</p><label>Quem estará operando?<select required value={operadorEscolhido} onChange={e=>setOperadorEscolhido(e.target.value)}><option value="">Selecione o operador</option>{operadores.map(nome=><option key={nome}>{nome}</option>)}</select></label>{erroOperacao&&<p role="alert">{erroOperacao}</p>}<button className="cash-open-submit" disabled={!operadorEscolhido || salvandoOperacao}>Confirmar e continuar</button></form></div> : sessao.matriz && !operadorConfirmado ? <div className="cash-opening-layout"><div className="cash-opening-form"><h2>Quem estará operando?</h2><p>Login: {sessao.usuarioNome} · Caixa #{sessao.id}</p><label>Operador<select value={operadorEscolhido} onChange={e=>setOperadorEscolhido(e.target.value)}><option value="">Selecione o operador</option>{operadores.map(nome=><option key={nome}>{nome}</option>)}</select></label>{erroOperacao && <p role="alert">{erroOperacao}</p>}<button className="cash-open-submit" disabled={!operadorEscolhido||salvandoOperacao} onClick={()=>void confirmarOperador()}>Confirmar operador</button></div></div> : sessao.matriz && (sessao.caixaAnterior || sessao.legado) ? <div className="cash-opening-layout"><div className="cash-opening-form"><h2>{sessao.legado?'Caixa anterior à implantação':'Caixa de dia anterior'}</h2><p>Encerre o expediente de {sessao.diaOperacional} antes de abrir o caixa de hoje.{sessao.legado?' O fechamento diário antigo será preservado.':''}</p><button className="cash-open-submit" disabled={Boolean(vendaEmEspera)} onClick={()=>setFecharAberto(true)}>Conferir e fechar caixa anterior</button>{vendaEmEspera && <button type="button" className="pos-wait-button waiting" onClick={()=>setEsperaAberta(true)}>Resolver venda em espera</button>}</div></div> : <>
      <div className="pos-body">
        <section className="pos-operation" aria-label="Venda em andamento">
          <div className="pos-operation-heading">
            <div>
              <span style={sessao.modoTeste ? {color:"#92400e",fontWeight:800}:undefined}>{sessao.modoTeste ? "MODO TESTE ATÉ 31/12" : "ATENDIMENTO"}</span>
              <h1>Nova venda</h1>
            </div>
            {sessao.matriz ? <div className="pos-sale-actions">
              {vendaEmEspera ? <button type="button" className="pos-wait-button waiting" disabled={finalizando} onClick={()=>setEsperaAberta(true)}>Em espera · {moeda(vendaEmEspera.itens.reduce((s,i)=>s+i.quantidade*i.precoUnitario,0))}</button> : <button type="button" className="pos-wait-button" disabled={!podeSuspender} onClick={suspenderVenda}>Colocar em espera</button>}
              <button type="button" className="pos-history-button" disabled={finalizando} onClick={()=>setHistoricoVendasAberto(true)}><Icon name="clock" size={18}/>Histórico de vendas</button>
            </div> : <span className="pos-location"><Icon name="store" size={16}/>{sessao.localNome}</span>}
          </div>

          <form ref={scanner} className="pos-scanner" onSubmit={buscarProduto}>
            <label htmlFor="pos-search">
              Bipe ou busque o produto <kbd>F2</kbd>
              <span className={leitorEmFoco ? "pos-scanner-status ready" : "pos-scanner-status"}>{leitorEmFoco ? "Leitor ativo" : "Leitor sem foco"}</span>
            </label>
            <div className="pos-scanner-field">
              <Icon name="barcode" size={25} />
              <input
                id="pos-search"
                ref={inputEan}
                autoFocus={leitorDisponivel}
                onFocus={() => {pausaLeitorAtalho.current=false;setLeitorEmFoco(true);}}
                onBlur={() => setLeitorEmFoco(false)}
                value={ean}
                onChange={(event) => alterarPesquisa(event.target.value)}
                placeholder="Leia o código ou busque um produto"
                autoComplete="off"
                disabled={finalizando || !localId}
                role="combobox"
                aria-autocomplete="list"
                aria-label="Código de barras ou nome do produto"
                aria-controls="pos-search-results"
                aria-expanded={resultadosBusca.length > 0}
                aria-activedescendant={resultadosBusca.length ? `pos-result-${activeResult}` : undefined}
                onKeyDown={(event) => {
                  if (!event.nativeEvent.isComposing && (event.key === 'Enter' || (event.key === 'Tab' && /^\d{8,19}$/.test(event.currentTarget.value.trim())))) {
                    event.preventDefault();
                    buscarProduto();
                    return;
                  }
                  if (event.key === "ArrowDown" && resultadosBusca.length) {
                    event.preventDefault();
                    setActiveResult(
                      (value) => (value + 1) % resultadosBusca.length,
                    );
                  }
                  if (event.key === "ArrowUp" && resultadosBusca.length) {
                    event.preventDefault();
                    setActiveResult(
                      (value) =>
                        (value - 1 + resultadosBusca.length) %
                        resultadosBusca.length,
                    );
                  }
                  if (event.key === "Escape") fecharSugestoes();
                }}
              />
              <button
                type="submit"
                aria-label="Adicionar produto"
                disabled={carregando || finalizando || !localId}
              >
                <Icon name="plus" size={20} />
                <span>Adicionar</span>
              </button>
            </div>
            <div className="pos-scanner-tools">
              {sessao.matriz && <button type="button" className="pos-horti-button" disabled={carregando || finalizando || !localId || leiturasPendentes>0} onClick={()=>abrirHorti()} >Produtos por peso / valor avulso</button>}
              {sessao.matriz && <button type="button" className="pos-register-no-code" disabled={carregando || finalizando || salvandoOperacao || !localId || leiturasPendentes>0} onClick={abrirCadastroSemCodigo}>
                <Icon name="plus" size={20} /> Produto sem código
              </button>}
            </div>
            {(pesquisandoNome || resultadosBusca.length > 0) && (
              <div className="pos-search-results" id="pos-search-results" role="listbox" aria-label="Sugestões de produtos"><div className="pos-suggestions-heading"><span>{pesquisandoNome ? 'Buscando produtos' : 'Produtos encontrados'}</span><button type="button" aria-label="Fechar sugestões" onClick={fecharSugestoes}><Icon name="close" size={14} /></button></div>
                {pesquisandoNome ? (
                  <p>Pesquisando...</p>
                ) : (
                  resultadosBusca.map((produto, index) => (
                    <button
                      key={produto.id}
                      id={`pos-result-${index}`}
                      role="option"
                      aria-selected={index === activeResult}
                      type="button"
                      className={index === activeResult ? "is-selected" : ""}
                      onClick={() => registrarLeitura(ean.trim() || produto.ean, produto)}
                    >
                      <FotoProdutoPdv src={produto.foto} />
                      <span>
                        <strong>{produto.nome}</strong>
                        <small>
                          {/^990\d{16}$/.test(produto.ean) ? "Código interno" : produto.ean} · Saldo:{" "}
                          {numero(
                            produto.quantidadeDisponivel ??
                              produto.quantidade_disponivel,
                          )}
                        </small>
                      </span>
                      <b>{produto.precoVariavel ? "Informar valor" : numero(produto.precoVenda ?? produto.preco_venda)>0 ? moeda(produto.precoVenda ?? produto.preco_venda) : "Cadastrar preço"}</b>
                      <Icon name="plus" size={16} />
                    </button>
                  ))
                )}
              </div>
            )}
          </form>
          {leiturasPendentes>0 && <div className="pos-queue-status" role="status">{leiturasPendentes} {leiturasPendentes===1?'leitura aguardando consulta':'leituras aguardando consulta'} · Pode continuar bipando</div>}
          {falhaLeitura && <div className="pos-queue-failure" role="alert"><div><strong>Leitura não adicionada: {falhaLeitura.leitura.codigo}</strong><small>{falhaLeitura.mensagem}{filaLeituras.falhas.length>1?' · '+filaLeituras.falhas.length+' leituras a resolver':''}</small></div><button type="button" onClick={()=>setFilaLeituras(fila=>resolverFalhaLeitura(fila,falhaLeitura.leitura.id,true))}>Tentar novamente</button><button type="button" onClick={()=>setFilaLeituras(fila=>resolverFalhaLeitura(fila,falhaLeitura.leitura.id,false))}>Descartar leitura</button></div>}
          {erroEspera && !esperaAberta && <div className="pos-alert" role="alert">{erroEspera}</div>}
          {erro && (!mobile || !checkoutOpen) && (
            <div className="pos-alert" role="alert">
              {erro}
            </div>
          )}
          {mensagem && (
            <div className="pos-success" role="status">
              <Icon name="check" size={18} />
              {mensagem}
            </div>
          )}
          <section className="pos-cart">
            <div className="pos-cart-heading">
              <h2>
                Itens da venda <span>{itens.length}</span>
              </h2>
              {compactarCarrinho && paginasCarrinho>1 && <div className="pos-cart-pages" aria-label="Páginas dos produtos"><button type="button" aria-label="Página anterior dos produtos" disabled={paginaVisivelCarrinho<=1} onClick={()=>setPaginaCarrinho(paginaVisivelCarrinho-1)}>‹</button><span>{inicioCarrinho+1}–{Math.min(inicioCarrinho+capacidadeCarrinho,itens.length)} de {itens.length}</span><button type="button" aria-label="Próxima página dos produtos" disabled={paginaVisivelCarrinho>=paginasCarrinho} onClick={()=>setPaginaCarrinho(paginaVisivelCarrinho+1)}>›</button></div>}
              <button
                type="button"
                className="pos-clear"
                disabled={(!itens.length && !leiturasNaoResolvidas && !ean.trim()) || finalizando}
                onClick={() => {
                  if (window.confirm("Limpar todos os itens desta venda?")) {
                    limparVenda();
                    setRecebido("");
                  }
                }}
              >
                <Icon name="trash" size={15} />
                Limpar
              </button>
            </div>
            {!itens.length ? (
              <div className="pos-empty">
                <span>
                  <Icon name="barcode" size={42} />
                </span>
                <h3>Pronto para o próximo cliente</h3>
                <p>Leia o primeiro produto para iniciar a venda.</p>
                <span className="pos-empty-hint">
                  <kbd>F2</kbd> Buscar produto <kbd>Enter</kbd> Adicionar
                </span>
              </div>
            ) : (
              <div className={'pos-cart-items'+(compactarCarrinho?' pos-cart-compact':'')} ref={setListaCarrinho}>
                {itensVisiveisCarrinho.map((item, index) => (
                  <article className="pos-cart-item" key={item.produtoId}>
                    <span className="pos-item-number">
                      {String(inicioCarrinho + index + 1).padStart(2, "0")}
                    </span>
                    <div className="pos-item-description">
                      <FotoProdutoPdv src={item.foto} />
                      <div className="pos-item-text">
                      <strong title={item.nome}>{item.nome}</strong>
                      <small title={item.ean}>
                        {item.precoVariavel ? "Valor total informado na venda" : <><span className="pos-item-code">{/^990\d{16}$/.test(item.ean) ? "Código interno" : item.ean} · </span>{item.quantidade > item.quantidadeDisponivel && <span className="pos-item-stock-warning">Estoque insuficiente · </span>}{moeda(item.precoUnitario)} /{" "}
                        {item.unidadeMedida || "un."}</>}
                      </small>
                      {item.precoVariavel ? <button type="button" className="pos-adjust-price" disabled={finalizando} aria-label={'Alterar valor de '+item.nome} onClick={()=>abrirHorti(item.ean,true)}>{compactarCarrinho?'Valor':'Alterar valor'}</button> : sessao.matriz && <button type="button" className={`pos-adjust-price${item.ajustePrecoId ? ' adjusted' : ''}`} disabled={finalizando} aria-label={'Ajustar preço de '+item.nome} onClick={()=>abrirAjustePreco(item)}>{compactarCarrinho?(item.ajustePrecoId?'Editar ✓':'Editar'):(item.ajustePrecoId ? 'Editar produto ✓' : 'Editar produto')}</button>}
                      </div>
                    </div>
                    <div className="pos-quantity">
                      {item.precoVariavel ? <span>1</span> : <><button
                        type="button"
                        aria-label={"Diminuir quantidade de " + item.nome}
                        disabled={finalizando}
                        onClick={() =>
                          alterarQuantidade(item.produtoId, item.quantidade - 1)
                        }
                      >
                        −
                      </button>
                      <span>{item.quantidade}</span>
                      <button
                        type="button"
                        aria-label={"Aumentar quantidade de " + item.nome}
                        disabled={finalizando}
                        onClick={() =>
                          alterarQuantidade(item.produtoId, item.quantidade + 1)
                        }
                      >
                        +
                      </button></>}
                    </div>
                    <strong className="pos-line-total">
                      {moeda(item.precoUnitario * item.quantidade)}
                    </strong>
                    <button
                      type="button"
                      className="pos-remove"
                      aria-label={"Remover " + item.nome}
                      disabled={finalizando}
                      onClick={() => removerItem(item.produtoId)}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </article>
                ))}
              </div>
            )}
            <div className="pos-cart-footer">
              <span>{quantidadeTotal} unidade(s)</span>
              <span>
                Subtotal <strong>{moeda(total)}</strong>
              </span>
            </div>
          </section>
          {!mobile && <div className="pos-sale-context">{notaDaVenda}{dadosDoCaixa}</div>}
          <div className="pos-shortcuts">
            <span>
              <kbd>F2</kbd> Buscar produto
            </span>
            <span>
              <kbd>F4</kbd> Pagamento
            </span>
            <span>
              <kbd>Enter</kbd> Adicionar item
            </span>
          </div>
        </section>
        {!mobile && (
          <aside className="pos-checkout" aria-label="Pagamento">
            {checkout}
          </aside>
        )}
      </div>
      {mobile && (
        <>
          <div className="pos-mobile-charge">
            <div>
              <small>Total da venda</small>
              <strong>{moeda(total)}</strong>
            </div>
            <button
              type="button"
              disabled={!itens.length || finalizando || leiturasNaoResolvidas || !!ean.trim()}
              onClick={() => setCheckoutOpen(true)}
            >
              Cobrar <Icon name="arrow" size={19} />
            </button>
          </div>
          <Dialog
            open={checkoutOpen}
            title="Pagamento"
            close={() => {
              if (!finalizando) setCheckoutOpen(false);
            }}
          >
            {checkout}
          </Dialog>
        </>
      )}
      </>}
      <Dialog open={esperaAberta && !!vendaEmEspera} title="Venda em espera" close={()=>setEsperaAberta(false)}>
        {vendaEmEspera && <div className="cash-closing-form pos-wait-details">
          <div className="pos-wait-summary"><strong>{moeda(vendaEmEspera.itens.reduce((s,i)=>s+i.quantidade*i.precoUnitario,0))}</strong><span>{vendaEmEspera.itens.reduce((s,i)=>s+i.quantidade,0)} unidade(s) · {vendaEmEspera.operador}</span><small>Desde {dataHoraCliente(vendaEmEspera.aguardandoDesde)}</small></div>
          <div className="pos-wait-items">{vendaEmEspera.itens.map(i=><div key={i.produtoId}><span>{i.quantidade} × {i.nome}</span><b>{moeda(i.quantidade*i.precoUnitario)}</b></div>)}</div>
          {vendaEmEspera.observacao && <p>Observação: {vendaEmEspera.observacao}</p>}
          {!podeRetomar && <p>{sessao?.caixaAnterior?'Caixa de dia anterior. Cancele a venda suspensa para fechar.':'Conclua ou limpe a venda atual antes de retomar.'}</p>}
          {erroEspera && <p role="alert">{erroEspera}</p>}
          <button className="primary-button pos-wait-resume" type="button" disabled={!podeRetomar} onClick={retomarVenda}>Retomar venda</button>
          <button className="secondary-button" type="button" disabled={finalizando} onClick={descartarVendaEmEspera}>Cancelar venda em espera</button>
        </div>}
      </Dialog>
      {historicoVendasAberto && <HistoricoVendasPDV close={()=>setHistoricoVendasAberto(false)} caixaAbertoId={sessao?.id} podeCancelar={Boolean(sessao?.matriz && operadorConfirmado && !sessao.caixaAnterior && !sessao.legado && !sessao.conferenciaPendente && String(sessao.operador||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/^\s*\d+\s*[-–.]\s*/,'').trim().toUpperCase()==='MARCOS')} />}
      <Dialog open={configOperadores} title="Operadores da Matriz" close={()=>{if(!salvandoOperacao)setConfigOperadores(false);}}><form className="cash-closing-form" onSubmit={salvarOperadores}><label>Login obrigatório do caixa<input type="email" required value={loginConfigurado} onChange={e=>setLoginConfigurado(e.target.value)} placeholder="Login da conta CAIXA" /></label><label>Um nome por linha<textarea rows={8} required value={listaOperadores} onChange={e=>setListaOperadores(e.target.value)} /></label><p>Os nomes ficam na base privada; selecionar um nome não concede acesso ao sistema.</p>{erroOperacao&&<p role="alert">{erroOperacao}</p>}<button type="submit" className="primary-button" disabled={salvandoOperacao}>Salvar operadores</button></form><button type="button" className="secondary-button pos-config-senha-cancelamento" disabled={salvandoOperacao} onClick={()=>{setConfigOperadores(false);setConfigSenhaCancelamento(true);}}>Cadastrar ou alterar senha de autorização do PDV</button></Dialog>
      {configSenhaCancelamento && podeConfigurar && <SenhaCancelamentoPDV lojaId={mercados.find(l=>l.matriz)?.id} close={()=>setConfigSenhaCancelamento(false)}/>}
      <Dialog open={Boolean(movimento) && !sessao?.conferenciaPendente} title={movimento==='TROCA'?'Troca de dinheiro':movimento} close={()=>{if(!salvandoOperacao)setMovimento('');}}><form className="cash-closing-form" onSubmit={salvarMovimento}><p>{movimento==='TROCA'?'Troca de notas/moedas pelo mesmo valor, sem alteração do saldo.':movimento==='DESPESA'?'Registre apenas a despesa paga com dinheiro da gaveta. O valor será deduzido do caixa e ficará no histórico do dia, sem lançamento financeiro.':'Movimentação não compõe o faturamento.'}</p><label>Valor<CampoValor required min={.01} value={movValor} onChange={setMovValor}/></label><label>{movimento==='DESPESA'?'Descrição da despesa':'Motivo'}<textarea required value={movMotivo} onChange={e=>setMovMotivo(e.target.value)}/></label>{erroOperacao&&<p role="alert">{erroOperacao}</p>}<button className="primary-button" type="submit" disabled={salvandoOperacao}>Registrar</button></form></Dialog>
      <Dialog open={hortiAberto && !sessao?.conferenciaPendente} title="Produtos por peso — valor total" close={()=>{if(!hortiSalvando){cancelarProdutoPendente();setHortiAberto(false);}}}>
        <form className="cash-closing-form pos-adjust-form" onSubmit={salvarHorti}>
          <div className="pos-horti-grid">{[...HORTIFRUTI,{ean:'OUTROS',nome:'Outros (especificar)'}].map(p=><button key={p.ean} type="button" aria-pressed={hortiEan===p.ean} className={hortiEan===p.ean?'selected':''} disabled={hortiSalvando || hortiEdicao} onClick={()=>{setHortiEan(p.ean);setHortiNome('');setHortiValor('');}}>{p.nome}</button>)}</div>
          {hortiEan==='OUTROS' && <label>Nome do produto<input autoFocus required maxLength={100} value={hortiNome} onChange={e=>setHortiNome(e.target.value)} disabled={hortiSalvando}/></label>}
          {/^992\d{16}$/.test(hortiEan) && <strong>{itens.find(i=>i.ean===hortiEan)?.nome||'Produto pesado cadastrado'}</strong>}
          <label>Valor total em R$<CampoValor ref={inputHorti} required min={.01} disabled={!hortiEan || hortiSalvando} value={hortiValor} onChange={setHortiValor}/></label>
          <p>Informe o valor pesado ou calculado para este cliente. Não altera preço de catálogo.</p>
          {hortiErro && <p className="pos-alert" role="alert">{hortiErro}</p>}
          <button type="submit" className="primary-button" disabled={!hortiEan || hortiSalvando}>{hortiSalvando?'Salvando…':hortiEdicao?'Atualizar valor':'Adicionar à venda'}</button>
        </form>
      </Dialog>
      <Dialog open={Boolean(clienteHistorico)} title="Histórico do cliente a prazo" close={fecharHistoricoCliente}>
        {clienteHistorico && <div className="pos-client-history">
          <div className="pos-receber-resumo"><strong>{clienteHistorico.nome}</strong><span>Em aberto na Matriz</span><b>{moeda(clienteHistorico.saldoDevedor)}</b></div>
          {carregandoHistoricoCliente?<p>Carregando histórico…</p>:erroHistoricoCliente?<p role="alert">{erroHistoricoCliente}</p>:<>
            <h3>Compras e saldos anteriores</h3>
            {!historicoContas.length && <p>Nenhum débito registrado.</p>}
            {historicoContas.map(conta=><article key={conta.id} className="pos-client-history-entry">
              <div className="pos-client-history-heading"><strong>{conta.vendaId==null?'Saldo anterior':'Venda #'+conta.vendaId}</strong><b>{moeda(conta.valorOriginal)}</b></div>
              <small>{conta.vendaId==null?'Registrado em ':'Compra em '}{dataHoraCliente(conta.vendaCriadaEm||conta.criadoEm)}</small>
              {conta.vendaId!=null && (conta.itens?.length ? conta.itens.map(item=><div className="pos-client-history-item" key={item.id}><span>{Number(item.quantidade).toLocaleString('pt-BR')} × {item.descricao} <small>({moeda(item.precoUnitario)}/un.)</small></span><b>{moeda(item.subtotal)}</b></div>):<small>Itens não disponíveis no registro original.</small>)}
              <div className="pos-client-history-heading"><small>Pago: {moeda(conta.valorPago)}</small><strong>Saldo: {moeda(conta.saldo)}</strong></div>
            </article>)}
            <h3>Pagamentos recebidos</h3>
            {!historicoRecebimentos.length&&<p>Nenhum pagamento registrado.</p>}
            {historicoRecebimentos.map(r=><article key={r.id} className="pos-client-history-entry"><div className="pos-client-history-heading"><strong>{formas.find(f=>f[0]===r.formaPagamento)?.[1]||r.formaPagamento}</strong><b>{moeda(r.valor)}</b></div><small>{dataHoraCliente(r.recebidoEm)}</small>{r.observacao&&<small>{r.observacao}</small>}</article>)}
          </>}
        </div>}
      </Dialog>
      <Dialog open={Boolean(clienteRecebimento) && !sessao?.conferenciaPendente} title="Receber pagamento a prazo" close={fecharRecebimentoCliente}>
        {clienteRecebimento && <form className="cash-closing-form pos-receber-form" onSubmit={salvarRecebimentoCliente}>
          <div className="pos-receber-resumo"><strong>{clienteRecebimento.nome}</strong><span>Saldo em aberto na Matriz</span><b>{moeda(clienteRecebimento.saldoDevedor)}</b></div>
          <div className="pos-receber-opcoes">
            <button type="button" className="secondary-button" disabled={salvandoRecebimento} onClick={()=>setValorRecebimento(numero(clienteRecebimento.saldoDevedor).toFixed(2).replace('.',','))}>Pagar total</button>
            <button type="button" className="secondary-button" disabled={salvandoRecebimento} onClick={()=>setValorRecebimento('')}>Pagar parcial</button>
          </div>
          <label>Valor recebido (R$)<CampoValor required autoFocus min={.01} value={valorRecebimento} onChange={setValorRecebimento} disabled={salvandoRecebimento}/></label>
          <label>Forma de pagamento<select required value={formaRecebimento} onChange={e=>setFormaRecebimento(e.target.value as FormaPagamento)} disabled={salvandoRecebimento}><option value="">Selecione a forma</option>{formas.filter(f=>f[0]!=='A_PRAZO').map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <div className="pos-receber-restante"><span>Saldo após recebimento</span><strong>{moeda(Math.max(0,numero(clienteRecebimento.saldoDevedor)-numero(valorRecebimento.replace(',','.'))))}</strong></div>
          <label>Observação (opcional)<input maxLength={400} value={observacaoRecebimento} onChange={e=>setObservacaoRecebimento(e.target.value)} disabled={salvandoRecebimento}/></label>
          <small>O pagamento será abatido dos débitos mais antigos. Não altera a venda atual.</small>
          {erroRecebimento&&<p className="pos-client-blocked" role="alert">{erroRecebimento}</p>}
          <button className="primary-button pos-confirmar-recebimento" type="submit" disabled={salvandoRecebimento || !formaRecebimento}>{salvandoRecebimento?'Registrando…':'Confirmar recebimento'}</button>
        </form>}
      </Dialog>
      <Dialog open={cadastroClienteAberto && podeCadastrarCliente(sessao?.operador) && !sessao?.conferenciaPendente && (!clienteLimite || !motivoLimiteIndisponivelPdv(true,sessao?.operador,clienteLimite))} title={clienteLimite?'Liberar ou alterar limite de crédito':'Cadastrar cliente a prazo'} close={()=>{if(!salvandoCliente){setCadastroClienteAberto(false);setClienteLimite(null);setSenhaLimite('');}}}>
        <form className="cash-closing-form pos-adjust-form" onSubmit={salvarClientePrazo}>
          {clienteLimite ? <div className="pos-credit-limit-summary"><strong>{clienteLimite.nome}</strong><span>Limite atual: <b>{moeda(clienteLimite.limiteCredito)}</b></span><span>Em aberto: <b>{moeda(clienteLimite.saldoDevedorGlobal ?? clienteLimite.saldoDevedor)}</b></span><span>Disponível: <b>{moeda(clienteLimite.limiteDisponivel)}</b></span></div> : <>
          <label>Nome (obrigatório)<input autoFocus required maxLength={150} minLength={2} disabled={salvandoCliente} value={cadastroCliente.nome} onChange={e=>setCadastroCliente({...cadastroCliente,nome:e.target.value})}/></label>
          <label>CPF (opcional)<input inputMode="numeric" maxLength={14} disabled={salvandoCliente} placeholder="000.000.000-00" value={cadastroCliente.cpf} onChange={e=>setCadastroCliente({...cadastroCliente,cpf:e.target.value})}/></label>
          <label>Telefone (opcional)<input type="tel" maxLength={16} disabled={salvandoCliente} placeholder="(43) 99999-9999" value={cadastroCliente.telefone} onChange={e=>setCadastroCliente({...cadastroCliente,telefone:e.target.value})}/></label>
          </>}
          <label>{clienteLimite?'Novo limite de crédito (R$)':'Limite de crédito inicial (R$)'}<CampoValor autoFocus={Boolean(clienteLimite)} required={Boolean(clienteLimite)} disabled={salvandoCliente} value={cadastroCliente.limiteCredito} onChange={limiteCredito=>setCadastroCliente({...cadastroCliente,limiteCredito})}/></label>
          {clienteLimite && <p className="pos-credit-limit-summary"><span>Disponível após alterar (descontado o saldo em aberto): <b>{moeda(Math.max(0,novoLimiteInformado-numero(clienteLimite.saldoDevedorGlobal ?? clienteLimite.saldoDevedor)))}</b></span></p>}
          {liberacaoAntecipadaLimite && <p className="pos-adjust-warning">Liberação antecipada: o cliente está bloqueado até quitar. Após a confirmação de Marcos, o novo limite substituirá o limite previsto após quitação. O saldo devedor continua em aberto.</p>}
          {exigeSenhaLimite && <label>Senha de autorização (4 dígitos)<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4} required autoComplete="off" value={senhaLimite} onChange={e=>setSenhaLimite(e.target.value.replace(/[^0-9]/g,'').slice(0,4))} disabled={salvandoCliente}/><small>Use a mesma senha de cancelamento cadastrada pela administração.</small></label>}
          <p className="pos-adjust-warning">{clienteLimite?'O novo limite será salvo imediatamente. O valor disponível desconta a dívida existente, cujo saldo não será alterado.':'O limite informado será liberado imediatamente para compras a prazo. Se deixar em branco, o limite será R$ 0,00.'}</p>
          {erroCliente && <p role="alert" className="pos-alert">{erroCliente}</p>}
          <button type="submit" className="primary-button" disabled={salvandoCliente || (exigeSenhaLimite && senhaLimite.length!==4)}>{salvandoCliente ? "Salvando…" : clienteLimite ? "Salvar e liberar limite" : "Salvar cliente"}</button>
        </form>
      </Dialog>
      <Dialog open={Boolean(itemPreco) && !sessao?.conferenciaPendente} title="Editar produto da Matriz" close={cancelarAjustePreco}>
        <form className="cash-closing-form pos-adjust-form" onSubmit={salvarAjustePreco}>
          <label>Nome do produto<input required maxLength={200} value={novoNome} onChange={e=>setNovoNome(e.target.value)} disabled={salvandoPreco}/></label>
          <p>Preço do catálogo da Matriz: <strong>{moeda(itemPreco?.precoUnitario)}</strong> por unidade.</p>
          <label>Novo preço de venda por unidade<CampoValor ref={inputNovoPreco} min={.01} required disabled={salvandoPreco} value={novoPreco} onChange={setNovoPreco}/></label>
          <p className="pos-adjust-warning" role="status">O nome será atualizado no catálogo compartilhado. O preço será salvo imediatamente apenas na Matriz, inclusive para as próximas vendas. Os outros mercados não serão alterados.</p>
          {erroPreco && <p role="alert" className="pos-alert">{erroPreco}</p>}
          <button type="submit" className="primary-button" disabled={salvandoPreco}>{salvandoPreco ? "Salvando…" : "Salvar preço da Matriz"}</button>
        </form>
      </Dialog>
      <Dialog open={Boolean(rapido) && !sessao?.conferenciaPendente} title={rapido?.ean ? "Cadastro rápido · Matriz" : "Cadastrar produto sem código"} close={()=>{if(!salvandoOperacao){cancelarProdutoPendente();setRapido(null);}}}><form className="cash-closing-form" onSubmit={salvarRapido}>{rapido?.ean ? <p>EAN: {rapido.ean}</p> : <p>O sistema criará um código interno. Nas próximas vendas, basta buscar o produto pelo nome.</p>}<label>Nome do produto<input required maxLength={200} value={rapidoNome} placeholder="Ex.: Pão francês unidade" onChange={e=>setRapidoNome(e.target.value)}/></label>{consultaEan && <p role="status">{consultaEan==='buscando' ? 'Consultando catálogo, notas fiscais e bases de produtos… Você já pode digitar o nome.' : consultaEan==='encontrado' ? <>Sugestão de nome: {origemEan}. Confira a embalagem antes de salvar.</> : <>{consultaEan==='indisponivel' ? 'Consulta indisponível no momento.' : 'Nome não localizado automaticamente.'} Digite para continuar. <button type="button" className="secondary-button" onClick={()=>setRapido(p=>p?{...p}:null)}>Consultar novamente</button></>}</p>}<label>Custo (opcional)<CampoValor value={rapidoCusto} onChange={setRapidoCusto}/></label><label>Venda na Matriz (obrigatório)<CampoValor required min={.01} value={rapidoVenda} onChange={setRapidoVenda}/></label>{erroOperacao&&<p role="alert">{erroOperacao}</p>}<button className="primary-button" type="submit" disabled={salvandoOperacao}>Salvar e adicionar à venda</button></form></Dialog>
      {sessao && <FechamentoCaixa open={fecharAberto && !vendaEmEspera} session={sessao} close={() => setFecharAberto(false)} onClosed={closed => { setFecharAberto(false); setUltimoFechamento(closed); setOperadorConfirmado(false); setOperadorEscolhido(''); limparVenda(); aplicarSessao(null); }} />}
    </div>
  );
}
