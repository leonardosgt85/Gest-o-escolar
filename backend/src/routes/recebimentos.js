// Controle das baixas na Kedu: /api/recebimentos
// Aberto a todo usuário logado, de propósito: o alerta é para todos. Valores e comprovante só para quem trabalha com cobranças.
import { Router } from 'express';
import * as svc from '../services/cobrancasService.js';
import { consultar } from '../services/comprovantesService.js';
import { wrap } from '../util.js';

const router = Router();
const completo = (req) => (req.ctx.permissoes['academico.recebimentos'] ?? 0) >= 1 || (req.ctx.permissoes['academico.alunos'] ?? 0) >= 1;
const ver = async (req) => svc.controleBaixas({ filtro: req.query.filtro, busca: req.query.busca, completo: completo(req) });

router.get('/', wrap(async (req, res) => res.json(await ver(req))));
router.get('/alerta', wrap(async (req, res) => { const r = await svc.resumoBaixas(); res.json({ horas: r.horas, qtd: r.alerta.qtd }); }));
router.post('/:rid/reenviar', wrap(async (req, res) => { await svc.reenviarPorRecebimento(Number(req.params.rid) || 0, req.user.id); res.json(await ver(req)); }));
router.post('/comprovantes/:cid/consultar', wrap(async (req, res) => { await consultar(Number(req.params.cid) || 0, req.user.id); res.json(await ver(req)); }));

export default router;
