// Cobranças de uma matrícula: /api/matriculas/:id/cobrancas
import { Router } from 'express';
import { can } from '../middleware/auth.js';
import * as svc from '../services/cobrancasService.js';
import { wrap } from '../util.js';

const router = Router({ mergeParams: true });
const ler = can('academico.alunos', 1);
const gravar = can('academico.alunos', 2);
const id = (req) => Number(req.params.id);
const parcela = (req) => Number(req.params.cobrancaId);

router.get('/', ler, wrap(async (req, res) => res.json(await svc.listar(id(req)))));
router.post('/', gravar, wrap(async (req, res) => { await svc.gerar(id(req), req.user.id); res.status(201).json(await svc.listar(id(req))); }));
router.post('/atualizar', gravar, wrap(async (req, res) => { await svc.sincronizar(id(req), req.user.id); res.json(await svc.listar(id(req))); }));
router.post('/cancelar', gravar, wrap(async (req, res) => { await svc.cancelar(id(req), req.body.motivo, req.user.id); res.json(await svc.listar(id(req))); }));
router.get('/:cobrancaId/boleto', ler, wrap(async (req, res) => res.json({ url: await svc.boleto(id(req), parcela(req)) })));
router.post('/:cobrancaId/cartao', gravar, wrap(async (req, res) => res.json({ url: await svc.cartao(id(req), parcela(req)) })));
router.post('/:cobrancaId/recebido-na-escola', gravar, wrap(async (req, res) => { await svc.recebidoNaEscola(id(req), parcela(req), req.body, req.user.id); res.json(await svc.listar(id(req))); }));

export default router;
