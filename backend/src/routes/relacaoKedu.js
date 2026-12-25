// Alunos na Kedu: /api/relacao-kedu
import { Router } from 'express';
import { can } from '../middleware/auth.js';
import * as svc from '../services/keduRelacaoService.js';
import { wrap } from '../util.js';

const router = Router();
const gravar = can('academico.alunos', 2);
const n = (v) => Number(v) || 0;
router.use(can('academico.alunos', 1));
router.get('/', wrap(async (req, res) => res.json(await svc.ultima(req.query.ano))));
router.post('/comparar', gravar, wrap(async (req, res) => { await svc.comparar(n(req.body.ano)); res.json(await svc.ultima(req.body.ano)); }));
router.post('/:id/enviar', gravar, wrap(async (req, res) => { await svc.enviar(n(req.params.id)); res.json({ ok: true }); }));
router.post('/:id/corrigir', gravar, wrap(async (req, res) => { await svc.corrigir(n(req.params.id), req.user.id); res.json({ ok: true }); }));
router.post('/na-kedu/:keduId/ligar', gravar, wrap(async (req, res) => { await svc.ligar(n(req.body.ano), n(req.params.keduId), n(req.body.matricula_id), req.user.id); res.json({ ok: true }); }));
router.post('/na-kedu/:keduId/cancelar', gravar, wrap(async (req, res) => { await svc.cancelarLa(n(req.body.ano), n(req.params.keduId), req.body.motivo, req.user); res.json({ ok: true }); }));

export default router;
