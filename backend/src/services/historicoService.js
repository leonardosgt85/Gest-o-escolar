// Histórico escolar do aluno: leitura do documento pela IA (rascunho), conferência por uma pessoa e anos gravados.
// Regra central: a IA nunca grava histórico. Só entra em historico_anos o que alguém conferiu e confirmou.
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { db } from '../db.js';
import { HttpError, ehData } from '../util.js';
import * as openai from '../integracoes/openai/index.js';
import { limparReconferencia, tipoPorConteudo } from './matriculasService.js';
import { chaveTxt, etapaChave, normTxt, ordemSerie } from './series.js';

const LIMITE = 10 * 1024 * 1024;
const LEITURA_PRESA_MS = 6 * 60 * 1000; // passou disso, o servidor reiniciou no meio
const agora = () => new Date();
const txt = (v, max) => normTxt(v).slice(0, max);
const evento = (trx, alunoId, titulo, detalhe, usuarioId) => trx('historico_eventos').insert({ aluno_id: alunoId, titulo, detalhe: detalhe || null, usuario_id: usuarioId || null });
const dataIso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));

async function obterAluno(id) {
  const a = Number.isInteger(id) ? await db('alunos').where({ id }).first('id', 'nome_completo', 'data_nascimento') : null;
  if (!a) throw new HttpError(404, 'Aluno não encontrado.');
  return a;
}
async function conferirSenha(usuario, senha) {
  if (!(await bcrypt.compare(String(senha || ''), usuario.senha_hash))) throw new HttpError(403, 'Senha incorreta.');
}
function conferirMotivo(motivo) {
  const t = normTxt(motivo);
  if (t.length < 10) throw new HttpError(400, 'Explique o motivo (mínimo de 10 letras).');
  if (t.length > 500) throw new HttpError(400, 'O motivo pode ter até 500 letras.');
  return t;
}

/** Série no padrão da escola. Fundamental escrito em "série" (sistema de 8 anos) fica em branco: a pessoa decide. */
export function serieDoPapel({ serie_papel, numero, etapa }) {
  const papel = chaveTxt(serie_papel);
  if (etapa === 'medio' && numero >= 1 && numero <= 3) return `${numero}ª SÉRIE`;
  if (etapa === 'fundamental' && numero >= 1 && numero <= 9 && !/serie/.test(papel)) return `${numero}º ANO`;
  return '';
}

/** O documento é mesmo deste aluno? Devolve os avisos que a pessoa precisa aceitar. */
export function divergencias(aluno, dados) {
  const avisos = [];
  const nome = chaveTxt(dados.aluno_nome);
  if (!nome) avisos.push('O nome do aluno não foi encontrado no documento.');
  else if (nome !== chaveTxt(aluno.nome_completo)) avisos.push(`O documento está em nome de "${normTxt(dados.aluno_nome)}".`);
  const nasc = dataIso(aluno.data_nascimento);
  if (ehData(dados.aluno_nascimento) && nasc && dados.aluno_nascimento !== nasc) avisos.push(`O nascimento no documento é ${dados.aluno_nascimento.split('-').reverse().join('/')} e no cadastro é ${nasc.split('-').reverse().join('/')}.`);
  return avisos;
}

// Nomes comuns em outras escolas para as mesmas disciplinas; o que a secretaria ligar à mão vale mais que esta lista.
const NOMES_COMUNS = [['arte', 'artes', 'educacao artistica', 'ed. artistica'], ['ingles', 'lingua inglesa', 'lingua estrangeira - ingles', 'l. e. ingles'], ['portugues', 'lingua portuguesa'], ['educacao fisica', 'ed. fisica'], ['ciencias', 'ciencias naturais', 'ciencias da natureza'], ['producao de texto', 'redacao']];
async function mapaDisciplinas() {
  const daCsm = new Map((await db('disciplinas').select('id', 'nome')).map((d) => [chaveTxt(d.nome), d.id]));
  const mapa = new Map();
  for (const grupo of NOMES_COMUNS) {
    const id = grupo.map((n) => daCsm.get(n)).find(Boolean);
    if (id) for (const n of grupo) mapa.set(n, id);
  }
  for (const e of await db('disciplina_equivalencias')) mapa.set(e.chave, e.disciplina_id);
  for (const [chave, id] of daCsm) mapa.set(chave, id);
  return mapa;
}

