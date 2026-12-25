// Diário de classe por turma (sala) × disciplina: chamada, provas (P.M., P.B., Simulado) e média geral simples.
import { db } from '../db.js';
import { HttpError, likeSeguro, semAcento, semAcentoSql } from '../util.js';
import * as calendario from './calendarioService.js';
import * as professores from './professoresService.js';
import * as notasSvc from './notasService.js';

const hojeIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });

// Escopo do usuário: professor lança só nas turmas e disciplinas dele; o substituto, só a chamada do dia; Manutenção (coordenação/secretaria) lança em tudo; Consulta só vê.
function escopo(ctx) {
  const admin = ctx.usuario.nivel === 'Administrador';
  const nivel = ctx.permissoes['academico.diario'] ?? 0;
  // consulta: vê todas as turmas só quem recebeu essa permissão (nivelDiario); o professor sem ela vê apenas as turmas dele
  const consulta = admin || (ctx.nivelDiario ?? 0) >= 1;
  return { admin, prof: !!ctx.usuario.professor, tudo: admin || nivel >= 2, consulta, ver: consulta || !!ctx.usuario.professor, uid: ctx.usuario.id };
}

export async function minhasTurmas(ctx, ano) {
  const e = escopo(ctx);
  if (!e.ver) { if ((ctx.permissoes['academico.diario'] ?? 0) >= 1) return []; throw new HttpError(403, 'Você não tem acesso ao diário.'); } // só substituto: as turmas dele vêm à parte
  const q = db('turmas as t')
    .join(professores.disciplinasDasTurmas().as('m'), 'm.turma_id', 't.id')
    .join('disciplinas as d', 'd.id', 'm.disciplina_id')
    .where({ 't.ano': ano, 't.ativo': true, 'd.ativo': true })
    .select('t.id as turma_id', 't.serie', 't.nome', 't.turno', 'd.id as disciplina_id', 'd.nome as disciplina',
      db.raw("(select count(*) from matriculas mt join alunos am on am.id = mt.aluno_id where mt.turma_id = t.id and mt.status = 'ativa' and am.excluido_em is null)::int as alunos"),
      db.raw('(select max(a.data) from diario_aulas a where a.turma_id = t.id and a.disciplina_id = d.id) as ultima_aula'))
    .orderBy(['t.serie', 't.nome', 't.turno', 'd.nome']);
  if (!e.tudo && e.prof) {
    q.whereExists(db('turma_professores as tp').whereRaw('tp.turma_id = t.id and tp.disciplina_id = d.id').where('tp.usuario_id', e.uid));
  }
  return q;
}

/** Anos com turma e, com busca, os alunos das turmas que este usuário vê. A turma vem da matrícula do ano (é uma só). */
export const anosComTurma = async () => (await db('turmas').where({ ativo: true }).distinct('ano').orderBy('ano', 'desc')).map((x) => x.ano);
export async function buscarAlunos(ctx, ano, termo) {
  const t = semAcento(termo).trim();
  if (t.length < 2) return [];
  const turmas = [...new Set((await minhasTurmas(ctx, ano)).map((x) => x.turma_id))];
  return db('matriculas as m').join('alunos as a', 'a.id', 'm.aluno_id').join('turmas as t', 't.id', 'm.turma_id')
    .where('m.ano', ano).whereIn('m.status', ['ativa', 'concluida']).whereNull('a.excluido_em').whereIn('m.turma_id', turmas)
    .where((b) => b.whereRaw(`${semAcentoSql('a.nome_completo')} like ?`, [`%${likeSeguro(t)}%`]).orWhereRaw("coalesce(a.matricula, '') like ?", [`%${likeSeguro(t)}%`]))
    .select('a.id', 'a.nome_completo', 'a.matricula', 'm.turma_id', 't.serie', 't.nome as turma', 't.turno').orderBy('a.nome_completo').limit(8);
}

