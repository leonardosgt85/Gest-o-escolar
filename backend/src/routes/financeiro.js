// Financeiro: relatórios importados da Kedu. /api/financeiro
import { Router } from 'express';
import { can } from '../middleware/auth.js';
import * as svc from '../services/financeiroService.js';
import { wrap } from '../util.js';

const router = Router();
router.use(can('financeiro.relatorios', 1));
const planilha = (res, nome, texto) => res.type('text/csv; charset=utf-8').attachment(nome).set('Cache-Control', 'no-store').send(texto);
router.get('/estado', wrap(async (req, res) => res.json(await svc.estado())));
router.post('/atualizar', wrap(async (req, res) => res.status(202).json(await svc.importar(req.user.id, req.body?.ano))));
router.get('/resumo', wrap(async (req, res) => res.json(await svc.resumo(req.query.ano))));
router.get('/titulos', wrap(async (req, res) => res.json(await svc.titulosPagina(req.query))));
router.get('/titulos.csv', wrap(async (req, res) => planilha(res, `recebimentos-${Number(req.query.ano) || ''}.csv`, await svc.titulosCsv(req.query))));
router.get('/inadimplencia', wrap(async (req, res) => res.json(await svc.inadimplencia(req.query))));
router.get('/inadimplencia.csv', wrap(async (req, res) => planilha(res, 'inadimplencia.csv', await svc.inadimplenciaCsv(req.query))));
router.get('/repasse', wrap(async (req, res) => res.json(await svc.repasse(req.query.ano))));

export default router;
