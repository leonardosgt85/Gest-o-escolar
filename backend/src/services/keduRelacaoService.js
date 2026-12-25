// Relação de alunos: compara as matrículas do ano com as da Kedu e resolve as diferenças. Nada é cancelado lá sem alguém confirmar.
import { db } from '../db.js';
import { HttpError, soDigitos } from '../util.js';
import * as kedu from '../integracoes/kedu/index.js';
import * as cob from './cobrancasService.js';
import { carregar } from './documentosService.js';
import * as naKedu from './keduMatriculaService.js';
import { evento } from './matriculasService.js';
import { chaveTxt } from './series.js';

const EFETIVADAS = ['ativa', 'concluida'];
const TURNO = { MANHA: 'Matutino', TARDE: 'Vespertino', INTEGRAL: 'Integral' };
const numero = (a, ano) => String(a.matricula ?? '').trim() || `${ano}${String(a.aluno_id).padStart(6, '0')}`;
const igual = (a, b) => chaveTxt(a) === chaveTxt(b);
const digitos = (a, b) => soDigitos(a || '') === soDigitos(b || '');

/* ---------- comparar ---------- */
async function daEscola(ano) {
  const l = await db('matriculas as m').join('alunos as a', 'a.id', 'm.aluno_id').whereNull('a.excluido_em').where({ 'm.ano': ano })
    .leftJoin('turmas as t', 't.id', 'm.turma_id').leftJoin('kedu_matriculas as k', (j) => j.on('k.matricula_id', 'm.id').andOnVal('k.ambiente', kedu.ambiente()).andOnVal('k.situacao', '<>', 'cancelada'))
    .orderBy('a.nome_completo').select('m.id', 'm.aluno_id', 'm.status', 'm.serie', 'm.turno', 'm.responsavel_chave', 'a.nome_completo as aluno', 'a.matricula', 't.nome as turma', 'k.kedu_id', 'k.erro', 'k.situacao as envio');
  return l.map((m) => ({ ...m, registro: numero(m, ano) }));
}
function diferencas(m, k, resp) {
  const d = []; const compara = (campo, aqui, la, ok) => { if (!ok) d.push({ campo, aqui: aqui || '—', la: la || '—' }); };
  compara('Nome do aluno', m.aluno, k.aluno, igual(m.aluno, k.aluno));
  compara('Nº de matrícula', m.registro, k.registro, m.registro === k.registro);
  const nivel = kedu.nivelDaSerie(m.serie);
  compara('Série', m.serie, k.serie, !!k.serie && (!k.nivel || k.nivel === nivel) && kedu.chaveDaSerie(k.serie, nivel) === kedu.chaveDaSerie(m.serie, nivel));
  compara('Turno', m.turno, TURNO[k.turno], kedu.turnoDaKedu(m.turno) === k.turno);
  if (m.turma) compara('Turma', m.turma, k.turma, igual(m.turma, k.turma));
  if (resp) {
    const r = k.responsavel;
    if (!r || !digitos(resp.cpf, r.cpf)) d.push({ campo: 'Responsável', aqui: resp.nome, la: r?.nome || '—', manual: true }); // muda quem paga: é com a Kedu
    else {
      compara('Nome do responsável', resp.nome, r.nome, igual(kedu.nomeAceito(resp.nome), r.nome));
      compara('E-mail do responsável', resp.email, r.email, igual(resp.email, r.email));
      const e = r.endereco || {};
      const txt = (x) => [x.rua, x.numero, x.bairro, x.cidade, x.uf, x.cep].filter(Boolean).join(', ');
      compara('Endereço do responsável', txt(resp), txt(e), kedu.mesmoEndereco(resp, e));
    }
  }
  return d;
}

