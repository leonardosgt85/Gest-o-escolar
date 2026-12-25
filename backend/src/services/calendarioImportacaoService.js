// Importação do calendário oficial (SEDUC): documento → IA → rascunho → conferência → calendário do ano.
// Regra central: a IA nunca grava o calendário. Quem monta os dias e confere a conta é o sistema; quem confirma é uma pessoa.
import { db } from '../db.js';
import { HttpError } from '../util.js';
import * as openai from '../integracoes/openai/index.js';
import * as cal from './calendarioService.js';
import { tipoPorConteudo } from './matriculasService.js';

const LIMITE = 10 * 1024 * 1024;
const LEITURA_PRESA_MS = 6 * 60 * 1000;
export const MINIMO_LDB = 200; // LDB, art. 24, I: mínimo de dias letivos no ano
const agora = () => new Date();
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const LEGENDA_DO_TIPO = { feriado: 'F', recesso: 'RE', planejamento: 'PL', nao_letivo: 'NL', sabado_letivo: 'SL', letivo: 'L' };

export function exigeAno(v) {
  const ano = Number(v);
  if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw new HttpError(400, 'Ano inválido.');
  return ano;
}

/** Resposta da IA → rascunho editável: tipos viram legendas; o que veio inválido ou de outro ano vira dúvida, não some calado. */
export function montarRascunho(d, ano) {
  const duvidas = (d.duvidas || []).map((x) => txt(x, 300)).filter(Boolean);
  if (d.ano && d.ano !== ano) duvidas.unshift(`O documento parece ser de ${d.ano}, e o ano escolhido é ${ano}.`);
  const data = (v, onde) => {
    if (!v) return '';
    if (cal.dataValida(v)) return v;
    duvidas.push(`Data ilegível em ${onde}: "${txt(v, 20)}".`);
    return '';
  };
  const eventos = [];
  for (const e of (d.eventos || []).slice(0, 200)) {
    const nome = txt(e.descricao, 200);
    const inicio = data(e.inicio, nome || 'um evento');
    if (!inicio) { duvidas.push(`"${nome || 'Evento sem nome'}" veio sem data e ficou de fora.`); continue; }
    eventos.push({ legenda: LEGENDA_DO_TIPO[e.tipo] || 'NL', inicio, fim: data(e.fim, nome) || inicio, descricao: nome });
  }
  eventos.sort((a, b) => a.inicio.localeCompare(b.inicio) || a.fim.localeCompare(b.fim));
  return {
    titulo: txt(d.titulo, 100), inicio: data(d.inicio, 'início das aulas'), fim: data(d.fim, 'fim das aulas'),
    total_informado: d.total_dias_letivos || null,
    meses_informados: (d.dias_letivos_por_mes || []).filter((m) => m.mes >= 1 && m.mes <= 12).map((m) => ({ mes: m.mes, dias: m.dias })),
    bimestres: (d.bimestres || []).filter((b) => b.numero >= 1 && b.numero <= 5).map((b) => ({ numero: b.numero, inicio: data(b.inicio, `${b.numero}º bimestre`), fim: data(b.fim, `${b.numero}º bimestre`) })).sort((a, b) => a.numero - b.numero),
    eventos, duvidas: duvidas.slice(0, 30),
  };
}

/** Confere o que veio da tela. `legendas`: Map sigla → {letivo}. */
export function validar(dados, ano, legendas) {
  const inicio = String(dados?.inicio || ''), fim = String(dados?.fim || '');
  if (!cal.dataValida(inicio) || !cal.dataValida(fim)) throw new HttpError(400, 'Informe o início e o fim das aulas.');
  if (fim < inicio) throw new HttpError(400, 'O fim das aulas precisa ser depois do início.');
  if (Number(inicio.slice(0, 4)) !== ano || Number(fim.slice(0, 4)) !== ano) throw new HttpError(400, `As aulas precisam começar e terminar em ${ano}.`);
  const eventos = (Array.isArray(dados.eventos) ? dados.eventos : []).slice(0, 300).map((e, i) => {
    const nome = txt(e?.descricao, 200);
    const onde = nome || `item ${i + 1}`;
    if (!cal.dataValida(e?.inicio)) throw new HttpError(400, `Confira a data de "${onde}".`);
    const ate = e.fim || e.inicio;
    if (!cal.dataValida(ate) || ate < e.inicio) throw new HttpError(400, `Confira a data final de "${onde}".`);
    if (Math.abs(Number(e.inicio.slice(0, 4)) - ano) > 1 || Math.abs(Number(ate.slice(0, 4)) - ano) > 1) throw new HttpError(400, `Confira o ano de "${onde}".`);
    const legenda = String(e.legenda || '').toUpperCase();
    if (!legendas.has(legenda)) throw new HttpError(400, `Escolha o tipo de "${onde}".`);
    return { legenda, inicio: e.inicio, fim: ate, descricao: nome };
  });
  const bimestres = (Array.isArray(dados.bimestres) ? dados.bimestres : []).filter((b) => b?.inicio).map((b) => ({ numero: Number(b.numero), nome: 'Bimestre', inicio: b.inicio, fim: b.fim || null }));
  return { titulo: txt(dados.titulo, 100), inicio, fim, eventos, bimestres };
}

