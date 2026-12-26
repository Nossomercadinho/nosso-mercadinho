// A digitação trabalha em centavos: 1 → 0,01; 1499 → 14,99.
// O estado continua usando ponto decimal, consumido pelas APIs existentes.
export function valorDigitado(texto: string): string | null {
  if (texto.trim()==='') return '';
  if (!/^[\d.,]+$/.test(texto.trim())) return null;
  const digitos=texto.replace(/\D/g,'').replace(/^0+(?=\d)/,'');
  if (!digitos) return '';
  const centavos=digitos.padStart(3,'0');
  return centavos.slice(0,-2)+'.'+centavos.slice(-2);
}
export function exibirValorMonetario(valor: string): string {
  if (!valor) return '';
  const numero=Number(valor.replace(',','.'));
  if (!Number.isFinite(numero)) return '';
  return numero.toLocaleString('pt-BR',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2});
}
