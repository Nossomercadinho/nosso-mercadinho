import db from '../database/database';
import { comBloqueioBanco } from './caixas.service';
import { escopoLojaSql } from './escopo-lojas.service';

export const LIMITE_ANEXO = 3 * 1024 * 1024;
export type TipoAnexo = 'BOLETO' | 'NOTA_FISCAL';

export function tipoAnexoValido(tipo: unknown): tipo is TipoAnexo {
  return tipo === 'BOLETO' || tipo === 'NOTA_FISCAL';
}

export function validarAnexo(body: any) {
  const base64 = body?.conteudo;
  if (typeof base64 !== 'string' || !base64 || base64.length > Math.ceil(LIMITE_ANEXO / 3) * 4)
    throw new Error('Selecione um PDF ou uma foto de até 3 MB.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0)
    throw new Error('Arquivo inválido.');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > LIMITE_ANEXO || bytes.toString('base64') !== base64)
    throw new Error('Arquivo inválido ou maior que 3 MB.');

  // Determine the type from the bytes, never trust the browser-supplied MIME.
  let mime: string;
  let ext: string;
  if (bytes.subarray(0, 5).toString() === '%PDF-') {
    mime = 'application/pdf'; ext = 'pdf';
  } else if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    mime = 'image/jpeg'; ext = 'jpg';
  } else if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    mime = 'image/png'; ext = 'png';
  } else if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') {
    mime = 'image/webp'; ext = 'webp';
  } else {
    throw new Error('Formato não aceito. Use PDF, JPG, PNG ou WEBP.');
  }
  const limpo = String(body?.nome || 'documento').replace(/[^\p{L}\p{N} ._()-]/gu, '_').trim()
    .replace(/\.[^.]*$/, '').replace(/^\.+/, '').slice(0, 120).trim();
  return { nome: (limpo || 'documento') + '.' + ext, mime, tamanho: bytes.length, conteudo: base64 };
}

function buscar<T>(sql: string, params: unknown[]): Promise<T | undefined> {
  return new Promise((resolve, reject) => db.get(sql, params, (erro, row) => erro ? reject(erro) : resolve(row as T | undefined)));
}

function listar<T>(sql: string, params: unknown[]): Promise<T[]> {
  return new Promise((resolve, reject) => db.all(sql, params, (erro, rows) => erro ? reject(erro) : resolve(rows as T[])));
}

type AnexoMeta = {
  tipo: TipoAnexo; nome: string; mime: string; tamanho: number; atualizado_em: string; usuario_id: number | null;
};
type AnexoCompleto = AnexoMeta & { conteudo_base64: string };

// The middleware runs the authenticated user's scope. Repeat it in the SQL
// so the file is never reachable through a manipulated ID or other store.
function escopoConta() {
  return "fl.tipo = 'SAIDA' AND " + escopoLojaSql('fl.loja_id');
}

export async function listarAnexos(id: number) {
  const conta = await buscar('SELECT fl.id FROM financeiro_lancamentos fl WHERE fl.id = ? AND ' + escopoConta(), [id]);
  if (!conta) return null;
  return listar<AnexoMeta>(`SELECT a.tipo, a.nome, a.mime, a.tamanho, a.atualizado_em, a.usuario_id
    FROM financeiro_anexos a JOIN financeiro_lancamentos fl ON fl.id = a.lancamento_id
    WHERE fl.id = ? AND ${escopoConta()} ORDER BY a.tipo`, [id]);
}

export function buscarAnexo(id: number, tipo: TipoAnexo) {
  return buscar<AnexoCompleto>(`SELECT a.tipo, a.nome, a.mime, a.tamanho, a.atualizado_em, a.usuario_id, a.conteudo_base64
    FROM financeiro_anexos a JOIN financeiro_lancamentos fl ON fl.id = a.lancamento_id
    WHERE fl.id = ? AND a.tipo = ? AND ${escopoConta()}`, [id, tipo]);
}

export async function salvarAnexo(id: number, tipo: TipoAnexo, arquivo: ReturnType<typeof validarAnexo>, usuarioId: number, anterior: string | null) {
  return comBloqueioBanco(async () => {
    const atualizado = new Date().toISOString();
    // Conditional upsert prevents concurrent operators from accidentally replacing
    // a newer document. No payment, amount or due-date field is modified.
    const changes = await new Promise<number>((resolve, reject) => db.run(`
      INSERT INTO financeiro_anexos (lancamento_id, tipo, nome, mime, tamanho, conteudo_base64, usuario_id, atualizado_em)
      SELECT fl.id, ?, ?, ?, ?, ?, ?, ? FROM financeiro_lancamentos fl
      WHERE fl.id = ? AND ${escopoConta()}
        AND (? = 0 OR EXISTS (SELECT 1 FROM financeiro_anexos a WHERE a.lancamento_id = fl.id AND a.tipo = ? AND a.atualizado_em = ?))
      ON CONFLICT (lancamento_id, tipo) DO UPDATE SET
        nome = excluded.nome, mime = excluded.mime, tamanho = excluded.tamanho,
        conteudo_base64 = excluded.conteudo_base64, usuario_id = excluded.usuario_id, atualizado_em = excluded.atualizado_em
      WHERE financeiro_anexos.atualizado_em = ?
    `, [tipo, arquivo.nome, arquivo.mime, arquivo.tamanho, arquivo.conteudo, usuarioId, atualizado, id, anterior ? 1 : 0, tipo, anterior, anterior],
    function (erro) { erro ? reject(erro) : resolve(this.changes); }));
    return changes > 0;
  });
}