// Quando dois eventos caem no mesmo dia, vale o mais específico: recesso < planejamento/não letivo < feriado < dia com aula.
const PESO = { RE: 1, PL: 2, NL: 2, F: 4 };
const peso = (sigla, letivo) => (letivo ? 5 : PESO[sigla] || 3);

/** Regra pura: período + eventos → todos os dias do calendário. */
export function montarDias({ inicio, fim, eventos, bimestres }, legendas) {
  const dias = new Map();
  for (const data of cal.datasEntre(inicio, fim)) dias.set(data, { data, ...cal.legendaPadrao(data), observacao: null, peso: 0 });
  let fora = 0;
  for (const e of eventos) {
    const letivo = !!legendas.get(e.legenda).letivo;
    const p = peso(e.legenda, letivo);
    const varios = e.inicio !== e.fim;
    for (const data of cal.datasEntre(e.inicio, e.fim)) {
      const d = dias.get(data);
      if (!d) { if (e.legenda !== 'PL') fora += 1; continue; } // semana pedagógica antes das aulas é normal
      if (varios && !letivo && cal.diaSemana(data) >= 6) continue; // num período, sábado e domingo continuam S e D
      if (p >= d.peso) Object.assign(d, { legenda: e.legenda, letivo, observacao: e.descricao || null, peso: p });
    }
  }
  // início e término de bimestre aparecem na grade, sem deixar de ser dia letivo
  for (const b of bimestres) for (const [data, sigla] of [[b.inicio, 'IB'], [b.fim, 'TB']]) {
    const d = data && dias.get(data);
    if (d && d.legenda === 'L' && !d.observacao && legendas.has(sigla)) Object.assign(d, { legenda: sigla, observacao: `${sigla === 'IB' ? 'Início' : 'Término'} do ${b.numero}º bimestre` });
  }
  return { dias: [...dias.values()].map(({ peso: _p, ...d }) => d), fora };
}

const legendasMap = async () => new Map((await cal.legendas()).map((l) => [l.sigla, l]));
const doAno = (ano, trx = db) => trx('calendarios').where({ ano, padrao: true }).first();
const comum = (d) => ['L', 'S', 'D', 'IB', 'TB'].includes(d.legenda) && !d.observacao;

/** O que veio do documento anterior (data + tipo): não é marcação da escola, então a versão nova pode trocar. */
async function doDocumentoAnterior(calendarioId, legendas, trx) {
  const l = await trx('calendario_leituras').where({ calendario_id: calendarioId, status: 'confirmada' }).orderBy('id', 'desc').first('dados');
  const d = l?.dados;
  if (!d?.inicio || !d.fim) return new Set();
  const eventos = (d.eventos_lidos || []).filter((e) => legendas.has(e.legenda) && e.fim >= e.inicio);
  return new Set(montarDias({ inicio: d.inicio, fim: d.fim, eventos, bimestres: [] }, legendas).dias.map((x) => `${x.data}${x.legenda}`));
}

/** Junta o documento com o que a escola já marcou à mão (só onde o documento não diz nada). */
async function resolver(ano, dados, manter, trx = db) {
  const legendas = await legendasMap();
  const v = validar(dados, ano, legendas);
  const { dias, fora } = montarDias(v, legendas);
  const atual = await doAno(ano, trx);
  const antes = atual ? new Map((await trx('calendario_dias').where({ calendario_id: atual.id })).map((d) => [d.data, d])) : new Map();
  const anterior = atual && manter ? await doDocumentoAnterior(atual.id, legendas, trx) : new Set();
  let mantidos = 0;
  if (manter) for (const d of dias) {
    const a = antes.get(d.data);
    if (a && comum(d) && !anterior.has(`${a.data}${a.legenda}`) && !['L', 'S', 'D', 'IB', 'TB'].includes(a.legenda)) { Object.assign(d, { legenda: a.legenda, letivo: a.letivo, observacao: a.observacao }); mantidos += 1; }
  }
  return { v, dias, fora, atual, antes, mantidos };
}