/* ---------- consulta ---------- */
async function anosDoAluno(alunoId) {
  const anos = await db('historico_anos as h').leftJoin('usuarios as u', 'u.id', 'h.conferido_por').where({ aluno_id: alunoId }).select('h.*', 'u.nome_completo as conferido_nome');
  const notas = await db('historico_anos_notas as n').leftJoin('disciplinas as d', 'd.id', 'n.disciplina_id').whereIn('historico_ano_id', anos.map((a) => a.id)).orderBy('ordem').select('n.*', 'd.nome as disciplina_csm');
  return anos
    .map((a) => ({ ...a, disciplinas: notas.filter((n) => n.historico_ano_id === a.id).map(({ disciplina, disciplina_id, disciplina_csm, nota, ch }) => ({ nome: disciplina, disciplina_id, disciplina_csm, nota: nota || '', ch: ch || '' })) }))
    .sort((a, b) => a.ano - b.ano || ordemSerie(a.serie) - ordemSerie(b.serie));
}

export async function estado(alunoId) {
  const aluno = await obterAluno(alunoId);
  await db('historico_leituras').where({ aluno_id: alunoId, status: 'lendo' }).where('created_at', '<', new Date(Date.now() - LEITURA_PRESA_MS)).update({ status: 'falhou', erro: 'A leitura foi interrompida. Tente de novo.', updated_at: agora() });
  const [anos, disciplinas, eventos, ultima, anexo] = await Promise.all([
    anosDoAluno(alunoId),
    db('disciplinas').where({ ativo: true }).orderBy('nome').select('id', 'nome'),
    db('historico_eventos as e').leftJoin('usuarios as u', 'u.id', 'e.usuario_id').where({ aluno_id: alunoId }).orderBy('e.id', 'desc').limit(30).select('e.id', 'e.titulo', 'e.detalhe', 'e.ocorrido_em', 'u.nome_completo as usuario'),
    db('historico_leituras').where({ aluno_id: alunoId }).orderBy('id', 'desc').first('id', 'arquivo', 'mime', 'status', 'dados', 'erro'),
    db('matricula_documentos as d').join('matriculas as m', 'm.id', 'd.matricula_id').where({ 'm.aluno_id': alunoId, 'd.chave': 'historico', 'd.versao': 'anexo' }).orderBy('d.id', 'desc').first('d.id', 'd.arquivo', 'd.mime', 'm.ano'),
  ]);
  const leitura = ultima && ['lendo', 'rascunho', 'falhou'].includes(ultima.status) ? ultima : null;
  if (leitura?.status === 'rascunho') leitura.avisos = divergencias(aluno, leitura.dados);
  return { aluno: { id: aluno.id, nome: aluno.nome_completo, nascimento: dataIso(aluno.data_nascimento) }, ia_ligada: openai.ligada(), anexo: anexo || null, leitura, anos, disciplinas, eventos };
}

export async function arquivoDaLeitura(alunoId, leituraId) {
  const l = await db('historico_leituras').where({ id: leituraId, aluno_id: alunoId }).first('conteudo', 'mime', 'arquivo');
  if (!l) throw new HttpError(404, 'Arquivo não encontrado.');
  return l;
}

export async function arquivoDoAnexo(alunoId, documentoId) {
  const d = await db('matricula_documentos as d').join('matriculas as m', 'm.id', 'd.matricula_id').where({ 'd.id': documentoId, 'm.aluno_id': alunoId, 'd.chave': 'historico', 'd.versao': 'anexo' }).first('d.conteudo', 'd.mime', 'd.arquivo');
  if (!d) throw new HttpError(404, 'Arquivo não encontrado.');
  return d;
}

/* ---------- pendências (alerta para todos os usuários) ---------- */
/** Históricos sem nenhum ano registrado: a IA não reconheceu, ou vieram pelo link da família e a matrícula já está paga. */
export async function pendencias() {
  const { rows } = await db.raw(`
    select distinct on (m.aluno_id) m.id as matricula_id, m.aluno_id, a.nome_completo as aluno, m.ano,
      d.created_by is null as pelo_link, l.status as leitura
    from matriculas m
    join alunos a on a.id = m.aluno_id and a.excluido_em is null
    join matricula_documentos d on d.matricula_id = m.id and d.chave = 'historico' and d.versao = 'anexo' and d.origem_ano is null
    left join lateral (select status from historico_leituras x where x.aluno_id = m.aluno_id order by x.id desc limit 1) l on true
    where m.status in ('pre_matricula', 'aguardando_documentos', 'aguardando_assinatura', 'aguardando_parcela', 'ativa')
      and m.historico_reconferencia is null
      and not exists (select 1 from historico_anos h where h.aluno_id = m.aluno_id)
      and (exists (select 1 from matricula_eventos e where e.matricula_id = m.id and e.tipo = 'historico_pendente')
        or (m.status <> 'ativa' and (l.status = 'falhou' or (d.created_by is null and m.parcela1_confirmada_em is not null and coalesce(l.status, '') <> 'lendo'))))
    order by m.aluno_id, m.ano desc`);
  const motivo = (r) => (r.leitura === 'falhou' ? 'A IA não reconheceu o documento' : r.leitura === 'rascunho' ? 'Lido pela IA, falta conferir' : 'Ainda não foi lido');
  return rows.map((r) => ({ matricula_id: r.matricula_id, aluno_id: r.aluno_id, aluno: r.aluno, ano: r.ano, pelo_link: r.pelo_link, motivo: motivo(r) })).sort((a, b) => a.aluno.localeCompare(b.aluno, 'pt-BR'));
}

