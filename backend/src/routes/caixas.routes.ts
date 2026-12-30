import { Router } from 'express';
import { autorizarModulo, RequestAutenticada } from '../middleware/auth.middleware';
import { obterUsuarioAcesso } from '../services/acessos.service';
import { abrirCaixa, fecharCaixa, contextoCaixas, listarSessoesCaixa, detalheSessaoCaixa, selecionarOperadorCaixa, movimentarCaixa, configurarOperadores, statusConferencia, conferirCaixaProgramado, historicoVendasPdv, relatorioTicketMedioPdv } from '../services/caixas.service';

import { configurarSenhaCancelamento, cancelarVendaPdv } from '../services/cancelamento-vendas.service';

const router = Router();
router.use(autorizarModulo('pdv', 'caixas'));
async function usuario(req: RequestAutenticada) {
  const acesso = await obterUsuarioAcesso(Number(req.usuario?.id));
  if (!acesso) throw new Error('Usuário não encontrado ou inativo.');
  return acesso;
}
router.get('/contexto', async (req: RequestAutenticada, res) => {
  try { res.json({ sucesso: true, ...await contextoCaixas(await usuario(req)) }); }
  catch (e: any) { res.status(400).json({ sucesso: false, erro: e.message }); }
});
router.put('/operadores', autorizarModulo('pdv'), async (req: RequestAutenticada, res) => {
  try { const acesso=await usuario(req); const operadores=await configurarOperadores(acesso,Number(req.body?.lojaId),req.body?.nomes,req.body?.loginCaixa); const contexto=await contextoCaixas(acesso); res.json({ sucesso:true, operadores, loginCaixa:contexto.loginCaixa });}
  catch(e:any) {res.status(400).json({sucesso:false,erro:e.message});}
});
router.put('/senha-cancelamento', autorizarModulo('pdv'), async (req: RequestAutenticada,res) => {
  try { await configurarSenhaCancelamento(await usuario(req),Number(req.body?.lojaId),req.body?.senha);res.json({sucesso:true}); }
  catch(e:any) {res.status(400).json({sucesso:false,erro:e.message});}
});
router.post('/historico-vendas/:id/cancelar', autorizarModulo('pdv'), async (req: RequestAutenticada,res) => {
  try { res.json(await cancelarVendaPdv(await usuario(req),Number(req.params.id),req.body||{})); }
  catch(e:any) {res.status(400).json({sucesso:false,erro:e.message});}
});
router.get('/', async (req: RequestAutenticada, res) => {
  try {
    const lojaId = req.query.lojaId ? Number(req.query.lojaId) : undefined;
    if (lojaId !== undefined && (!Number.isSafeInteger(lojaId) || lojaId < 1)) throw new Error('Mercado inválido.');
    res.json({ sucesso: true, sessoes: await listarSessoesCaixa(await usuario(req), lojaId) });
  } catch (e: any) { res.status(400).json({ sucesso: false, erro: e.message }); }
});
router.post('/abrir', autorizarModulo('pdv'), async (req: RequestAutenticada, res) => {
  try { res.status(201).json({ sucesso: true, sessao: await abrirCaixa(await usuario(req), req.body || {}) }); }
  catch (e: any) { res.status(400).json({ sucesso: false, erro: e.message }); }
});
router.get('/:id/conferencia', autorizarModulo('pdv'), async (req: RequestAutenticada, res) => {
  try { res.json({sucesso:true,...await statusConferencia(await usuario(req),Number(req.params.id))}); }
  catch(e:any) {res.status(400).json({sucesso:false,erro:e.message});}
});
router.post('/:id/conferencia', autorizarModulo('pdv'), async (req: RequestAutenticada, res) => {
  try { res.json({sucesso:true,...await conferirCaixaProgramado(await usuario(req),Number(req.params.id),req.body||{})}); }
  catch(e:any) {res.status(400).json({sucesso:false,erro:e.message});}
});
router.post('/:id/operador', autorizarModulo('pdv'), async (req: RequestAutenticada, res) => {
  try { res.json({ sucesso: true, sessao: await selecionarOperadorCaixa(await usuario(req), Number(req.params.id), req.body?.operador) }); }
  catch (e: any) { res.status(400).json({ sucesso: false, erro: e.message }); }
});
router.post('/:id/movimentar', autorizarModulo('pdv'), async (req: RequestAutenticada, res) => {
  try { res.json({ sucesso: true, ...await movimentarCaixa(await usuario(req), Number(req.params.id), req.body || {}) }); }
  catch (e: any) { res.status(400).json({ sucesso: false, erro: e.message }); }
});
router.post('/:id/fechar', async (req: RequestAutenticada, res) => {
  try { res.json({ sucesso: true, ...await fecharCaixa(await usuario(req), Number(req.params.id), req.body || {}) }); }
  catch (e: any) { res.status(400).json({ sucesso: false, erro: e.message }); }
});
router.get('/historico-vendas', autorizarModulo('pdv'), async (req: RequestAutenticada, res) => {
  try { res.json({ sucesso:true, ...await historicoVendasPdv(await usuario(req), req.query.data, req.query.pagina) }); }
  catch (e:any) { res.status(400).json({sucesso:false,erro:e.message}); }
});
router.get('/relatorio-ticket-medio', async (req: RequestAutenticada, res) => {
  try { res.json({sucesso:true,...await relatorioTicketMedioPdv(await usuario(req),Number(req.query.lojaId),req.query.data,req.query.periodo)}); }
  catch(e:any) {res.status(400).json({sucesso:false,erro:e.message});}
});
router.get('/:id', async (req: RequestAutenticada, res) => {
  try { res.json({ sucesso: true, ...await detalheSessaoCaixa(await usuario(req), Number(req.params.id)) }); }
  catch (e: any) { res.status(404).json({ sucesso: false, erro: e.message }); }
});
export default router;