/** Prévia: conta os dias, compara com o documento e avisa o que muda. Não grava nada. */
export async function previa(anoBruto, { dados, manter }) {
  const ano = exigeAno(anoBruto);
  const { v, dias, fora, atual, antes, mantidos } = await resolver(ano, dados, manter !== false);
  const porMes = {};
  for (const d of dias) if (d.letivo) porMes[Number(d.data.slice(5, 7))] = (porMes[Number(d.data.slice(5, 7))] || 0) + 1;
  const total = Object.values(porMes).reduce((s, n) => s + n, 0);
  const avisos = [];
  const informado = Number(dados.total_informado) || null;
  if (informado && informado !== total) avisos.push(`O documento informa ${informado} dias letivos e a conta deu ${total}. Confira os meses com diferença.`);
  if (total < MINIMO_LDB) avisos.push(`São ${total} dias letivos. A LDB pede no mínimo ${MINIMO_LDB}.`);
  if (fora) avisos.push(`${fora} dia(s) marcados no documento ficam fora do período das aulas e não entram.`);
  try { cal.linhasFases({ id: 0, data_inicio: v.inicio, data_fim: v.fim }, v.bimestres, null); } catch (e) { avisos.push(e.message); }
  if (!v.bimestres.length) avisos.push('Sem bimestres. O diário vai usar o mês para definir o bimestre.');
  let aulas = 0;
  if (atual) {
    const sem = dias.filter((d) => !d.letivo).map((d) => d.data);
    aulas = Number((await db('diario_aulas as a').join('turmas as t', 't.id', 'a.turma_id').where('t.ano', ano).where((q) => q.where('t.calendario_id', atual.id).orWhereNull('t.calendario_id'))
      .where((q) => q.whereIn('a.data', sem).orWhere('a.data', '<', v.inicio).orWhere('a.data', '>', v.fim)).count('* as n').first()).n);
    if (aulas) avisos.push(`${aulas} aula(s) já lançadas no diário caem em dias que ficarão sem aula. Os lançamentos não são apagados.`);
  }
  const informados = new Map((dados.meses_informados || []).map((m) => [Number(m.mes), Number(m.dias)]));
  const meses = [...new Set([...Object.keys(porMes).map(Number), ...informados.keys()])].sort((a, b) => a - b).map((mes) => ({ mes, dias: porMes[mes] || 0, informado: informados.get(mes) ?? null }));
  const nomes = await legendasMap();
  const rotulo = (d) => (d ? d.observacao || nomes.get(d.legenda)?.descricao || d.legenda : 'fora do período');
  const novos = new Map(dias.map((d) => [d.data, d]));
  const mudancas = antes.size ? [...new Set([...antes.keys(), ...novos.keys()])].sort().filter((k) => { const a = antes.get(k), d = novos.get(k); return !a || !d || a.legenda !== d.legenda || a.letivo !== d.letivo; }).map((k) => ({ data: k, de: rotulo(antes.get(k)), para: rotulo(novos.get(k)) })) : [];
  return { total, informado, meses, avisos, mantidos, atual: atual ? { id: atual.id, descricao: atual.descricao, mudam: mudancas.length, mudancas: mudancas.slice(0, 60) } : null };
}

/** Grava: cria o calendário padrão do ano ou atualiza o que existe, com dias e bimestres, tudo ou nada. */
export async function confirmar(leituraId, { dados, manter }, usuarioId) {
  return db.transaction(async (trx) => {
    const l = await trx('calendario_leituras').where({ id: leituraId }).forUpdate().first('ano', 'status', 'dados');
    if (l?.status !== 'rascunho') throw new HttpError(409, 'Esta leitura já foi confirmada ou descartada.');
    const { v, dias, atual } = await resolver(l.ano, dados, manter !== false, trx);
    const campos = { descricao: v.titulo || `CALENDÁRIO ESCOLAR ${l.ano}`, data_inicio: v.inicio, data_fim: v.fim, ativo: true, updated_at: agora() };
    let id = atual?.id;
    if (id) await trx('calendarios').where({ id }).update(campos);
    else [{ id }] = await trx('calendarios').insert({ ...campos, ano: l.ano, padrao: true }).returning('id');
    const fases = cal.linhasFases({ id, data_inicio: v.inicio, data_fim: v.fim }, v.bimestres, null);
    await trx('calendario_dias').where({ calendario_id: id }).del();
    for (let i = 0; i < dias.length; i += 300) await trx('calendario_dias').insert(dias.slice(i, i + 300).map((d) => ({ calendario_id: id, ...d })));
    await trx('calendario_fases').where({ calendario_id: id }).whereNull('turma_id').del(); // exceções de turma continuam
    if (fases.length) await trx('calendario_fases').insert(fases);
    await trx('calendario_leituras').where({ id: leituraId }).update({ status: 'confirmada', calendario_id: id, confirmado_por: usuarioId, dados: JSON.stringify({ ...l.dados, ...v, eventos_lidos: l.dados.eventos }), updated_at: agora() });
    return trx('calendarios').where({ id }).first();
  });
}

