import { Router } from 'express';
import db from '../database/database';
import type { RequestAutenticada } from '../middleware/auth.middleware';

const router = Router();
const unidades = ['Maison', 'Saveiros', 'Golf Ville', 'Santa Paula'];
const categorias = ['Materiais de obra', 'Mão de obra', 'Mobiliário', 'Equipamentos', 'Tecnologia e PDV', 'Comunicação visual', 'Frete', 'Estoque inicial', 'Outros'];

router.use((req: RequestAutenticada, res, next) => {
  if (req.lojaAtivaId !== 1) {
    return res.status(403).json({ sucesso: false, erro: 'O controle de implantação exige acesso à Matriz.' });
  }
  next();
});

router.get('/', (_req, res, next) => {
  db.all(
    `SELECT id, unidade, categoria, data, descricao, fornecedor,
            valor_centavos, versao
     FROM custos_implantacao ORDER BY data DESC, id`,
    [],
    (erro, linhas) => {
      if (erro) return next(erro);
      return res.json({
        sucesso: true,
        unidades,
        categorias,
        registros: linhas.map(linha => ({
          ...linha,
          valor_centavos: Number(linha.valor_centavos),
          versao: Number(linha.versao),
        })),
      });
    },
  );
});

router.put('/:id', (req: RequestAutenticada, res, next) => {
  const { id } = req.params;
  const { unidade, categoria, data, valor_centavos, versao } = req.body ?? {};
  const descricao = typeof req.body?.descricao === 'string' ? req.body.descricao.trim() : '';
  const fornecedor = typeof req.body?.fornecedor === 'string' ? req.body.fornecedor.trim() : '';
  const dataIso = typeof data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data)
    ? new Date(data + 'T00:00:00Z') : new Date(NaN);

  if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)
      || !unidades.includes(unidade) || !categorias.includes(categoria)
      || !Number.isFinite(dataIso.getTime()) || dataIso.toISOString().slice(0, 10) !== data
      || !descricao || descricao.length > 240 || fornecedor.length > 160
      || !Number.isSafeInteger(valor_centavos) || valor_centavos < 1 || valor_centavos > 999_999_999_999
      || !Number.isInteger(versao) || versao < 0 || versao >= 2_147_483_647) {
    return res.status(400).json({ sucesso: false, erro: 'Confira os dados da despesa.' });
  }

  const valores = [unidade, categoria, data, descricao, fornecedor, valor_centavos, req.usuario!.id];
  const sql = versao === 0
    ? `INSERT INTO custos_implantacao
       (unidade, categoria, data, descricao, fornecedor, valor_centavos, atualizado_por, id, versao)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT (id) DO NOTHING`
    : `UPDATE custos_implantacao
       SET unidade = ?, categoria = ?, data = ?, descricao = ?, fornecedor = ?,
           valor_centavos = ?, atualizado_por = ?, versao = versao + 1
       WHERE id = ? AND versao = ?`;

  db.run(sql, versao === 0 ? [...valores, id] : [...valores, id, versao], function (erro) {
    if (erro) return next(erro);
    if (!this.changes) {
      return res.status(409).json({ sucesso: false, erro: 'O lançamento já foi gravado ou alterado. Atualize a lista e confira o registro.' });
    }
    return res.json({ sucesso: true });
  });
});

export default router;