export async function comparar(ano) {
  kedu.exigeConfigurada();
  if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw new HttpError(400, 'Informe um ano válido.');
  const la = (await kedu.matriculasDoAno(ano)).filter((k) => !k.cancelada);
  const aqui = await daEscola(ano);
  const porCodigo = new Map(la.map((k) => [k.id, k]));
  const porNumero = new Map(); for (const k of la) porNumero.set(k.registro, porNumero.has(k.registro) ? null : k); // número repetido lá não identifica ninguém
  const usados = new Set();
  const r = { iguais: 0, andamento: [], so_aqui: [], so_la: [], diferentes: [] };
  const base = (m) => ({ matricula_id: m.id, aluno: m.aluno, serie: m.serie, turno: m.turno, turma: m.turma, registro: m.registro });
  // primeiro os que já têm código: um número igual não pode tomar o lugar deles
  const pares = new Map();
  for (const m of aqui) { const k = m.kedu_id && porCodigo.get(m.kedu_id); if (k) { pares.set(m.id, k); usados.add(k.id); } }
  for (const m of aqui) {
    if (pares.has(m.id) || !EFETIVADAS.includes(m.status)) continue;
    const k = porNumero.get(m.registro);
    if (k && !usados.has(k.id) && igual(k.aluno, m.aluno)) { pares.set(m.id, k); usados.add(k.id); }
  }
  for (const m of aqui) {
    const k = pares.get(m.id);
    if (!EFETIVADAS.includes(m.status)) {
      if (k && !['cancelada', 'transferida', 'nao_renovou'].includes(m.status)) r.andamento.push({ ...base(m), erro: m.erro });
      else if (k) usados.delete(k.id); // encerrada aqui e valendo lá
      else if (m.envio === 'verificar') r.andamento.push({ ...base(m), erro: m.erro });
      continue;
    }
    if (!k) { r.so_aqui.push({ ...base(m), erro: m.erro }); continue; }
    const { responsaveis } = await carregar(m.aluno_id);
    const d = diferencas(m, k, responsaveis[m.responsavel_chave]);
    if (d.length) r.diferentes.push({ ...base(m), kedu_id: k.id, diferencas: d, erro: m.erro }); else r.iguais += 1;
  }
  const encerradas = new Map(aqui.filter((m) => pares.has(m.id) && ['cancelada', 'transferida', 'nao_renovou'].includes(m.status)).map((m) => [pares.get(m.id).id, m.status]));
  for (const k of la) {
    if (usados.has(k.id)) continue;
    const parecido = r.so_aqui.find((x) => igual(x.aluno, k.aluno));
    r.so_la.push({ kedu_id: k.id, aluno: k.aluno, registro: k.registro, serie: k.serie, turno: TURNO[k.turno] || null, turma: k.turma, responsavel: k.responsavel?.nome || null, encerrada: encerradas.get(k.id) || null, sugestao: parecido?.matricula_id || null });
  }
  r.total_aqui = r.iguais + r.diferentes.length + r.so_aqui.length;
  r.total_la = la.length;
  const divergencias = r.so_aqui.length + r.so_la.length + r.diferentes.length;
  const [linha] = await db('kedu_comparacoes').insert({ ano, ambiente: kedu.ambiente(), resultado: JSON.stringify(r), divergencias, feita_em: new Date() }).onConflict(['ano', 'ambiente']).merge().returning('*');
  return linha;
}

export async function ultima(anoPedido) {
  const anos = (await db('anos_letivos').orderBy('ano', 'desc').select('ano', 'ativo'));
  const ano = Number(anoPedido) || anos.find((a) => a.ativo)?.ano || anos[0]?.ano;
  const c = await db('kedu_comparacoes').where({ ano, ambiente: kedu.ambiente() }).first();
  return { ligada: kedu.pronta(), ano, anos: anos.map((a) => a.ano), feita_em: c?.feita_em || null, divergencias: c?.divergencias ?? null, resultado: c?.resultado || null };
}
/** Card do dashboard: diferenças da última comparação dos anos abertos. */
export async function contarDivergencias() {
  if (!kedu.pronta()) return [];
  return db('kedu_comparacoes as c').join('anos_letivos as l', 'l.ano', 'c.ano').where({ 'c.ambiente': kedu.ambiente(), 'l.ativo': true }).where('c.divergencias', '>', 0).orderBy('c.ano', 'desc').select('c.ano', 'c.divergencias as n');
}

