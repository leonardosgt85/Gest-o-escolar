// Dashboard da secretaria: /api/dashboard
import { Router } from 'express';
import { can } from '../middleware/auth.js';
import * as svc from '../services/dashboardService.js';
import * as inad from '../services/inadimplenciaService.js';
import { wrap } from '../util.js';

const router = Router();
router.use(can('academico.alunos', 1));
router.get('/', wrap(async (req, res) => res.json(await svc.dashboard(req.ctx.permissoes))));
router.get('/matriculas', wrap(async (req, res) => res.json(await svc.matriculasParaValidar(req.query.grupo, req.query.busca))));
router.get('/inadimplentes', wrap(async (req, res) => res.json(await inad.inadimplentes(req.query.busca))));
router.get('/inadimplentes/divergencias', wrap(async (req, res) => res.json(await inad.divergencias(req.query.busca))));
router.post('/inadimplentes/:matriculaId/validar', can('academico.alunos', 2), wrap(async (req, res) => res.json(await inad.validar(Number(req.params.matriculaId) || 0, req.user.id))));

export default router;
