// Dashboard da secretaria: números e as listas que os cards abrem.
import { db } from '../db.js';
import { likeSeguro, semAcento, semAcentoSql } from '../util.js';
import * as kedu from '../integracoes/kedu/index.js';
import { COMPROVANTE_VENCIDO } from './alunoRelatorioService.js';
import { resumoBaixas, sincronizar } from './cobrancasService.js';
import { contarDivergencias as relacaoKedu } from './keduRelacaoService.js';
import { pendencias as historicoPendente } from './historicoService.js';
import { inadimplentes, paraConsultar } from './inadimplenciaService.js';
import { aguardando as preCadastrosAguardando } from './preCadastroService.js';

const ANDAMENTO = ['pre_matricula', 'aguardando_documentos', 'aguardando_assinatura', 'aguardando_parcela'];
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const r2 = (n) => Math.round(n * 100) / 100;

/* ---------- matrículas a validar ---------- */
const emAndamento = () => db('matriculas as m').join('alunos as a', 'a.id', 'm.aluno_id').whereNull('a.excluido_em').whereIn('m.status', ANDAMENTO);
const prontas = (q) => q.whereNull('m.suspensao').where({ 'm.status': 'aguardando_parcela' }).whereNotNull('m.parcela1_confirmada_em');
// dados_confirmados_em só é preenchido pela família, no link
const GRUPOS = {
  link: (q) => prontas(q).whereNotNull('m.dados_confirmados_em'),
  secretaria: (q) => prontas(q).whereNull('m.dados_confirmados_em'),
  pagamento: (q) => q.whereNull('m.suspensao').where({ 'm.status': 'aguardando_parcela' }).whereNull('m.parcela1_confirmada_em'),
  familia: (q) => q.whereNull('m.suspensao').whereNot({ 'm.status': 'aguardando_parcela' }).whereNotNull('m.portal_token_hash'),
  suspensas: (q) => q.whereNotNull('m.suspensao'),
};
const contar = async (q) => Number((await q.count('m.id as n').first()).n);
const contarGrupos = async () => Object.fromEntries(await Promise.all(Object.entries(GRUPOS).map(async ([k, f]) => [k, await contar(f(emAndamento()))])));
const buscar = (q, texto) => { const t = String(texto || '').trim().slice(0, 80); if (t) q.whereRaw(`${semAcentoSql('a.nome_completo')} like ?`, [`%${likeSeguro(semAcento(t))}%`]); return q; };

export async function matriculasParaValidar(grupo, busca) {
  const g = Object.hasOwn(GRUPOS, String(grupo)) ? grupo : 'link';
  const provisoria = `exists (select 1 from comprovantes_pagamento x join cobrancas c on c.id = x.cobranca_id join cobranca_planos p on p.id = c.plano_id where p.matricula_id = m.id and p.status <> 'cancelado' and c.numero = 1 and x.situacao = 'aguardando')`;
  const linhas = await buscar(GRUPOS[g](emAndamento()), busca).orderByRaw('coalesce(m.parcela1_confirmada_em, m.updated_at)').limit(300)
    .select('m.id', 'm.ano', 'm.tipo', 'm.serie', 'm.turno', 'm.passo_max', 'm.status', 'm.parcela1_confirmada_em', 'm.portal_acesso_em', 'm.portal_enviado_em', 'm.updated_at', 'm.suspensao', 'a.nome_completo as aluno', db.raw(`${COMPROVANTE_VENCIDO} as comprovante_vencido`), db.raw(`${provisoria} as provisoria`));
  const historico = new Set((await historicoPendente()).map((x) => x.matricula_id));
  const faltaDaFamilia = { pre_matricula: 'Confirmar os dados', aguardando_documentos: 'Enviar documentos e ficha médica', aguardando_assinatura: 'Assinar o contrato e os termos' };
  const situacao = (m) => (m.suspensao ? { texto: `Suspensa: ${m.suspensao.motivo}`, tipo: 'danger' }
    : g === 'pagamento' ? { texto: 'Falta pagar a 1ª parcela', tipo: 'warn' }
      : g === 'familia' ? { texto: m.portal_acesso_em ? faltaDaFamilia[m.status] : 'A família ainda não abriu o link', tipo: 'info' }
        : m.comprovante_vencido ? { texto: 'Verificar o comprovante presencialmente', tipo: 'danger' }
          : m.provisoria ? { texto: 'Pago pelo comprovante, aguardando a Kedu', tipo: 'warn' } : { texto: '1ª parcela paga', tipo: 'ok' });
  return {
    grupo: g, grupos: await contarGrupos(),
    itens: linhas.map((m) => ({ id: m.id, aluno: m.aluno, ano: m.ano, tipo: m.tipo, serie: m.serie, turno: m.turno, desde: m.parcela1_confirmada_em || m.portal_acesso_em || m.portal_enviado_em || m.updated_at, situacao: situacao(m), historico_pendente: historico.has(m.id) })),
  };
}

