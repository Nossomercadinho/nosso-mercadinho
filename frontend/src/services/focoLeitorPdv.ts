type ConfiguracaoLeitor = {
  obterInput: () => HTMLInputElement | null;
  obterPagamentos: () => HTMLElement | null;
  pausaLeitorAtalho: { current: boolean };
  informarFoco: (foco: boolean) => void;
  receberCaractere: (caractere: string) => void;
};

// Instala o comportamento de foco do PDV enquanto a tela aceita produtos.
export function instalarFocoLeitor({
  obterInput, obterPagamentos, pausaLeitorAtalho, informarFoco, receberCaractere,
}: ConfiguracaoLeitor): () => void {
  pausaLeitorAtalho.current = false;
  const editavel = (el: Element | null) =>
    Boolean(el?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'));
  const campoDisponivel = () => {
    const input = obterInput();
    return input && !input.disabled && !document.querySelector('dialog[open]') && document.visibilityState !== 'hidden' ? input : null;
  };
  const focarLeitor = (forcar = false) => {
    const input = campoDisponivel();
    if (!input) return;
    const ativo = document.activeElement;
    if (!forcar && ativo !== input && (editavel(ativo) || (pausaLeitorAtalho.current && obterPagamentos()?.contains(ativo)))) return;
    // Não condicionar focus() a document.hasFocus(): o app pode estar
    // sendo aberto/reativado e o foco deve estar preparado antes do clique.
    if (ativo !== input) input.focus({preventScroll:true});
    informarFoco(document.activeElement === input && document.hasFocus());
  };
  let timer: number | undefined;
  let frame: number | undefined;
  const agendarFoco = (forcar = false) => {
    window.clearTimeout(timer);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(() => focarLeitor(forcar));
    timer = window.setTimeout(() => focarLeitor(forcar), 35);
  };
  const alvoDaVenda = (alvo: EventTarget | null): alvo is Element =>
    alvo instanceof Element && Boolean(alvo.closest('.pos')) && !alvo.closest('dialog');
  const manterFocoNoClique = (event: MouseEvent) => {
    const input = campoDisponivel();
    if (!input || document.activeElement !== input || event.button !== 0 || !alvoDaVenda(event.target)) return;
    // Botões continuam recebendo o clique, mas não retiram o cursor do
    // leitor. Campos, rótulos e controles editáveis mantêm o comportamento normal.
    if (!event.target.closest('input, textarea, select, label, [contenteditable], [role="textbox"]')) event.preventDefault();
  };
  const clique = (event: MouseEvent) => {
    const alvo = event.target;
    if (!alvoDaVenda(alvo)) return;
    pausaLeitorAtalho.current = false;
    if (alvo.closest('input, textarea, select, label, [contenteditable], [role="textbox"]')) return;
    focarLeitor(true);
    agendarFoco();
  };
  const leituraForaDoCampo = (event: KeyboardEvent) => {
    const input = campoDisponivel();
    const ativo = document.activeElement;
    if (!input || ativo === input || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (editavel(ativo)) {
      // Esc encerra a edição; Enter conclui a digitação de valores.
      if (event.key === 'Escape' || (event.key === 'Enter' && ativo instanceof HTMLInputElement && (ativo.type === 'number' || ativo.getAttribute?.('data-valor-monetario') === 'true'))) {
        event.preventDefault();
        pausaLeitorAtalho.current = false;
        focarLeitor(true);
      }
      return;
    }
    // Captura o primeiro caractere de uma leitura ou de uma busca por nome,
    // mesmo se a janela acabou de recuperar o foco ou um botão estiver ativo.
    if (event.key.length !== 1 || event.key === ' ') return;
    event.preventDefault();
    event.stopPropagation();
    pausaLeitorAtalho.current = false;
    input.focus({preventScroll:true});
    receberCaractere(event.key);
  };
  const voltarAposEdicao = (event: FocusEvent) => {
    const proximo = event.relatedTarget;
    if (proximo instanceof Element && editavel(proximo)) return;
    agendarFoco();
  };
  const perderFocoDaJanela = () => informarFoco(false);
  const voltarFocoDaJanela = () => {
    pausaLeitorAtalho.current = false;
    focarLeitor();
    agendarFoco();
  };
  // Foco imediato no primeiro render da venda; novas tentativas após
  // o fechamento de diálogos, a reabertura da janela e a atualização do DOM.
  focarLeitor(true);
  agendarFoco();
  const vigia = window.setInterval(() => focarLeitor(), 100);
  document.addEventListener('mousedown', manterFocoNoClique, true);
  document.addEventListener('click', clique);
  document.addEventListener('focusout', voltarAposEdicao);
  document.addEventListener('keydown', leituraForaDoCampo, true);
  document.addEventListener('visibilitychange', voltarFocoDaJanela);
  window.addEventListener('pageshow', voltarFocoDaJanela);
  window.addEventListener('focus', voltarFocoDaJanela);
  window.addEventListener('blur', perderFocoDaJanela);
  return () => {
    window.clearTimeout(timer);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    window.clearInterval(vigia);
    document.removeEventListener('mousedown', manterFocoNoClique, true);
    document.removeEventListener('click', clique);
    document.removeEventListener('focusout', voltarAposEdicao);
    document.removeEventListener('keydown', leituraForaDoCampo, true);
    document.removeEventListener('visibilitychange', voltarFocoDaJanela);
    window.removeEventListener('pageshow', voltarFocoDaJanela);
    window.removeEventListener('focus', voltarFocoDaJanela);
    window.removeEventListener('blur', perderFocoDaJanela);
  };
}