/** `dia`: a data da chamada; é só nela que o substituto entra. `tela`: abrir o diário, que o substituto também precisa. */
async function contexto(ctx, turmaId, disciplinaId, { lancar = false, dia: diaPedido = null, tela = false } = {}) {
  const e = escopo(ctx);
  const turma = await db('turmas').where({ id: turmaId }).first();
  const disc = await db('disciplinas').where({ id: disciplinaId }).first();
  if (!turma || !disc) throw new HttpError(404, 'Turma ou disciplina não encontrada.');
  const matriz = await db('matriz_curricular').where({ ano: turma.ano, disciplina_id: disc.id }).whereRaw('lower(serie) = lower(?)', [turma.serie]).first();
  if (!matriz && !(await db('turma_componentes').where({ turma_id: turma.id, disciplina_id: disc.id }).first())) throw new HttpError(404, 'Esta disciplina não está na matriz desta turma.');
  const vinculo = e.prof ? await db('turma_professores').where({ usuario_id: e.uid, turma_id: turma.id, disciplina_id: disc.id }).first() : null;
  const pode = e.tudo || (!!vinculo && !vinculo.ate);
  const subs = pode ? [] : await professores.diasDeSubstituto(e.uid, turma.id, disc.id);
  const noDia = !!diaPedido && subs.some((s) => s.data === diaPedido);
  if (lancar && !pode && !noDia) throw new HttpError(403, subs.length ? 'Como substituto, você só lança a chamada do dia da substituição.' : 'Você só pode lançar nas suas turmas.');
  if (!lancar && !pode && !vinculo && !e.consulta && !noDia && !(tela && subs.length)) throw new HttpError(403, 'Você não tem acesso a este diário.');
  return { turma, disc, matriz: matriz || {}, podeLancar: pode, substituto: subs, uid: e.uid };
}

const alunosDaTurma = (turma) => db('matriculas as m').join('alunos as a', 'a.id', 'm.aluno_id')
  .where({ 'm.turma_id': turma.id, 'm.status': 'ativa' }).whereNull('a.excluido_em').select('a.id', 'a.nome_completo').orderByRaw('lower(a.nome_completo)');

function data(v, ano) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) || Number.isNaN(Date.parse(v))) throw new HttpError(400, 'Data inválida.');
  if (v > hojeIso()) throw new HttpError(400, 'Não é possível lançar chamada de data futura.');
  if (ano && Number(v.slice(0, 4)) !== Number(ano)) throw new HttpError(400, `A data precisa estar dentro do ano letivo ${ano} desta turma.`);
  return v;
}
const bim = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 4) throw new HttpError(400, 'Bimestre inválido (1 a 4).');
  return n;
};

// Calendário da turma para a tela do diário: dias não letivos (cinza e bloqueados), dias com aula na grade e "dadas X de Y".
async function infoCalendario(turma, disciplinaId) {
  const cal = await calendario.calendarioDaTurma(turma);
  const cfg = await calendario.config();
  if (!cal) return { semCalendario: true, aviso: 'Turma sem calendário: os dias letivos e o bimestre seguem a regra antiga (pelo mês).', bloquearNaoLetivo: cfg.bloquear_nao_letivo };
  const per = calendario.periodoEfetivo(turma, cal);
  const dias = await calendario.diasDaTurma(turma, per.inicio, per.fim, cal);
  const versoes = await calendario.versoesDaGrade(turma.id);
  const diasGrade = versoes.size ? [...new Set(calendario.versaoDaGrade(versoes, calendario.hojeIso()).filter((g) => g.disciplina_id === disciplinaId).map((g) => g.dia_semana))].sort() : null;
  const ch = await calendario.cargaHoraria(turma, { disciplinas: [disciplinaId] });
  const l = ch.linhas.find((x) => x.disciplina_id === disciplinaId) || { dadas: 0, previstas: 0, meta: null, situacao: 'sem_meta' };
  const f = await calendario.fasesDaTurma(turma, cal);
  return {
    semCalendario: false, calendario: { id: cal.id, descricao: cal.descricao }, periodo: per, bloquearNaoLetivo: cfg.bloquear_nao_letivo,
    naoLetivos: dias.filter((d) => !d.letivo).map((d) => ({ data: d.data, legenda: d.legenda })),
    diasGrade, fases: (f.fasesTurma.length ? f.fasesTurma : f.fasesCalendario),
    ch: { dadas: l.dadas, previstas: l.previstas, meta: l.meta, situacao: l.situacao },
  };
}