/** Histórico enviado pela família: lê sozinho, se a escola ligou (HISTORICO_LER_DO_LINK=sim). O resultado é só rascunho. */
export async function lerDoLink(alunoId, matriculaId) {
  if (!config.openai.lerDoLink || !openai.ligada()) return;
  if (await db('historico_anos').where({ aluno_id: alunoId }).first('id')) return;
  const d = await db('matricula_documentos').where({ matricula_id: matriculaId, chave: 'historico', versao: 'anexo' }).first('id');
  if (!d) return;
  // trocou o arquivo: o rascunho do anterior não serve mais
  await db('historico_leituras').where({ aluno_id: alunoId, status: 'rascunho' }).update({ status: 'descartada', dados: null, updated_at: agora() });
  await iniciarLeitura(alunoId, { documentoId: d.id }, null);
}

/* ---------- leitura pela IA ---------- */
function montarRascunho(dados, mapa) {
  return {
    aluno_nome: txt(dados.aluno_nome, 150), aluno_nascimento: txt(dados.aluno_nascimento, 10), duvidas: (dados.duvidas || []).map((d) => txt(d, 300)).filter(Boolean).slice(0, 30),
    anos: (dados.anos || []).slice(0, 15).map((a) => ({
      serie_papel: txt(a.serie_papel, 40), serie: serieDoPapel(a), ano: a.ano || '', escola: txt(a.escola, 200), cidade: txt(a.cidade, 100), uf: txt(a.uf, 2).toUpperCase(),
      resultado: txt(a.resultado, 60), ch_total: txt(a.ch_total, 20), frequencia: txt(a.frequencia, 20),
      disciplinas: (a.disciplinas || []).slice(0, 40).map((d) => ({ nome: txt(d.nome, 120), disciplina_id: mapa.get(chaveTxt(d.nome)) || null, nota: txt(d.nota, 30), ch: txt(d.ch, 20), duvida: !!d.duvida })),
    })),
  };
}

async function processar(id, entrada) {
  try {
    const r = await openai.lerHistorico(entrada);
    if (!r.dados.e_historico || !r.dados.anos?.length) throw new HttpError(422, 'Não encontramos um histórico escolar neste arquivo. Confira se é o documento certo ou preencha à mão.');
    await db('historico_leituras').where({ id, status: 'lendo' }).update({ status: 'rascunho', dados: JSON.stringify(montarRascunho(r.dados, await mapaDisciplinas())), modelo: r.modelo, tokens_entrada: r.entrada, tokens_saida: r.saida, updated_at: agora() });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('historico: leitura', id, e.message);
    await db('historico_leituras').where({ id, status: 'lendo' }).update({ status: 'falhou', erro: e instanceof HttpError ? e.message : 'Não foi possível ler o arquivo. Tente de novo.', updated_at: agora() }).catch(() => {});
  }
}

