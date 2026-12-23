import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import { resumirContasVencidas } from '../services/financeiroVencimentos';
import type { ContaVencimento, ResumoContasVencidas } from '../services/financeiroVencimentos';
import { useDadosCompartilhados } from '../hooks/useDadosCompartilhados';
import './AlertaContasVencidas.css';

export default function AlertaContasVencidas({ resumo, escopo, abrir }: {
  resumo: ResumoContasVencidas;
  escopo: string;
  abrir: () => void;
}) {
  if (!resumo.quantidade) return null;
  const saldo = resumo.saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  return (
    <section className="contas-vencidas-alerta" aria-label="Alerta de contas vencidas">
      <span className="contas-vencidas-alerta-icone" aria-hidden="true">!</span>
      <div className="contas-vencidas-alerta-texto" role="status" aria-live="polite">
        <strong>{resumo.quantidade === 1 ? '1 conta vencida' : `${resumo.quantidade} contas vencidas`}</strong>
        <span><b>{saldo}</b> em aberto · {escopo}</span>
      </div>
      <button type="button" onClick={abrir}>Ver contas vencidas</button>
    </section>
  );
}

/** Visible outside Financeiro for users with access to financial operations.
 * The authenticated list keeps the same unit permissions as the main module. */
export function AlertaContasVencidasGlobal({ consolidado, lojaId, escopo, abrir }: {
  consolidado: boolean;
  lojaId: number | null;
  escopo: string;
  abrir: () => void;
}) {
  const [resumo, setResumo] = useState<ResumoContasVencidas | null>(null);
  const versao = useRef(0);

  async function carregar() {
    const consulta = ++versao.current;
    try {
      const contas: ContaVencimento[] = [];
      let pagina: ContaVencimento[];
      do {
        const params = new URLSearchParams({ tipo: 'SAIDA', status: 'PENDENTE', limite: '2000', offset: String(contas.length) });
        if (consolidado) params.set('consolidado', '1');
        const resposta = await apiFetch(`/api/financeiro?${params}`);
        if (!resposta.ok) throw new Error('Consulta indisponível');
        const dados = await resposta.json();
        if (!dados.sucesso || !Array.isArray(dados.lancamentos)) throw new Error('Consulta indisponível');
        pagina = dados.lancamentos;
        contas.push(...pagina);
      } while (pagina.length === 2000 && consulta === versao.current);
      if (consulta === versao.current) setResumo(resumirContasVencidas(contas));
    } catch {
      // Failure is not evidence of zero overdue bills.
      if (consulta === versao.current) setResumo(null);
    }
  }

  useDadosCompartilhados(carregar);
  useEffect(() => {
    setResumo(null);
    void carregar();
    return () => { versao.current++; };
  }, [consolidado, lojaId]);

  return resumo ? <AlertaContasVencidas resumo={resumo} escopo={escopo} abrir={abrir} /> : null;
}