export async function abrir(ctx, turmaId, disciplinaId) {
  const c = await contexto(ctx, turmaId, disciplinaId, { tela: true });
  return { turma: turmaPublica(c.turma), disciplina: c.disc, podeLancar: c.podeLancar, substituto: c.substituto, diasAula: (c.matriz.dias_semana || []).map(Number), alunos: await alunosDaTurma(c.turma), calendario: await infoCalendario(c.turma, c.disc.id) };
}

export async function dia(ctx, turmaId, disciplinaId, dataIso) {
  const c = await contexto(ctx, turmaId, disciplinaId, { dia: dataIso });
  const registro = await db('diario_aulas').where({ turma_id: c.turma.id, disciplina_id: c.disc.id, data: data(dataIso, c.turma.ano) }).first();
  const faltas = registro ? (await db('diario_frequencia').where({ aula_id: registro.id, status: 'F' }).pluck('aluno_id')) : [];
  // regra 4 e 9: bimestre automático e situação do dia no calendário
  const av = await calendario.avaliarLancamento(c.turma, c.disc.id, dataIso);
  return { registro: registro ? { aulas: registro.aulas, bimestre: registro.bimestre, conteudo: registro.conteudo } : null, faltas, calendario: av };
}

export async function salvarDia(ctx, turmaId, disciplinaId, b) {
  const c = await contexto(ctx, turmaId, disciplinaId, { lancar: true, dia: b.data });
  const d = data(b.data, c.turma.ano);
  // regra 9: dia não letivo bloqueia (ou só avisa, pela configuração); o bimestre vem do calendário (regra 4)
  const av = await calendario.avaliarLancamento(c.turma, c.disc.id, d);
  if (av.bloqueio) throw new HttpError(400, av.bloqueio);
  const bimestre = av.bimestre;
  const aulas = Number(b.aulas ?? 1);
  if (!Number.isInteger(aulas) || aulas < 1 || aulas > 10) throw new HttpError(400, 'Nº de aulas inválido (1 a 10).');
  const alunos = (await alunosDaTurma(c.turma)).map((a) => a.id);
  const faltas = new Set((Array.isArray(b.faltas) ? b.faltas : []).map(Number));
  for (const f of faltas) if (!alunos.includes(f)) throw new HttpError(400, 'Aluno que não pertence à turma na lista de faltas.');
  await db.transaction(async (trx) => {
    const [reg] = await trx('diario_aulas').insert({ turma_id: c.turma.id, disciplina_id: c.disc.id, data: d, bimestre, aulas, conteudo: String(b.conteudo || '').trim().slice(0, 2000) || null, registrado_por: c.uid })
      .onConflict(['turma_id', 'disciplina_id', 'data']).merge({ bimestre, aulas, conteudo: String(b.conteudo || '').trim().slice(0, 2000) || null, registrado_por: c.uid, updated_at: trx.fn.now() }).returning('id');
    // regrava só quem está na turma: a frequência antiga de quem saiu continua guardada
    await trx('diario_frequencia').where({ aula_id: reg.id }).whereIn('aluno_id', alunos).del();
    if (alunos.length) await trx('diario_frequencia').insert(alunos.map((id) => ({ aula_id: reg.id, aluno_id: id, status: faltas.has(id) ? 'F' : 'P' })));
  });
  return { ok: true, faltas: faltas.size, presentes: alunos.length - faltas.size, bimestre, avisos: av.avisos };
}