/** Começa a leitura e volta na hora; a tela acompanha pelo estado. `arquivo` = upload; sem ele, usa o anexo da matrícula. */
export async function iniciarLeitura(alunoId, { documentoId, buffer, nome }, usuarioId) {
  const aluno = await obterAluno(alunoId);
  if (!openai.ligada()) throw new HttpError(409, 'A leitura por IA não está configurada (KEY_GPT_API no .env).');
  let arquivo = txt(nome, 200) || 'historico';
  let conteudo = buffer;
  if (documentoId) {
    const d = await db('matricula_documentos as d').join('matriculas as m', 'm.id', 'd.matricula_id').where({ 'd.id': documentoId, 'm.aluno_id': alunoId, 'd.chave': 'historico', 'd.versao': 'anexo' }).first('d.arquivo', 'd.conteudo');
    if (!d) throw new HttpError(404, 'O histórico anexado na matrícula não foi encontrado.');
    arquivo = d.arquivo; conteudo = d.conteudo;
  }
  if (!Buffer.isBuffer(conteudo) || !conteudo.length) throw new HttpError(400, 'Arquivo vazio.');
  if (conteudo.length > LIMITE) throw new HttpError(413, 'Arquivo muito grande (máximo 10 MB).');
  const tipo = tipoPorConteudo(conteudo);
  if (!tipo) throw new HttpError(400, 'Envie um arquivo PDF, JPG, PNG ou WEBP.');
  let id;
  try {
    id = await db.transaction(async (trx) => {
      const [l] = await trx('historico_leituras').insert({ aluno_id: alunoId, documento_id: documentoId || null, arquivo, mime: tipo.mime, conteudo, status: 'lendo', usuario_id: usuarioId }).returning('id');
      await evento(trx, alunoId, 'Documento enviado para leitura pela IA', arquivo, usuarioId);
      return l.id;
    });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'Já existe uma leitura aberta para este aluno. Confira ou descarte antes de ler outro arquivo.');
    throw e;
  }
  // o nome do arquivo costuma trazer o nome do aluno: para fora vai um nome neutro
  void processar(id, { arquivo: `historico.${tipo.ext}`, mime: tipo.mime, buffer: conteudo });
  return aluno.id;
}

export async function descartarLeitura(alunoId, leituraId, usuarioId) {
  await db.transaction(async (trx) => {
    const n = await trx('historico_leituras').where({ id: leituraId, aluno_id: alunoId }).whereIn('status', ['rascunho', 'falhou']).update({ status: 'descartada', dados: null, updated_at: agora() });
    if (!n) throw new HttpError(409, 'Esta leitura não pode mais ser descartada.');
    await evento(trx, alunoId, 'Leitura descartada', null, usuarioId);
  });
}

/* ---------- conferência ---------- */
export function validarAno(a) {
  const serie = txt(a?.serie, 40).toUpperCase();
  const ano = Number(a?.ano);
  const onde = serie || `ano ${a?.ano || 'sem número'}`;
  if (!etapaChave(serie)) throw new HttpError(400, `Escolha a série de ${onde}.`);
  if (!Number.isInteger(ano) || ano < 1980 || ano > new Date().getFullYear() + 1) throw new HttpError(400, `Confira o ano letivo do ${onde}.`);
  const escola = txt(a.escola, 200);
  if (!escola) throw new HttpError(400, `Informe a escola do ${onde}.`);
  const uf = txt(a.uf, 2).toUpperCase();
  if (uf && !/^[A-Z]{2}$/.test(uf)) throw new HttpError(400, `Confira o estado (UF) do ${onde}.`);
  const usadas = new Set();
  const nomes = new Set();
  const disciplinas = (Array.isArray(a.disciplinas) ? a.disciplinas : []).slice(0, 40).map((d) => ({ disciplina: txt(d?.nome, 120), disciplina_id: Number(d?.disciplina_id) || null, nota: txt(d?.nota, 30) || null, ch: txt(d?.ch, 20) || null })).filter((d) => d.disciplina || d.nota || d.ch);
  for (const d of disciplinas) {
    if (!d.disciplina) throw new HttpError(400, `Há uma nota sem o nome da disciplina no ${onde}.`);
    const n = /^\d+([.,]\d+)?$/.test(d.nota || '') ? Number(d.nota.replace(',', '.')) : null;
    if (n !== null && n > 100) throw new HttpError(400, `Confira a nota de ${d.disciplina} no ${onde}: ${d.nota}.`);
    if (nomes.has(chaveTxt(d.disciplina))) throw new HttpError(400, `${d.disciplina} aparece duas vezes no ${onde}.`);
    nomes.add(chaveTxt(d.disciplina));
    if (d.disciplina_id && usadas.has(d.disciplina_id)) throw new HttpError(400, `Duas disciplinas do ${onde} foram ligadas à mesma disciplina da CSM (${d.disciplina}). Deixe uma delas sem ligação.`);
    usadas.add(d.disciplina_id);
  }
  if (!disciplinas.length && !txt(a.resultado, 60)) throw new HttpError(400, `O ${onde} está sem notas e sem resultado.`);
  return { linha: { serie, ano, escola, cidade: txt(a.cidade, 100) || null, uf: uf || null, resultado: txt(a.resultado, 60) || null, ch_total: txt(a.ch_total, 20) || null, frequencia: txt(a.frequencia, 20) || null }, disciplinas };
}