/* ---------- material e uniformes ---------- */
async function materialEmAberto(ano) {
  const { rows } = await db.raw(`select count(distinct aluno_id)::int as alunos, coalesce(sum(saldo), 0)::float as valor from (
    select i.aluno_id, i.valor_total - coalesce((select sum(p.valor) from aluno_item_pagamentos p where p.aluno_item_id = i.id), 0) as saldo
    from aluno_itens i join alunos a on a.id = i.aluno_id and a.excluido_em is null where i.ano = ? and not i.cancelado) t where saldo > 0.005`, [ano]);
  return { alunos: rows[0].alunos, valor: r2(rows[0].valor) };
}

export async function dashboard(permissoes) {
  const pode = (k) => (permissoes[k] ?? 0) >= 1;
  const ano = (await db('anos_letivos').where({ ativo: true }).max('ano as ano').first())?.ano || Number(hoje().slice(0, 4));
  const doAno = () => db('matriculas as m').join('alunos as a', 'a.id', 'm.aluno_id').whereNull('a.excluido_em').where({ 'm.ano': ano });
  const [grupos, baixas, inad, pre, historico, material, matriculados, andamento, semTurma, relacao] = await Promise.all([
    contarGrupos(), resumoBaixas(), inadimplentes(), pode('academico.alunos.inclusao') ? preCadastrosAguardando() : null, historicoPendente(), pode('academico.itens') ? materialEmAberto(ano) : null,
    contar(doAno().where({ 'm.status': 'ativa' })), contar(doAno().whereIn('m.status', ANDAMENTO)), contar(doAno().where({ 'm.status': 'ativa' }).whereNull('m.turma_id')), relacaoKedu(),
  ]);
  return {
    ano, matriculas: grupos, baixas, inadimplentes: { alunos: inad.alunos, parcelas: inad.parcelas, total: inad.total, confirmados: inad.itens.filter((x) => x.situacao === 'confirmada').length, divergencias: inad.divergencias }, pre_cadastros: pre, historico: historico.length, material, relacao_kedu: relacao.reduce((t, x) => t + Number(x.n), 0), relacao_kedu_anos: relacao.map((x) => ({ ano: x.ano, n: Number(x.n) })),
    informativo: { matriculados, andamento, sem_turma: semTurma },
  };
}

/* ---------- rotina ---------- */
const falhou = new Map(); // matrícula → quando a consulta falhou, para uma com erro não travar a fila
/** Consulta na Kedu, a cada 6 horas, quem tem parcela vencida: sem isso, quem já pagou apareceria como inadimplente. */
export async function atualizarVencidas() {
  if (!kedu.ligada()) return;
  const limite = Date.now() - 6 * 36e5;
  const l = await paraConsultar().where((q) => q.whereNull('p.sincronizado_em').orWhere('p.sincronizado_em', '<', new Date(limite))).groupBy('m.id').orderByRaw('min(p.sincronizado_em) nulls first').limit(500).pluck('m.id');
  for (const id of l.filter((x) => (falhou.get(x) || 0) < limite).slice(0, 20)) {
    try { await sincronizar(id, null); falhou.delete(id); } catch (e) {
      if (e.temporario) return; // Kedu fora do ar: a próxima rodada tenta
      falhou.set(id, Date.now());
      console.error('parcelas vencidas', id, e.message);
    }
  }
}
