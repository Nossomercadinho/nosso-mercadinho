import { bancoCliente } from './database';

// Apenas expressões SQL estáticas do código; o texto do usuário deve ser parametrizado.
export function textoBuscaSql(expressao: string): string {
  const valor = `COALESCE(${expressao}, '')`;
  if (bancoCliente === 'postgres') {
    // PostgreSQL normaliza Unicode nativamente, sem depender da extensão unaccent.
    const marcas = Array.from({length: 0x70}, (_, i) => String.fromCharCode(0x0300 + i)).join('');
    return `LOWER(TRANSLATE(NORMALIZE(${valor}, NFD), '${marcas}', ''))`;
  }
  // SQLite LOWER é ASCII: converte letras latinas acentuadas dos dois casos.
  let texto = valor;
  const grupos = ['aáàâãä', 'eéèêë', 'iíìîï', 'oóòôõö', 'uúùûü', 'cç', 'nñ', 'yýÿ'];
  for (const grupo of grupos) {
    for (const letra of grupo.slice(1)) {
      for (const variante of [letra, letra.toUpperCase()]) {
        texto = `REPLACE(${texto}, '${variante}', '${grupo[0]}')`;
      }
    }
  }
  // Também aceita as formas Unicode decompostas mais comuns.
  for (const marca of '\u0300\u0301\u0302\u0303\u0308\u0327') {
    texto = `REPLACE(${texto}, '${marca}', '')`;
  }
  return `LOWER(${texto})`;
}
