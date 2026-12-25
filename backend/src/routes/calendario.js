// Calendário escolar, legendas, fases, horários de aula, grade da turma, aulas previstas e ajustes.
// Permissões: academico.calendario (calendário, legendas, fases, horários) e academico.grade (grade, previstas, ajustes).
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { HttpError, wrap } from '../util.js';
import { choques } from '../services/professoresService.js';
import * as svc from '../services/calendarioService.js';
import * as imp from '../services/calendarioImportacaoService.js';

const router = Router();
const nivel = (req, chave) => req.ctx.permissoes[chave] ?? 0;
const admin = (req) => req.user.nivel === 'Administrador';
const exige = (chaves, min, msg) => (req, res, next) => (admin(req) || chaves.some((c) => nivel(req, c) >= min) ? next() : res.status(403).json({ error: msg }));
// Quem monta turmas (cadastros), a grade ou o diário precisa ao menos ler o calendário
const lerCal = exige(['academico.calendario', 'academico.grade', 'gerencial.cadastros', 'academico.diario'], 1, 'Você não tem acesso ao calendário escolar.');
const gravarCal = exige(['academico.calendario'], 2, 'Você não tem permissão para alterar o calendário escolar.');
const lerGrade = exige(['academico.grade', 'gerencial.cadastros', 'academico.calendario'], 1, 'Você não tem acesso à grade de aulas.');
const gravarGrade = exige(['academico.grade'], 2, 'Você não tem permissão para alterar a grade de aulas.');
const id = (req, k = 'id') => { const n = Number(req.params[k]); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Código inválido.'); return n; };

/* configuração (bloquear dia não letivo, tolerância de excesso) */
router.get('/config', lerCal, wrap(async (req, res) => res.json(await svc.config())));
router.put('/config', gravarCal, wrap(async (req, res) => res.json(await svc.salvarConfig(req.body, req.user.id))));

/* legendas */
router.get('/legendas', lerCal, wrap(async (req, res) => res.json(await svc.legendas())));
router.put('/legendas', gravarCal, wrap(async (req, res) => res.json(await svc.salvarLegenda(req.body))));
router.delete('/legendas/:sigla', gravarCal, wrap(async (req, res) => { await svc.excluirLegenda(String(req.params.sigla).toUpperCase()); res.json({ ok: true }); }));

/* horários de aula e tempos */
router.get('/horarios', lerCal, wrap(async (req, res) => res.json(await svc.horarios())));
// confirmar=true: o usuário já aceitou o aviso (tolerância alta / tempo fora do turno)
router.post('/horarios', gravarCal, wrap(async (req, res) => res.status(201).json(await svc.salvarHorario(null, req.body, { confirmar: !!req.body?.confirmar }))));
router.put('/horarios/:id', gravarCal, wrap(async (req, res) => res.json(await svc.salvarHorario(id(req), req.body, { confirmar: !!req.body?.confirmar }))));
router.delete('/horarios/:id', gravarCal, wrap(async (req, res) => { await svc.excluirHorario(id(req)); res.json({ ok: true }); }));
router.get('/horarios/:id/tempos', lerCal, wrap(async (req, res) => res.json(await svc.tempos(id(req)))));
router.put('/horarios/:id/tempos', gravarCal, wrap(async (req, res) => res.json(await svc.salvarTempos(id(req), req.body?.tempos, { confirmar: !!req.body?.confirmar }))));

/* grade da turma, aulas previstas e ajustes */
router.get('/turmas/:id/grade', lerGrade, wrap(async (req, res) => res.json(await svc.grade(id(req)))));
router.put('/turmas/:id/grade', gravarGrade, wrap(async (req, res) => {
  const g = req.body?.copiar_de ? await svc.copiarGrade(id(req), Number(req.body.copiar_de), req.body.vigente_desde) : await svc.salvarGrade(id(req), req.body);
  res.json({ ...g, choques: await choques(g.turma.ano, { turmaId: g.turma.id }) }); // só avisa: quem monta a grade decide
}));
router.delete('/turmas/:id/grade/:vigente', gravarGrade, wrap(async (req, res) => { await svc.excluirVersaoGrade(id(req), req.params.vigente); res.json({ ok: true }); }));
router.get('/turmas/:id/aulas-previstas', lerGrade, wrap(async (req, res) => res.json(await svc.aulasPrevistas(id(req), { disciplinaId: req.query.disciplina || null, mes: req.query.mes || null }))));
router.post('/turmas/:id/ajustes', gravarGrade, wrap(async (req, res) => res.status(201).json(await svc.criarAjuste(id(req), req.body, req.user.id))));
router.delete('/turmas/:id/ajustes/:ajusteId', gravarGrade, wrap(async (req, res) => { await svc.excluirAjuste(id(req), id(req, 'ajusteId')); res.json({ ok: true }); }));

/* importação do calendário oficial (SEDUC) pela IA: rascunho → prévia → confirmação */
const limiteLeitura = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, keyGenerator: (req) => `u${req.user.id}`, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas leituras seguidas. Aguarde alguns minutos.' } });
router.get('/importacao', lerCal, wrap(async (req, res) => res.json(await imp.situacao(req.query.ano))));
router.post('/importacao', gravarCal, limiteLeitura, express.raw({ type: '*/*', limit: '11mb' }), wrap(async (req, res) => res.status(201).json(await imp.iniciar(req.query.ano, req.body, String(req.query.arquivo || ''), req.user.id))));
router.post('/importacao/previa', gravarCal, wrap(async (req, res) => res.json(await imp.previa(req.body?.ano, req.body || {}))));
router.post('/importacao/:id/confirmar', gravarCal, wrap(async (req, res) => res.json(await imp.confirmar(id(req), req.body || {}, req.user.id))));
router.delete('/importacao/:id', gravarCal, wrap(async (req, res) => res.json(await imp.descartar(id(req)))));
router.get('/importacao/:id/arquivo', lerCal, wrap(async (req, res) => {
  const l = await imp.arquivo(id(req));
  res.set({ 'Content-Type': l.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(l.arquivo)}`, 'Cache-Control': 'no-store', 'Content-Security-Policy': "frame-ancestors 'self'" });
  res.send(l.conteudo);
}));

/* calendários */
router.get('/', lerCal, wrap(async (req, res) => res.json(await svc.listar(req.query.ano))));
router.post('/', gravarCal, wrap(async (req, res) => res.status(201).json(await svc.salvar(null, req.body))));
router.get('/:id', lerCal, wrap(async (req, res) => res.json(await svc.obter(id(req)))));
router.put('/:id', gravarCal, wrap(async (req, res) => res.json(await svc.salvar(id(req), req.body))));
router.delete('/:id', gravarCal, wrap(async (req, res) => { await svc.excluir(id(req)); res.json({ ok: true }); }));
router.post('/:id/gerar', gravarCal, wrap(async (req, res) => res.json(await svc.gerar(id(req), { recriar: !!req.body?.recriar }))));
router.get('/:id/dias', lerCal, wrap(async (req, res) => res.json(await svc.dias(id(req), { mes: req.query.mes }))));
router.put('/:id/dias', gravarCal, wrap(async (req, res) => res.json(await svc.salvarDias(id(req), req.body))));
router.post('/:id/copiar-feriados', gravarCal, wrap(async (req, res) => res.json(await svc.copiarFeriados(id(req), { origemId: req.body?.origem_id ? Number(req.body.origem_id) : null }))));
router.get('/:id/fases', lerCal, wrap(async (req, res) => res.json(await svc.fases(id(req)))));
router.put('/:id/fases', gravarCal, wrap(async (req, res) => res.json(await svc.salvarFases(id(req), req.body))));

export default router;
