import { Router } from 'express';
import { can } from '../middleware/auth.js';
import { wrap } from '../util.js';
import * as cupons from '../services/cuponsService.js';

const router = Router();
const gravar = can('academico.valores', 2);
router.get('/', can('academico.valores', 1), wrap(async (req, res) => res.json(await cupons.listar(Number(req.query.ano) || null))));
// só os que valem agora, para quem cria o link escolher
router.get('/valendo', can('academico.alunos.inclusao', 1), wrap(async (req, res) => res.json((await cupons.listar(Number(req.query.ano) || null)).filter((c) => c.valendo).map(({ id, codigo, ano, percentual, motivo }) => ({ id, codigo, ano, percentual, motivo })))));
router.post('/', gravar, wrap(async (req, res) => res.status(201).json({ id: await cupons.criar(req.body || {}, req.user.id) })));
router.put('/:id', gravar, wrap(async (req, res) => { await cupons.atualizar(Number(req.params.id) || 0, req.body || {}); res.json({ ok: true }); }));
export default router;