async function gravarNotas(trx, historicoAnoId, disciplinas) {
  const existentes = new Map((await trx('disciplinas').select('id', 'nome')).map((d) => [d.id, d.nome]));
  await trx('historico_anos_notas').where({ historico_ano_id: historicoAnoId }).del();
  for (const [ordem, d] of disciplinas.entries()) {
    if (d.disciplina_id && !existentes.has(d.disciplina_id)) throw new HttpError(400, `A disciplina escolhida para ${d.disciplina} não existe mais.`);
    await trx('historico_anos_notas').insert({ historico_ano_id: historicoAnoId, ordem, ...d });
    // guarda a ligação para a próxima leitura já vir pronta
    if (d.disciplina_id && chaveTxt(existentes.get(d.disciplina_id)) !== chaveTxt(d.disciplina)) await trx('disciplina_equivalencias').insert({ chave: chaveTxt(d.disciplina), disciplina_id: d.disciplina_id }).onConflict('chave').merge();
  }
}
const repetido = (e, linha) => { if (e.code === '23505') throw new HttpError(409, `O ${linha.serie} de ${linha.ano} já está no histórico. Corrija o que já existe ou tire este ano da lista.`); throw e; };

/** Grava os anos conferidos. Com leituraId, encerra o rascunho; sem ele, é preenchimento à mão. */
export async function confirmar(alunoId, { leitura_id: leituraId, anos, ciente }, usuario) {
  const aluno = await obterAluno(alunoId);
  if (!Array.isArray(anos) || !anos.length) throw new HttpError(400, 'Nenhum ano para gravar.');
  const lista = anos.slice(0, 15).map(validarAno);
  await db.transaction(async (trx) => {
    if (leituraId) {
      const l = await trx('historico_leituras').where({ id: Number(leituraId), aluno_id: alunoId }).forUpdate().first('status', 'dados');
      if (l?.status !== 'rascunho') throw new HttpError(409, 'Esta leitura já foi confirmada ou descartada.');
      const avisos = divergencias(aluno, l.dados);
      if (avisos.length && ciente !== true) throw new HttpError(409, `Confirme que o documento é mesmo deste aluno. ${avisos.join(' ')}`, { confirmar: true });
      await trx('historico_leituras').where({ id: Number(leituraId) }).update({ status: 'confirmada', updated_at: agora() });
      if (avisos.length) await evento(trx, alunoId, 'Documento aceito com dados diferentes do cadastro', avisos.join(' '), usuario.id);
    }
    for (const { linha, disciplinas } of lista) {
      const [h] = await trx('historico_anos').insert({ aluno_id: alunoId, leitura_id: leituraId ? Number(leituraId) : null, ...linha, conferido_por: usuario.id }).returning('id').catch((e) => repetido(e, linha));
      await gravarNotas(trx, h.id, disciplinas);
    }
    await limparReconferencia(trx, alunoId);
    await evento(trx, alunoId, 'Histórico conferido', `${lista.map((x) => `${x.linha.serie} (${x.linha.ano})`).join(', ')}. ${leituraId ? 'Lido pela IA e conferido.' : 'Preenchido à mão.'}`, usuario.id);
  });
}

/** Corrigir ou excluir um ano já conferido exige motivo e senha; o que havia antes fica registrado. */
const resumo = (a) => `${a.serie} (${a.ano}), ${a.escola}; resultado ${a.resultado || '—'}; ${a.disciplinas.map((d) => `${d.nome}: ${d.nota || '—'}${d.ch ? ` / ${d.ch}h` : ''}`).join('; ')}`;
async function anoExistente(alunoId, anoId) {
  const a = (await anosDoAluno(alunoId)).find((x) => x.id === anoId);
  if (!a) throw new HttpError(404, 'Este ano não está mais no histórico.');
  return a;
}
export async function corrigirAno(alunoId, anoId, { motivo, senha, ano }, usuario) {
  const antes = await anoExistente(alunoId, anoId);
  const razao = conferirMotivo(motivo);
  const { linha, disciplinas } = validarAno(ano);
  await conferirSenha(usuario, senha);
  await db.transaction(async (trx) => {
    await trx('historico_anos').where({ id: anoId }).update({ ...linha, conferido_por: usuario.id, conferido_em: agora() }).catch((e) => repetido(e, linha));
    await gravarNotas(trx, anoId, disciplinas);
    await limparReconferencia(trx, alunoId);
    await evento(trx, alunoId, `${linha.serie} (${linha.ano}) corrigido`, `Motivo: ${razao}. Antes: ${resumo(antes)}`, usuario.id);
  });
}
export async function excluirAno(alunoId, anoId, { motivo, senha }, usuario) {
  const antes = await anoExistente(alunoId, anoId);
  const razao = conferirMotivo(motivo);
  await conferirSenha(usuario, senha);
  await db.transaction(async (trx) => {
    await trx('historico_anos').where({ id: anoId }).del();
    await limparReconferencia(trx, alunoId);
    await evento(trx, alunoId, `${antes.serie} (${antes.ano}) excluído`, `Motivo: ${razao}. Antes: ${resumo(antes)}`, usuario.id);
  });
}

