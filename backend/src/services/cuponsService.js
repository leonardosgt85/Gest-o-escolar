// Cupons de desconto da matrícula. Um uso = uma matrícula em andamento ou efetivada com o cupom.
import { db } from '../db.js';
import { HttpError, ehData, semAcento } from '../util.js';

const INVALIDO = 'Cupom inválido ou vencido. Confira o código com a escola.';
const FORA = ['cancelada', 'nao_renovou', 'transferida'];
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
export const normal = (c) => semAcento(c).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
const usos = async (id, trx = db) => Number((await trx('matriculas').where({ cupom_id: id }).whereNotIn('status', FORA).count('* as n').first()).n);

function motivoInvalido(c, ano, n) {
  if (!c || c.ano !== ano) return INVALIDO;
  if (!c.ativo || (c.valido_ate && String(c.valido_ate).slice(0, 10) < hoje())) return INVALIDO;
  if (c.limite_usos && n >= c.limite_usos) return 'Este cupom já atingiu o limite de usos. Fale com a escola.';
  return null;
}
/** Cupom valendo agora, pelo código ou pelo id; senão, erro que a família entende. */
export async function exigir({ codigo, id }, ano, trx = db) {
  const cod = normal(codigo);
  const q = trx('cupons').where(id ? { id } : { codigo: cod });
  if (trx !== db) q.forUpdate(); // duas matrículas juntas não passam do limite
  const c = id || cod ? await q.first() : null;
  const erro = motivoInvalido(c, ano, c ? await usos(c.id, trx) : 0);
  if (erro) throw new HttpError(400, erro);
  return c;
}
export const publico = (c) => (c ? { codigo: c.codigo, percentual: Number(c.percentual) } : null);

export async function listar(ano) {
  const l = await db('cupons as c').modify((q) => { if (ano) q.where('c.ano', ano); }).orderBy([{ column: 'c.ativo', order: 'desc' }, { column: 'c.codigo' }]).select('c.*', db('matriculas').whereRaw('cupom_id = c.id').whereNotIn('status', FORA).count('*').as('usos'));
  return l.map((c) => ({ ...c, percentual: Number(c.percentual), usos: Number(c.usos), valendo: !motivoInvalido(c, c.ano, Number(c.usos)) }));
}

function campos(b) {
  const motivo = String(b.motivo || '').trim().slice(0, 100);
  if (motivo.length < 3) throw new HttpError(400, 'Diga o motivo do desconto (ex.: irmãos, indicação, campanha).');
  const ate = b.valido_ate || null;
  if (ate && !ehData(ate)) throw new HttpError(400, 'Data de validade inválida.');
  const lim = b.limite_usos === '' || b.limite_usos == null ? null : Number(b.limite_usos);
  if (lim !== null && (!Number.isInteger(lim) || lim < 1 || lim > 100000)) throw new HttpError(400, 'O limite de usos precisa ser um número a partir de 1.');
  return { motivo, valido_ate: ate, limite_usos: lim };
}
export async function criar(b, usuarioId) {
  const codigo = normal(b.codigo);
  if (codigo.length < 4) throw new HttpError(400, 'O código precisa ter pelo menos 4 letras ou números.');
  const ano = Number(b.ano);
  if (!(await db('anos_letivos').where({ ano: Number.isInteger(ano) ? ano : 0 }).first())) throw new HttpError(400, 'Crie o ano letivo antes do cupom.');
  const pct = Number(String(b.percentual ?? '').replace(',', '.'));
  if (!(pct >= 1 && pct <= 99)) throw new HttpError(400, 'O desconto deve ficar entre 1% e 99%.');
  try { return (await db('cupons').insert({ codigo, ano, percentual: Math.round(pct * 100) / 100, ...campos(b), criado_por: usuarioId }).returning('id'))[0].id; } catch (e) {
    if (e.code === '23505') throw new HttpError(409, `Já existe um cupom ${codigo}.`);
    throw e;
  }
}
/** Código e porcentagem não mudam: o que já foi combinado com as famílias continua valendo. */
export async function atualizar(id, b) {
  const n = await db('cupons').where({ id }).update({ ...campos(b), ativo: b.ativo !== false, updated_at: new Date() });
  if (!n) throw new HttpError(404, 'Cupom não encontrado.');
}
