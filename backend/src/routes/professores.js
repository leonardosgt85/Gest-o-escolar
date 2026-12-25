// Quem dá aula em cada turma e quem substitui em um dia: /api/professores
import { Router } from 'express';
import { HttpError, wrap } from '../util.js';
import * as svc from '../services/professoresService.js';

const router = Router();
const nivel = (req, k) => (req.user.nivel === 'Administrador' ? 2 : req.ctx.permissoes[k] ?? 0);
const exige = (chaves, min) => (req, res, next) => (chaves.some((k) => nivel(req, k) >= min) ? next() : res.status(403).json({ error: 'Você não tem acesso a esta funcionalidade.' }));
const ler = exige(['gerencial.cadastros', 'academico.grade'], 1);
const gravar = exige(['gerencial.cadastros', 'academico.grade'], 2);
const ano = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 2000 || n > 2100) throw new HttpError(400, 'Ano inválido.'); return n; };

// anos com turma; o primeiro é o que a tela abre: matrícula aberta mais recente ou, sem nenhuma, o mais novo
router.get('/anos', ler, wrap(async (req, res) => res.json(await svc.anos())));
router.get('/turmas', ler, wrap(async (req, res) => res.json(await svc.quadro(ano(req.query.ano)))));
router.put('/turmas', gravar, wrap(async (req, res) => {
  const a = ano(req.body?.ano);
  await svc.definir(req.body?.itens, req.user.id);
  res.json(await svc.quadro(a));
}));

// substituição por um dia: coordenação, secretaria e direção (quem mantém o diário de todas as turmas)
const subs = (req, res, next) => (req.user.nivel === 'Administrador' || (req.ctx.nivelDiario ?? 0) >= 2 ? next() : res.status(403).json({ error: 'Só a coordenação e a secretaria cadastram substituições.' }));
router.get('/substituicoes', subs, wrap(async (req, res) => res.json(await svc.substituicoes({ passadas: req.query.passadas === '1' }))));
router.get('/substituicoes/opcoes', subs, wrap(async (req, res) => res.json(await svc.candidatos())));
router.get('/substituicoes/aulas', subs, wrap(async (req, res) => res.json(await svc.aulasDoDia(req.query.professor, String(req.query.dia || '')))));
router.post('/substituicoes', subs, wrap(async (req, res) => res.status(201).json(await svc.criarSubstituicao(req.body, req.user.id))));
router.put('/substituicoes/:id', subs, wrap(async (req, res) => { await svc.prorrogar(Number(req.params.id), req.body?.acesso_ate); res.json({ ok: true }); }));
router.delete('/substituicoes/:id', subs, wrap(async (req, res) => { await svc.cancelarSubstituicao(Number(req.params.id)); res.json({ ok: true }); }));

export default router;