/* ---------- histórico da CSM (PDF) ---------- */
// Os modelos impressos usam nomes próprios para algumas disciplinas do cadastro.
const NIVEIS = {
  fundamental: { etapas: ['fund1', 'fund2'], colunas: 9, rotulo: (n) => `${n}º ano`, nomes: { 'lingua inglesa': 'INGLÊS', artes: 'EDUCAÇÃO ARTÍSTICA', arte: 'EDUCAÇÃO ARTÍSTICA' } },
  medio: { etapas: ['medio'], colunas: 3, rotulo: (n) => `${n}ª série`, nomes: { artes: 'ARTE', ingles: 'LÍNGUA INGLESA' } },
};
const LINHAS_NO_MODELO = 22;

/** Preenche a grade do PDF com os anos conferidos. Devolve null quando não há nenhum. */
export function montarGrade(anos, padrao, nivel) {
  const { etapas, colunas, rotulo, nomes } = NIVEIS[nivel];
  const doNivel = anos.filter((a) => etapas.includes(etapaChave(a.serie)));
  if (!doNivel.length) return null;
  const porColuna = (f) => Array.from({ length: colunas }, f);
  const linhas = padrao.map((nome) => ({ nome, anos: porColuna(() => ({ nota: '', ch: '' })) }));
  const g = { ch_total: porColuna(() => ''), resultado: porColuna(() => ''), trajetoria: porColuna(() => ({ ano: '', estabelecimento: '', cidade: '', situacao: '' })), preenchidos: [], repetidos: [] };
  const porSerie = new Map();
  for (const a of doNivel) { // em ordem de ano: se repetiu a série, vale a última vez
    const n = Number(/\d+/.exec(a.serie)[0]);
    if (porSerie.has(n)) g.repetidos.push(rotulo(n));
    porSerie.set(n, a);
  }
  for (const [n, a] of [...porSerie].sort((x, y) => x[0] - y[0])) {
    const i = n - 1;
    g.preenchidos.push(rotulo(n));
    g.ch_total[i] = a.ch_total || '';
    g.resultado[i] = a.resultado || '';
    g.trajetoria[i] = { ano: String(a.ano), estabelecimento: a.escola, cidade: [a.cidade, a.uf].filter(Boolean).join('/'), situacao: a.resultado || '' };
    for (const d of a.disciplinas) {
      const base = normTxt(d.disciplina_csm || d.nome).toUpperCase();
      const nome = nomes[chaveTxt(base)] || base;
      const livre = (alvo) => linhas.find((l) => chaveTxt(l.nome) === chaveTxt(alvo) && !l.anos[i].nota && !l.anos[i].ch);
      let linha = livre(nome) || (linhas.some((l) => chaveTxt(l.nome) === chaveTxt(nome)) ? livre(d.nome) : null);
      if (!linha) { linha = { nome: linhas.some((l) => chaveTxt(l.nome) === chaveTxt(nome)) ? normTxt(d.nome).toUpperCase() : nome, anos: porColuna(() => ({ nota: '', ch: '' })) }; linhas.push(linha); }
      linha.anos[i] = { nota: d.nota, ch: d.ch };
    }
  }
  const usada = (l) => l.anos.some((c) => c.nota || c.ch);
  g.disciplinas = linhas.length > LINHAS_NO_MODELO ? linhas.filter(usada) : linhas;
  return g;
}
export async function gradesDoAluno(alunoId, padrao) {
  const anos = await anosDoAluno(alunoId);
  return { fundamental: montarGrade(anos, padrao.fundamental, 'fundamental'), medio: montarGrade(anos, padrao.medio, 'medio') };
}