/* ---------- resolver ---------- */
async function efetivada(id) {
  const m = await db('matriculas').where({ id }).first();
  if (!m) throw new HttpError(404, 'Matrícula não encontrada.');
  if (!EFETIVADAS.includes(m.status)) throw new HttpError(409, 'Esta matrícula não está efetivada. Compare de novo.');
  return m;
}
/** Só aqui: matricula na Kedu quem já foi efetivado. */
export async function enviar(id) {
  kedu.exigeConfigurada();
  await efetivada(id);
  await naKedu.enviarEfetivada(id);
}
/** Diferentes: leva para a Kedu os dados que valem aqui. */
export async function corrigir(id, usuarioId) {
  kedu.exigeConfigurada();
  const m = await efetivada(id);
  await cob.comTrava(id, async () => {
    const { aluno, responsaveis } = await carregar(m.aluno_id);
    const p = responsaveis[m.responsavel_chave];
    cob.exigeCadastro(p);
    const linha = await naKedu.linhaViva(id);
    const registro = numero({ matricula: aluno.matricula, aluno_id: aluno.id }, m.ano);
    const k = linha?.kedu_id ? await kedu.matriculaCompleta(linha.kedu_id) : (await kedu.matriculasDoAno(m.ano)).find((x) => !x.cancelada && x.registro === registro && igual(x.aluno, aluno.nome_completo));
    if (!k || k.cancelada) throw new HttpError(409, 'Esta matrícula não está mais na Kedu. Compare de novo.');
    if (!k.responsavel || !digitos(p.cpf, k.responsavel.cpf)) throw new HttpError(409, 'O responsável desta matrícula é outro na Kedu. Isso muda quem paga as parcelas: resolva direto com a Kedu.');
    if (!igual(k.aluno, aluno.nome_completo)) await kedu.renomearDependente(k.dependenteRef, aluno.nome_completo);
    if (!kedu.mesmoResponsavel(p, k.responsavel)) await kedu.atualizarResponsavel(k.responsavel.ref, p);
    await naKedu.igualarMatricula(id, { m, k, registro });
    await evento(db, id, 'kedu_corrigida', 'Dados corrigidos na Kedu', 'Aluno, responsável, série, turno e turma iguais aos do sistema.', usuarioId);
  });
}
async function soLa(ano, keduId) {
  const k = await kedu.matriculaCompleta(keduId);
  if (!k || k.cancelada || k.ano !== ano) throw new HttpError(409, 'Esta matrícula não está mais na Kedu. Compare de novo.');
  if (await db('kedu_matriculas as k').join('matriculas as m', 'm.id', 'k.matricula_id').where({ 'k.kedu_id': keduId, 'k.ambiente': kedu.ambiente() }).whereNot({ 'k.situacao': 'cancelada' }).whereNotIn('m.status', SEM_VALOR).first('k.id')) throw new HttpError(409, 'Esta matrícula já está ligada a um aluno daqui. Compare de novo.');
  return k;
}
const SEM_VALOR = ['cancelada', 'transferida', 'nao_renovou'];
/** Só na Kedu: é um aluno nosso, cadastrado lá por fora. */
export async function ligar(ano, keduId, matriculaId, usuarioId) {
  kedu.exigeConfigurada();
  const m = await efetivada(matriculaId);
  if (m.ano !== ano) throw new HttpError(400, 'A matrícula é de outro ano.');
  await cob.comTrava(matriculaId, async () => {
    if ((await naKedu.linhaViva(matriculaId))?.kedu_id) throw new HttpError(409, 'Este aluno já está ligado a uma matrícula da Kedu.');
    await naKedu.ligarExistente(m, await soLa(ano, keduId));
    await evento(db, matriculaId, 'kedu_ligada', 'Ligada à matrícula que já existia na Kedu', null, usuarioId);
  });
}
/** Só na Kedu: não é aluno da escola neste ano. */
export async function cancelarLa(ano, keduId, motivo, usuario) {
  kedu.exigeConfigurada();
  const texto = String(motivo || '').trim();
  if (texto.length < 5) throw new HttpError(400, 'Informe o motivo do cancelamento.');
  const k = await soLa(ano, keduId);
  if (!(await kedu.cancelarMatricula(k.id, texto.slice(0, 200)))) throw new HttpError(502, 'A Kedu não cancelou a matrícula.');
  await db('kedu_matriculas').where({ kedu_id: keduId, ambiente: kedu.ambiente() }).update({ situacao: 'cancelada', proxima_em: null, updated_at: new Date() });
  console.log(`[kedu] matrícula ${keduId} (${k.registro}, ${ano}) cancelada na Kedu pelo usuário ${usuario.id}: ${texto.slice(0, 200)}`);
}

/* ---------- rotina ---------- */
const falhouEm = new Map();
/** Uma vez por dia, de madrugada, para os anos abertos. */
export async function compararDeMadrugada() {
  if (!kedu.pronta()) return;
  const [dia, hora] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).split(' ');
  if (Number(hora.slice(0, 2)) < 2) return;
  for (const { ano } of await db('anos_letivos').where({ ativo: true }).select('ano')) {
    const c = await db('kedu_comparacoes').where({ ano, ambiente: kedu.ambiente() }).first(db.raw("to_char(feita_em at time zone 'America/Cuiaba', 'YYYY-MM-DD') as dia"));
    if (c?.dia === dia || Date.now() - (falhouEm.get(ano) || 0) < 60 * 60_000) continue;
    try { await comparar(ano); } catch (e) { falhouEm.set(ano, Date.now()); throw e; }
  }
}
