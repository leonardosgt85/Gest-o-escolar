// Controle das baixas na Kedu: /api/recebimentos
// Aberto a todo usuário logado, de propósito: o alerta é para todos. Valores e comprovante só para quem trabalha com cobranças.
import { Router } from 'express';
import * as svc from '../services/cobrancasService.js';
import { conferirAgora, historico } from '../services/keduPagamentosService.js';
import { consultar } from '../services/comprovantesService.js';
import { HttpError, wrap } from '../util.js';

const router = Router();
const completo = (req) => (req.ctx.permissoes['academico.recebimentos'] ?? 0) >= 1 || (req.ctx.permissoes['academico.alunos'] ?? 0) >= 1;
const ver = async (req) => svc.controleBaixas({ filtro: req.query.filtro, busca: req.query.busca, completo: completo(req) });

router.get('/', wrap(async (req, res) => res.json(await ver(req))));
router.get('/alerta', wrap(async (req, res) => { const r = await svc.resumoBaixas(); res.json({ horas: r.horas, qtd: r.alerta.qtd }); }));
router.post('/:rid/reenviar', wrap(async (req, res) => { await svc.reenviarPorRecebimento(Number(req.params.rid) || 0, req.user.id); res.json(await ver(req)); }));
router.post('/comprovantes/:cid/consultar', wrap(async (req, res) => { await consultar(Number(req.params.cid) || 0, req.user.id); res.json(await ver(req)); }));

// avisos da Kedu e conferência: só para quem trabalha com cobranças
const exigeCompleto = (req, res, next) => next(completo(req) ? undefined : new HttpError(403, 'Você não tem permissão para esta ação.'));
router.get('/avisos', exigeCompleto, wrap(async (req, res) => res.json(await historico({ busca: req.query.busca, origem: req.query.origem }))));
router.post('/conferir', exigeCompleto, wrap(async (req, res) => { await conferirAgora(req.user.id); res.json(await historico({})); }));

export default router;