/* ---------- leitura ---------- */
export async function situacao(anoBruto) {
  const ano = exigeAno(anoBruto);
  await db('calendario_leituras').where({ ano, status: 'lendo' }).where('created_at', '<', new Date(Date.now() - LEITURA_PRESA_MS)).update({ status: 'falhou', erro: 'A leitura foi interrompida. Tente de novo.', updated_at: agora() });
  const ultima = await db('calendario_leituras').where({ ano }).orderBy('id', 'desc').first('id', 'ano', 'arquivo', 'mime', 'status', 'dados', 'erro');
  const origem = await db('calendario_leituras as l').leftJoin('usuarios as u', 'u.id', 'l.confirmado_por').where({ 'l.ano': ano, 'l.status': 'confirmada' }).whereNotNull('l.calendario_id').orderBy('l.id', 'desc').first('l.id', 'l.calendario_id', 'l.arquivo', 'l.updated_at as em', 'u.nome_completo as por');
  // todo arquivo enviado fica guardado, inclusive versões trocadas e os que a IA não conseguiu ler
  const documentos = await db('calendario_leituras as l').leftJoin('usuarios as u', 'u.id', 'l.usuario_id').where({ 'l.ano': ano }).orderBy('l.id', 'desc').select('l.id', 'l.arquivo', 'l.status', 'l.created_at as em', 'u.nome_completo as por');
  return { ia_ligada: openai.ligada(), documentos, leitura: ultima && ['lendo', 'rascunho', 'falhou'].includes(ultima.status) ? ultima : null, origem: origem || null };
}

async function processar(id, entrada) {
  try {
    const r = await openai.lerCalendario(entrada);
    if (!r.dados.e_calendario) throw new HttpError(422, 'Não encontramos um calendário escolar neste arquivo. Confira se é o documento certo ou crie o calendário à mão.');
    await db('calendario_leituras').where({ id, status: 'lendo' }).update({ status: 'rascunho', dados: JSON.stringify(montarRascunho(r.dados, entrada.ano)), modelo: r.modelo, tokens_entrada: r.entrada, tokens_saida: r.saida, updated_at: agora() });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('calendário: leitura', id, e.message);
    await db('calendario_leituras').where({ id, status: 'lendo' }).update({ status: 'falhou', erro: e instanceof HttpError ? e.message : 'Não foi possível ler o arquivo. Tente de novo.', updated_at: agora() }).catch(() => {});
  }
}

export async function iniciar(anoBruto, buffer, nome, usuarioId) {
  const ano = exigeAno(anoBruto);
  if (!openai.ligada()) throw new HttpError(409, 'A leitura por IA não está configurada (KEY_GPT_API no .env).');
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new HttpError(400, 'Arquivo vazio.');
  if (buffer.length > LIMITE) throw new HttpError(413, 'Arquivo muito grande (máximo 10 MB).');
  const tipo = tipoPorConteudo(buffer);
  if (!tipo) throw new HttpError(400, 'Envie um arquivo PDF, JPG, PNG ou WEBP.');
  let l;
  try { [l] = await db('calendario_leituras').insert({ ano, arquivo: txt(nome, 200) || `calendario.${tipo.ext}`, mime: tipo.mime, conteudo: buffer, status: 'lendo', usuario_id: usuarioId }).returning('id'); } catch (e) {
    if (e.code === '23505') throw new HttpError(409, `Já existe uma leitura aberta para ${ano}. Confira ou descarte antes de enviar outro arquivo.`);
    throw e;
  }
  void processar(l.id, { arquivo: `calendario.${tipo.ext}`, mime: tipo.mime, buffer, ano });
  return situacao(ano);
}

export async function descartar(id) {
  const [l] = await db('calendario_leituras').where({ id }).whereIn('status', ['rascunho', 'falhou']).update({ status: 'descartada', dados: null, updated_at: agora() }).returning('ano');
  if (!l) throw new HttpError(409, 'Esta leitura não pode mais ser descartada.');
  return situacao(l.ano);
}
export async function arquivo(id) {
  const l = await db('calendario_leituras').where({ id }).first('conteudo', 'mime', 'arquivo');
  if (!l) throw new HttpError(404, 'Arquivo não encontrado.');
  return l;
}
