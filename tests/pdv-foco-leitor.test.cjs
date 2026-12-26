const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: esperar } = require('node:timers/promises');

function eventos() {
  const ouvidores = new Map();
  return {
    addEventListener(nome, callback) {
      if (!ouvidores.has(nome)) ouvidores.set(nome, new Set());
      ouvidores.get(nome).add(callback);
    },
    removeEventListener(nome, callback) { ouvidores.get(nome)?.delete(callback); },
    emitir(nome, dados = {}) {
      const e = {
        defaultPrevented: false, propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        ...dados,
      };
      for (const callback of ouvidores.get(nome) || []) callback(e);
      return e;
    },
  };
}

test('leitor do PDV prepara e recupera foco sem clique, preservando edições e diálogos', async t => {
  const { instalarFocoLeitor } = await import('../frontend/src/services/focoLeitorPdv.ts');
  const anteriores = Object.fromEntries(['document', 'window', 'Element', 'HTMLInputElement'].map(k => [k, globalThis[k]]));
  const doc = Object.assign(eventos(), {
    activeElement: null, visibilityState: 'visible', janelaAtiva: false, dialogoAberto: false,
    hasFocus() { return this.janelaAtiva; },
    querySelector() { return this.dialogoAberto ? {} : null; },
  });
  const win = Object.assign(eventos(), {
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: callback => setTimeout(callback, 1),
    cancelAnimationFrame: clearTimeout,
  });
  class Elemento {
    constructor(tipo, { dentro = true, dialogo = false } = {}) {
      this.tipo = tipo; this.dentro = dentro; this.dialogo = dialogo; this.disabled = false;
    }
    closest(seletor) {
      if (seletor === '.pos') return this.dentro ? this : null;
      if (seletor === 'dialog') return this.dialogo ? this : null;
      return ['input', 'textarea', 'select'].includes(this.tipo) && seletor.includes(this.tipo) ? this : null;
    }
    focus() { doc.activeElement = this; }
  }
  class Input extends Elemento {
    constructor(type = 'text') { super('input'); this.type = type; }
  }
  Object.assign(globalThis, {document:doc,window:win,Element:Elemento,HTMLInputElement:Input});
  const leitor = new Input(), dinheiro = new Input('number'), observacao = new Elemento('textarea');
  const botao = new Elemento('button'), corpo = new Elemento('body',{dentro:false});
  let ativo = false;
  const caracteres = [], pausaLeitorAtalho = { current:false };
  const limpar = instalarFocoLeitor({
    obterInput: () => leitor, obterPagamentos: () => ({contains: el => el === botao}),
    pausaLeitorAtalho, informarFoco: valor => { ativo = valor; },
    receberCaractere: valor => caracteres.push(valor),
  });
  t.after(() => { limpar(); Object.assign(globalThis, anteriores); });
  assert.equal(doc.activeElement, leitor, 'Prepara o foco antes de a janela ser ativada');
  assert.equal(ativo, false, 'Não sinaliza leitor ativo enquanto a janela não está ativa');
  doc.janelaAtiva = true; win.emitir('focus');
  assert.equal(ativo, true);
  assert.equal(doc.emitir('mousedown',{target:botao,button:0}).defaultPrevented,true,'Botão não retira o cursor');
  assert.equal(doc.emitir('mousedown',{target:dinheiro,button:0}).defaultPrevented,false,'Campo editável permite clique');
  dinheiro.focus(); await esperar(120);
  assert.equal(doc.activeElement,dinheiro,'Digitação de dinheiro preservada');
  doc.emitir('keydown',{key:'2'}); assert.deepEqual(caracteres,[]);
  assert.equal(doc.emitir('keydown',{key:'Enter'}).defaultPrevented,true);
  assert.equal(doc.activeElement,leitor);
  observacao.focus(); await esperar(120); assert.equal(doc.activeElement,observacao);
  doc.emitir('keydown',{key:'Escape'}); assert.equal(doc.activeElement,leitor);
  botao.focus(); pausaLeitorAtalho.current = true; await esperar(120);
  assert.equal(doc.activeElement,botao,'Atalho de pagamento mantém foco durante escolha');
  doc.emitir('click',{target:botao}); assert.equal(doc.activeElement,leitor);
  corpo.focus(); const primeiro = doc.emitir('keydown',{key:'7'});
  assert.equal(primeiro.defaultPrevented,true); assert.equal(doc.activeElement,leitor); assert.deepEqual(caracteres,['7']);
  corpo.focus(); doc.emitir('keydown',{key:'C'}); assert.deepEqual(caracteres,['7','C']);
  doc.dialogoAberto = true; dinheiro.focus(); await esperar(120); assert.equal(doc.activeElement,dinheiro);
  assert.equal(doc.emitir('keydown',{key:'Escape'}).defaultPrevented,false,'Não intercepta teclado do modal');
  doc.dialogoAberto = false; corpo.focus(); await esperar(120); assert.equal(doc.activeElement,leitor);
  doc.visibilityState = 'hidden'; corpo.focus(); await esperar(120); assert.equal(doc.activeElement,corpo);
  doc.visibilityState = 'visible'; doc.emitir('visibilitychange'); assert.equal(doc.activeElement,leitor);
  win.emitir('blur'); assert.equal(ativo,false);
  limpar(); corpo.focus(); await esperar(130); assert.equal(doc.activeElement,corpo,'Não altera foco depois de sair da tela');
});
