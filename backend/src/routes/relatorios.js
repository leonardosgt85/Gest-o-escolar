import { Router } from 'express';
import { can } from '../middleware/auth.js';
import { HttpError, wrap } from '../util.js';
import * as svc from '../services/documentosAlunoService.js';
import { gradesDoAluno } from '../services/historicoService.js';
import * as diario from '../services/diarioService.js';
import { gerarPdf } from '../services/diarioPdf.js';
import * as relAluno from '../services/alunoRelatorioService.js';
import { gerar as gerarPdfAluno } from '../services/alunoPdf.js';
import { db } from '../db.js';
import * as calendario from '../services/calendarioService.js';
import { gerarPdf as gerarPdfCH } from '../services/cargaHorariaPdf.js';
import { compararSerie } from '../services/series.js';
import { likeSeguro, semAcento, semAcentoSql } from '../util.js';

const router = Router();
const ler = can('academico.alunos', 1);

router.get('/documentos/aluno/:id', ler, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const disciplinas = { fundamental: svc.DISCIPLINAS_PADRAO, medio: svc.DISCIPLINAS_MEDIO };
  res.json({ ...(await svc.sugestoes(id)), disciplinas, historico_conferido: await gradesDoAluno(id, disciplinas) });
}));

router.post('/documentos/gerar', ler, wrap(async (req, res) => {
  const { buffer, mime, nome } = await svc.gerar(req.body?.tipo, req.body?.dados);
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
  res.send(buffer);
}));

// Filtros do relatório do aluno: anos letivos e turmas do ano (com quantidade de alunos).
const MAT_VALIDAS = ['pre_matricula', 'aguardando_documentos', 'aguardando_assinatura', 'aguardando_parcela', 'ativa', 'concluida'];
router.get('/aluno-filtros', ler, wrap(async (req, res) => {
  const anosSet = new Set([new Date().getFullYear()]);
  for (const t of ['anos_letivos', 'turmas', 'matriculas']) (await db(t).distinct('ano')).forEach((x) => x.ano && anosSet.add(Number(x.ano)));
  const anos = [...anosSet].sort((a, b) => b - a);
  const ano = Number(req.query.ano) || anos[0];
  const turmas = (await db('turmas as t').where('t.ano', ano)
    .select('t.id', 't.serie', 't.nome', 't.turno', 't.ativo', db.raw('(select count(*) from matriculas m where m.turma_id = t.id and m.status = any(?))::int as alunos', [MAT_VALIDAS])))
    .sort((a, b) => compararSerie(a.serie, b.serie) || String(a.nome).localeCompare(String(b.nome), 'pt-BR') || String(a.turno).localeCompare(String(b.turno), 'pt-BR'));
  res.json({ anos, ano, turmas });
}));
// Alunos do ano letivo filtrados por turma e/ou turno (período), com busca opcional.
router.get('/aluno-lista', ler, wrap(async (req, res) => {
  const ano = Number(req.query.ano) || new Date().getFullYear();
  const q = db('matriculas as m').join('alunos as a', 'a.id', 'm.aluno_id').leftJoin('turmas as t', 't.id', 'm.turma_id')
    .where('m.ano', ano).whereIn('m.status', MAT_VALIDAS).whereNull('a.excluido_em');
  if (req.query.turma_id) q.where('m.turma_id', Number(req.query.turma_id));
  // período: um ou mais turnos separados por vírgula (ex.: Matutino,Integral); aceita os nomes antigos
  const ANTIGO = { 'Manhã': 'Matutino', Tarde: 'Vespertino' };
  const turnos = String(req.query.turno || '').split(',').map((x) => ANTIGO[x.trim()] || x.trim()).filter(Boolean);
  if (turnos.length) q.whereRaw('coalesce(t.turno, m.turno) = any(?)', [turnos]);
  const busca = String(req.query.q || '').trim();
  if (busca) {
    const t = `%${likeSeguro(semAcento(busca))}%`;
    q.where((b) => b.whereRaw(`${semAcentoSql('a.nome_completo')} like ?`, [t]).orWhereRaw("coalesce(a.matricula,'') like ?", [t]).orWhereRaw("coalesce(a.cpf,'') like ?", [t]));
  }
  const itens = await q.select('a.id', 'a.nome_completo', 'a.matricula', 'm.status', 'm.parcela1_confirmada_em', db.raw(`${relAluno.COMPROVANTE_VENCIDO} as comprovante_vencido`), db.raw('coalesce(t.serie, m.serie) as serie'), 't.nome as turma', db.raw('coalesce(t.turno, m.turno) as turno'))
    .orderBy('a.nome_completo').limit(2000);
  res.json({ ano, itens: itens.map(({ parcela1_confirmada_em: _p, comprovante_vencido: _c, ...a }) => ({ ...a, statusRotulo: relAluno.rotuloMatricula({ ...a, parcela1_confirmada_em: _p, comprovante_vencido: _c }) })) });
}));