/** Exclui a chamada de um dia (lançada por engano): apaga o registro da aula e as presenças/faltas dele. */
export async function excluirDia(ctx, turmaId, disciplinaId, dataIso) {
  const c = await contexto(ctx, turmaId, disciplinaId, { lancar: true, dia: dataIso });
  const d = data(dataIso, c.turma.ano);
  const reg = await db('diario_aulas').where({ turma_id: c.turma.id, disciplina_id: c.disc.id, data: d }).first();
  if (!reg) throw new HttpError(404, 'Não há chamada lançada neste dia.');
  if (!c.podeLancar && reg.registrado_por !== c.uid) throw new HttpError(403, 'O substituto só exclui a chamada que ele mesmo lançou.');
  await db.transaction(async (trx) => {
    await trx('diario_frequencia').where({ aula_id: reg.id }).del();
    await trx('diario_aulas').where({ id: reg.id }).del();
  });
  return { ok: true };
}

// Notas parciais pelo esquema da disciplina (uma por avaliação); a M. Geral é calculada (notasService), não gravada.
// Corpo: { bimestre, notas: [{ aluno_id, valores: { <avaliacao_id>: valor | '' } }] } — só as notas alteradas.
export async function salvarNotas(ctx, turmaId, disciplinaId, b) {
  const c = await contexto(ctx, turmaId, disciplinaId, { lancar: true });
  const bimestre = bim(b.bimestre);
  const lista = await alunosDaTurma(c.turma);
  const r = await notasSvc.gravarParciais(c.turma, c.disc.id, bimestre, b.notas, { alunosValidos: lista.map((a) => a.id), nomes: new Map(lista.map((a) => [a.id, a.nome_completo])), usuarioId: c.uid });
  return { ok: true, ...r };
}

// Visão do diário (como o modelo de papel): alunos × dias, faltas, P.M., P.B., Simulado e média geral.
// A turma que sai nas telas do diário não leva dado financeiro (valor da parcela) nem o limite de alunos.
const turmaPublica = (t) => ({ id: t.id, ano: t.ano, serie: t.serie, nome: t.nome, turno: t.turno });

export async function resumo(ctx, turmaId, disciplinaId, bimestre) {
  const c = await contexto(ctx, turmaId, disciplinaId);
  const b = bim(bimestre);
  const alunos = await alunosDaTurma(c.turma);
  const aulas = await db('diario_aulas').where({ turma_id: c.turma.id, disciplina_id: c.disc.id, bimestre: b }).orderBy('data');
  const freq = aulas.length ? await db('diario_frequencia').whereIn('aula_id', aulas.map((a) => a.id)) : [];
  const porAula = Object.fromEntries(aulas.map((a) => [a.id, a]));
  const nt = await notasSvc.notasBimestre(c.turma, c.disc.id, b);
  const dias = aulas.map((a) => ({ data: String(a.data instanceof Date ? a.data.toISOString() : a.data).slice(0, 10), aulas: a.aulas, conteudo: a.conteudo }));
  const linhas = alunos.map((a) => {
    const presenca = {};
    let faltas = 0;
    for (const f of freq.filter((x) => x.aluno_id === a.id)) {
      const au = porAula[f.aula_id];
      presenca[String(au.data instanceof Date ? au.data.toISOString() : au.data).slice(0, 10)] = f.status;
      if (f.status === 'F') faltas += au.aulas;
    }
    const n = nt.porAluno.get(a.id) || {};
    return { aluno_id: a.id, nome: a.nome_completo, presenca, faltas, notas: n.valores || {}, media: n.media ?? null, bruta: n.bruta ?? null, dispensado: !!n.dispensado };
  });
  return {
    turma: turmaPublica(c.turma), disciplina: c.disc, bimestre: b, podeLancar: c.podeLancar, dias, linhas,
    avaliacoes: notasSvc.avaliacoesPublicas(nt.avaliacoes), esquema: { id: nt.esquema.id, descricao: nt.esquema.descricao, formula: nt.esquema.formula, regra: notasSvc.REGRA_SIMULADO[nt.esquema.regra_simulado] || '' },
    media: Number(nt.formula.media), notaDispensa: Number(nt.formula.nota_dispensa), mediaClasse: nt.mediaClasse,
  };
}

