// Pré-cadastro de aluno novo: rotas da secretaria (com login) e rotas do link da família (públicas, o token é a credencial).
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { can } from '../middleware/auth.js';
import { wrap } from '../util.js';
import * as pre from '../services/preCadastroService.js';

const router = Router();
const ler = can('academico.alunos.inclusao', 1);
const id = (req) => Number(req.params.id) || 0;
router.get('/', ler, wrap(async (req, res) => res.json(await pre.listar(req.query.situacao))));
router.get('/resumo', ler, wrap(async (req, res) => res.json({ aguardando: await pre.aguardando() })));
router.post('/', ler, wrap(async (req, res) => res.status(201).json(await pre.criar(req.body || {}, req.user.id))));
router.get('/:id', ler, wrap(async (req, res) => res.json(await pre.detalhe(id(req)))));
router.put('/:id', ler, wrap(async (req, res) => { await pre.corrigir(id(req), req.body?.dados); res.json(await pre.detalhe(id(req))); }));
router.put('/:id/cupom', ler, wrap(async (req, res) => { await pre.trocarCupom(id(req), req.body?.cupom_id); res.json(await pre.detalhe(id(req))); }));
router.get('/:id/link', ler, wrap(async (req, res) => res.json({ url: await pre.link(id(req)) })));
router.post('/:id/email', ler, wrap(async (req, res) => { await pre.enviarEmail(id(req)); res.json(await pre.detalhe(id(req))); }));
router.post('/:id/devolver', ler, wrap(async (req, res) => {
  await pre.devolver(id(req), req.body?.motivo, req.user.id);
  let aviso = null;
  try { await pre.enviarEmail(id(req)); } catch (e) { if (!e.status) throw e; aviso = e.message; } // devolvido mesmo sem e-mail: a secretaria copia o link
  res.json({ ...(await pre.detalhe(id(req))), aviso });
}));
router.post('/:id/validar', ler, can('academico.alunos', 2), can('academico.pessoas', 2), wrap(async (req, res) => res.json(await pre.validar(id(req), req.body || {}, req.user))));
router.delete('/:id', ler, wrap(async (req, res) => { await pre.descartar(id(req), req.user.id); res.json({ ok: true }); }));
router.get('/:id/documentos/:docId', ler, wrap(async (req, res) => {
  const d = await pre.documento(id(req), Number(req.params.docId) || 0);
  res.set({ 'Content-Type': d.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(d.arquivo)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(d.conteudo);
}));
export default router;

export const publico = Router();
publico.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 400, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde alguns minutos.' } }));
publico.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const estado = async (req, res) => res.json(await pre.estadoPublico(req.params.token));
publico.get('/:token', wrap(estado));
publico.put('/:token', wrap(async (req, res) => { await pre.salvarRascunho(req.params.token, req.body); res.json({ ok: true }); }));
publico.put('/:token/ficha-medica', wrap(async (req, res) => { await pre.salvarFicha(req.params.token, req.body); await estado(req, res); }));
publico.post('/:token/documentos/:chave', express.raw({ type: '*/*', limit: '11mb' }), wrap(async (req, res) => { await pre.anexar(req.params.token, req.params.chave, req.body, String(req.query.arquivo || '')); await estado(req, res); }));
// poucas tentativas erradas: não dá para descobrir cupom por adivinhação
const limiteCupom = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas de cupom. Aguarde 15 minutos.' } });
publico.put('/:token/cupom', limiteCupom, wrap(async (req, res) => { await pre.aplicarCupom(req.params.token, req.body?.codigo); await estado(req, res); }));
publico.post('/:token/enviar', wrap(async (req, res) => { await pre.enviarParaEscola(req.params.token, req.body); await estado(req, res); }));
