// Leituras são identificadas pela ocorrência, não pelo código: bipar duas
// vezes o mesmo EAN representa duas unidades, não uma requisição duplicada.
export type LeituraPdv<T> = { id: number; codigo: string; produto?: T };
export type FalhaLeituraPdv<T> = { leitura: LeituraPdv<T>; mensagem: string };
export type FilaLeiturasPdv<T> = { pendentes: LeituraPdv<T>[]; falhas: FalhaLeituraPdv<T>[] };
export function filaVazia<T>(): FilaLeiturasPdv<T> { return { pendentes: [], falhas: [] }; }
export function enfileirarLeitura<T>(fila: FilaLeiturasPdv<T>, leitura: LeituraPdv<T>): FilaLeiturasPdv<T> {
  return {...fila, pendentes: [...fila.pendentes, leitura]};
}
export function concluirLeitura<T>(fila: FilaLeiturasPdv<T>, id: number, mensagem?: string): FilaLeiturasPdv<T> {
  const leitura = fila.pendentes[0];
  if (!leitura || leitura.id !== id) return fila;
  return {pendentes: fila.pendentes.slice(1), falhas: mensagem ? [...fila.falhas, {leitura, mensagem}] : fila.falhas};
}
export function resolverFalhaLeitura<T>(fila: FilaLeiturasPdv<T>, id: number, repetir: boolean): FilaLeiturasPdv<T> {
  const falha = fila.falhas.find(f => f.leitura.id === id);
  if (!falha) return fila;
  return {pendentes: repetir ? [...fila.pendentes, falha.leitura] : fila.pendentes, falhas: fila.falhas.filter(f => f.leitura.id !== id)};
}

// A consulta de uma ocorrência é cancelável (mudança de tela ou pausa para
// informar preço). O prazo evita uma consulta travada segurar a fila para sempre.
export function iniciarConsultaLeitura<T>(
  leitura: LeituraPdv<T>,
  buscar: (codigo: string, signal: AbortSignal) => Promise<T>,
  sucesso: (leitura: LeituraPdv<T>, produto: T) => void,
  falha: (leitura: LeituraPdv<T>, mensagem: string) => void,
  prazoMs = 15000,
): () => void {
  const controller = new AbortController();
  let ativo = true;
  const timer = setTimeout(() => {
    if (!ativo) return;
    ativo = false;
    controller.abort();
    falha(leitura, 'A consulta demorou. Tente novamente.');
  }, prazoMs);
  void Promise.resolve().then(async () => {
    if (!ativo) return;
    try {
      const produto = leitura.produto ?? await buscar(leitura.codigo, controller.signal);
      if (!ativo) return;
      ativo = false;
      sucesso(leitura, produto);
    } catch (erro: unknown) {
      if (!ativo) return;
      ativo = false;
      falha(leitura, erro instanceof Error ? erro.message : 'Não foi possível consultar o produto.');
    } finally {
      clearTimeout(timer);
    }
  });
  return () => { ativo = false; clearTimeout(timer); controller.abort(); };
}
