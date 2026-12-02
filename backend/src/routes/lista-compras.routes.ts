import { Router } from 'express';
import db from '../database/database';
import type { RequestAutenticada } from '../middleware/auth.middleware';
import { prepararCustoReal } from '../services/compras-schema.service';

const router = Router();
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const MAX_CUSTO = 999_999_999_999;

router.get('/', async (req: RequestAutenticada, res, next) => {
  const loja = req.lojaAtivaId;
  if (!loja) return res.status(400).json({ erro: 'Selecione a unidade.' });

  await prepararCustoReal();
  res.set('Cache-Control', 'no-store');
  db.all(`
    SELECT item.id, item.produto, item.quantidade, item.quantidade_comprada, item.pego, item.custo_centavos, item.versao,
      (SELECT anterior.custo_centavos FROM lista_compras_itens anterior
       WHERE anterior.loja_id = item.loja_id AND anterior.produto_chave = item.produto_chave
         AND anterior.arquivado_em IS NOT NULL AND anterior.pego = 1
         AND anterior.custo_centavos IS NOT NULL
       ORDER BY anterior.arquivado_em DESC, anterior.id DESC LIMIT 1) AS custo_anterior_centavos,
      (SELECT h.custo_novo FROM compras_custos_historico h
       WHERE h.loja_id = item.loja_id AND h.custo_novo IS NOT NULL
         AND h.produto_id = (
           SELECT MIN(p.id) FROM produtos p WHERE LOWER(p.nome) = LOWER(item.produto)
           HAVING COUNT(*) = 1
         )
       ORDER BY h.id DESC LIMIT 1) AS custo_cadastrado
    FROM lista_compras_itens item
    WHERE item.loja_id = ? AND item.arquivado_em IS NULL
    ORDER BY item.pego, item.produto, item.id
  `, [loja], (erro, linhas) => {
    if (erro) return next(erro);
    return res.json({ itens: linhas.map(linha => ({
      id: linha.id,
      produto: linha.produto,
      quantidade: Number(linha.quantidade),
      quantidade_comprada: linha.quantidade_comprada == null ? null : Number(linha.quantidade_comprada),
      pego: Number(linha.pego) === 1,
      custo_centavos: linha.custo_centavos == null ? null : Number(linha.custo_centavos),
      versao: Number(linha.versao),
      custo_anterior_centavos: linha.custo_anterior_centavos == null
        ? Math.round(Number(linha.custo_cadastrado) * 100) || null
        : Number(linha.custo_anterior_centavos),
    })) });
  });
});

router.put('/:id', (req: RequestAutenticada, res, next) => {
  const id = req.params.id;
  const loja = req.lojaAtivaId;
  if (!loja || typeof id !== 'string' || !UUID.test(id)) {
    return res.status(400).json({ erro: 'Confira a unidade e o item.' });
  }
  const { acao, quantidade = 1, quantidadeComprada, versao, pego, custo } = req.body ?? {};
  let sql: string;
  let valores: unknown[];
  if (acao === 'adicionar') {
    const produto = typeof req.body.produto === 'string' ? req.body.produto.trim().replace(/\s+/g, ' ') : '';
    if (!produto || produto.length > 160 || typeof quantidade !== 'number' || !Number.isFinite(quantidade)
        || quantidade < 0.001 || quantidade > 999999) {
      return res.status(400).json({ erro: 'Informe o produto e uma quantidade válida.' });
    }
    const chave = produto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    sql = `INSERT INTO lista_compras_itens (id, loja_id, produto, produto_chave, quantidade)
           VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`;
    valores = [id, loja, produto, chave, quantidade];
  } else {
    if (!Number.isInteger(versao) || versao < 1 || versao >= 2_147_483_647) {
      return res.status(400).json({ erro: 'Atualize a lista e tente novamente.' });
    }
    const filtro = 'WHERE loja_id = ? AND id = ? AND versao = ? AND arquivado_em IS NULL';
    if (acao === 'marcar' && typeof pego === 'boolean') {
      sql = `UPDATE lista_compras_itens SET pego = ?, versao = versao + 1 ${filtro}`;
      valores = [Number(pego), loja, id, versao];
    } else if (acao === 'registrar_compra') {
      if (typeof quantidadeComprada !== 'number' || !Number.isFinite(quantidadeComprada)
          || quantidadeComprada < 0.001 || quantidadeComprada > 999999
          || Number(quantidadeComprada.toFixed(3)) !== quantidadeComprada
          || !Number.isSafeInteger(custo) || custo <= 0 || custo > MAX_CUSTO) {
        return res.status(400).json({ erro: 'Confira a quantidade comprada e o custo unitário.' });
      }
      sql = `UPDATE lista_compras_itens
             SET quantidade_comprada = ?, custo_centavos = ?, pego = 1, versao = versao + 1 ${filtro}`;
      valores = [quantidadeComprada, custo, loja, id, versao];
    } else if (acao === 'custo' && Number.isSafeInteger(custo) && custo > 0 && custo <= MAX_CUSTO) {
      sql = `UPDATE lista_compras_itens SET custo_centavos = ?, versao = versao + 1 ${filtro}`;
      valores = [custo, loja, id, versao];
    } else if (acao === 'arquivar') {
      sql = `UPDATE lista_compras_itens SET arquivado_em = ?, versao = versao + 1 ${filtro}`;
      valores = [new Date().toISOString(), loja, id, versao];
    } else {
      return res.status(400).json({ erro: 'Confira a ação e o valor informado.' });
    }
  }
  db.run(sql, valores, function (erro) {
    if (erro) return next(erro);
    if (this.changes) return res.json({ sucesso: true });
    if (acao === 'adicionar') {
      // The same request can be retried when the response is lost.
      return db.get('SELECT id FROM lista_compras_itens WHERE id = ? AND loja_id = ?', [id, loja], (falha, item) => {
        if (falha) return next(falha);
        if (item) return res.json({ sucesso: true });
        return res.status(409).json({ erro: 'Esse produto já está na lista da unidade.' });
      });
    }
    return res.status(409).json({ erro: 'Este item foi atualizado em outro aparelho. Confira a lista e tente novamente.' });
  });
});

export default router;