// Relatório do aluno (visão 360°) e seus PDFs.
const anoReq = (req) => Number(req.query.ano) || new Date().getFullYear();
router.get('/aluno/:id', ler, wrap(async (req, res) => res.json(await relAluno.dados(req.ctx, Number(req.params.id), anoReq(req)))));
// Atestados emitidos direto do relatório (com os dados sugeridos do aluno).
router.get('/aluno/:id/documento', ler, wrap(async (req, res) => {
  const tipo = req.query.tipo;
  if (!['escolaridade', 'conclusao'].includes(tipo)) return res.status(400).json({ error: 'Tipo de documento inválido.' });
  const sug = await svc.sugestoes(Number(req.params.id));
  const { buffer, mime, nome } = await svc.gerar(tipo, sug[tipo]);
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
  res.send(buffer);
}));
const PDFS = { boletim: [['notas', 'frequencia'], 'Boletim'], material: [['material'], 'Extrato de material e uniformes'], matricula: [['matricula', 'responsaveis'], 'Ficha do aluno'], completo: [['matricula', 'notas', 'frequencia', 'material', 'documentos', 'responsaveis'], 'Relatório do aluno'] };
router.get('/aluno/:id/pdf', ler, wrap(async (req, res) => {
  const def = PDFS[req.query.tipo];
  if (!def) return res.status(400).json({ error: 'Tipo de PDF inválido.' });
  const d = await relAluno.dados(req.ctx, Number(req.params.id), anoReq(req));
  const buf = await gerarPdfAluno(d, def[0], def[1]);
  const nome = `${def[1]}-${d.aluno.nome}-${d.ano}.pdf`.replace(/[^\w.\-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
  res.send(buf);
}));

// Diário de classe mensal (PDF): mesmas regras de acesso do diário.
router.get('/diario-mensal', can('academico.diario', 1), wrap(async (req, res) => {
  const { turma_id, disciplina_id, ano, mes } = req.query;
  const dados = await diario.dadosMensais(req.ctx, Number(turma_id), Number(disciplina_id), ano, mes);
  const pdf = await gerarPdf(dados);
  const nome = `Diario-${dados.turma.serie}-${dados.turma.nome}-${dados.disciplina.nome}-${String(dados.mes).padStart(2, '0')}-${dados.ano}.pdf`.replace(/[^\w.\-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
  res.send(pdf);
}));

// Carga horária (meta × previstas × dadas): quem tem o diário em Consulta vê tudo; o professor só as disciplinas dele.
async function dadosCargaHoraria(req) {
  const adm = req.user.nivel === 'Administrador';
  const nivelDiario = req.ctx.nivelDiario ?? 0; // sem contar o acesso automático do professor
  const soProf = !adm && nivelDiario < 1;
  if (soProf && !req.ctx.usuario.professor) throw new HttpError(403, 'Você não tem acesso a este relatório.');
  const ano = Number(req.query.ano) || new Date().getFullYear();
  const bimestre = req.query.bimestre ? Number(req.query.bimestre) : null;
  if (bimestre !== null && !(Number.isInteger(bimestre) && bimestre >= 1 && bimestre <= 5)) throw new HttpError(400, 'Bimestre inválido.');
  const q = db('turmas').where({ ano });
  if (req.query.turma) q.where({ id: Number(req.query.turma) });
  else q.where({ ativo: true });
  if (req.query.serie) q.whereRaw('lower(serie) = lower(?)', [String(req.query.serie)]);
  const turmas = (await q).sort((a, b) => compararSerie(a.serie, b.serie) || String(a.nome).localeCompare(String(b.nome), 'pt-BR') || String(a.turno).localeCompare(String(b.turno), 'pt-BR'));
  // filtro por professor: as turmas e disciplinas dele (professor sem permissão do diário só vê as próprias)
  const profId = soProf ? req.user.id : (req.query.professor ? Number(req.query.professor) : null);
  const doProf = profId ? await db('turma_professores').where({ usuario_id: profId }).select('turma_id', 'disciplina_id') : null;
  const out = [];
  for (const t of turmas) {
    const discs = doProf ? doProf.filter((x) => x.turma_id === t.id).map((x) => x.disciplina_id) : null;
    if (discs && !discs.length) continue;
    const r = await calendario.cargaHoraria(t, { bimestre, disciplinas: discs });
    if (discs && !r.linhas.length) continue;
    out.push(r);
  }
  const professores = soProf ? [] : await db('usuarios').where({ professor: true }).orderBy('nome_completo').select('id', 'nome_completo');
  return { ano, bimestre, tolerancia: (await calendario.config()).tolerancia_excesso, turmas: out, professores, soProf };
}
router.get('/carga-horaria', wrap(async (req, res) => res.json(await dadosCargaHoraria(req))));
router.get('/carga-horaria/pdf', wrap(async (req, res) => {
  const d = await dadosCargaHoraria(req);
  const nome = `Carga-horaria-${d.ano}${d.bimestre ? `-${d.bimestre}bim` : ''}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
  res.send(await gerarPdfCH(d));
}));

export default router;
