import { Router } from 'express';
import { permitirPerfis, type RequestAutenticada } from '../middleware/auth.middleware';
import { buscarAnexo, listarAnexos, salvarAnexo, tipoAnexoValido, validarAnexo } from '../services/financeiro-anexos.service';

const router = Router({ mergeParams: true });
router.use(permitirPerfis('ADMINISTRADOR', 'CEO', 'OPERADOR'));

router.get('/', async (req: RequestAutenticada, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, erro: 'Conta inválida.' });
    const anexos = await listarAnexos(id);
    if (anexos === null) return res.status(404).json({ sucesso: false, erro: 'Conta a pagar não encontrada.' });
    return res.json({ sucesso: true, anexos });
  } catch (error) { next(error); }
});

router.get('/:tipo', async (req: RequestAutenticada, res, next) => {
  try {
    const id = Number(req.params.id);
    const tipo = req.params.tipo;
    if (!Number.isSafeInteger(id) || id <= 0 || !tipoAnexoValido(tipo))
      return res.status(400).json({ sucesso: false, erro: 'Anexo inválido.' });
    const anexo = await buscarAnexo(id, tipo);
    if (!anexo) return res.status(404).json({ sucesso: false, erro: 'Anexo não encontrado.' });
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.attachment(anexo.nome);
    res.type('application/octet-stream');
    return res.send(Buffer.from(anexo.conteudo_base64, 'base64'));
  } catch (error) { next(error); }
});

router.put('/:tipo', async (req: RequestAutenticada, res, next) => {
  const id = Number(req.params.id);
  const tipo = req.params.tipo;
  if (!Number.isSafeInteger(id) || id <= 0 || !tipoAnexoValido(tipo))
    return res.status(400).json({ sucesso: false, erro: 'Anexo inválido.' });
  if (!req.usuario) return res.status(401).json({ sucesso: false, erro: 'Não autenticado.' });
  const anterior = req.body?.anterior;
  if (anterior !== null && (typeof anterior !== 'string' || anterior.length > 40))
    return res.status(400).json({ sucesso: false, erro: 'Versão do anexo inválida.' });
  let arquivo: ReturnType<typeof validarAnexo>;
  try { arquivo = validarAnexo(req.body); }
  catch (error) { return res.status(400).json({ sucesso: false, erro: (error as Error).message }); }
  try {
    const gravado = await salvarAnexo(id, tipo, arquivo, req.usuario.id, anterior);
    if (!gravado) return res.status(409).json({ sucesso: false, erro: 'Conta indisponível ou anexo alterado. Atualize e tente novamente.' });
    return res.json({ sucesso: true });
  } catch (error) { next(error); }
});

export default router;