/* ---------- relatório: diário de classe mensal ---------- */
const iso = (v) => String(v instanceof Date ? v.toLocaleDateString('en-CA') : v).slice(0, 10);

export async function dadosMensais(ctx, turmaId, disciplinaId, ano, mes) {
  const a = Number(ano), m = Number(mes);
  if (!Number.isInteger(a) || a < 2000 || a > 2100) throw new HttpError(400, 'Ano inválido.');
  if (!Number.isInteger(m) || m < 1 || m > 12) throw new HttpError(400, 'Mês inválido.');
  const c = await contexto(ctx, turmaId, disciplinaId);
  if (c.turma.ano !== a) throw new HttpError(400, `Esta turma é de ${c.turma.ano}, não de ${a}.`);
  const ini = `${a}-${String(m).padStart(2, '0')}-01`;
  const dias = new Date(a, m, 0).getDate();
  const fim = `${a}-${String(m).padStart(2, '0')}-${String(dias).padStart(2, '0')}`;
  const alunos = await alunosDaTurma(c.turma);
  const aulas = (await db('diario_aulas').where({ turma_id: c.turma.id, disciplina_id: c.disc.id }).whereBetween('data', [ini, fim]).orderBy('data'))
    .map((x) => ({ ...x, dia: Number(iso(x.data).slice(8, 10)) }));
  const freq = aulas.length ? await db('diario_frequencia').whereIn('aula_id', aulas.map((x) => x.id)) : [];
  // bimestre do mês: o que mais aparece nas aulas lançadas (senão, pelo mês)
  const cont = {};
  for (const x of aulas) cont[x.bimestre] = (cont[x.bimestre] || 0) + 1;
  const doMes = Object.entries(cont).sort((p, q) => q[1] - p[1])[0]?.[0];
  const bimestre = Number(doMes) || (await calendario.bimestreDaData(c.turma, ini)).numero;
  const nt = await notasSvc.notasBimestre(c.turma, c.disc.id, bimestre);
  const porId = Object.fromEntries(aulas.map((x) => [x.id, x]));
  const linhas = alunos.map((al) => {
    const marcas = {};
    let faltas = 0;
    for (const f of freq.filter((x) => x.aluno_id === al.id)) {
      const au = porId[f.aula_id];
      marcas[au.dia] = f.status;
      if (f.status === 'F') faltas += au.aulas;
    }
    const n = nt.porAluno.get(al.id) || {};
    return { nome: al.nome_completo, marcas, faltas, notas: n.valores || {}, media: n.media ?? null };
  });
  const titular = await db('turma_professores as v').join('usuarios as u', 'u.id', 'v.usuario_id').where({ 'v.turma_id': c.turma.id, 'v.disciplina_id': c.disc.id }).whereNull('v.ate').pluck('u.nome_completo');
  const subs = await db('diario_substituicoes as s').join('usuarios as u', 'u.id', 's.substituto_id').where({ 's.turma_id': c.turma.id, 's.disciplina_id': c.disc.id }).whereBetween('s.data', [ini, fim]).orderBy('s.data').select('s.data', 'u.nome_completo');
  const nomes = [...titular, ...subs.map((s) => `${s.nome_completo} (substituto em ${iso(s.data).slice(8, 10)}/${iso(s.data).slice(5, 7)})`)];
  return {
    turma: turmaPublica(c.turma), disciplina: c.disc, ano: a, mes: m, diasNoMes: dias, bimestre, professores: nomes,
    avaliacoes: notasSvc.avaliacoesPublicas(nt.avaliacoes), media: Number(nt.formula.media), formulaMedia: [nt.esquema.formula, notasSvc.REGRA_SIMULADO[nt.esquema.regra_simulado]].filter(Boolean).join('; '),
    aulas: aulas.map((x) => ({ dia: x.dia, data: iso(x.data), aulas: x.aulas, conteudo: x.conteudo })),
    linhas,
  };
}
