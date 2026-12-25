// Matrícula e contrato na Kedu, em segundo plano. A regra é uma só: deixar a Kedu igual ao que vale aqui.
// Assinou: envia. Efetivou ou trocou de turma: informa a turma. Cancelou a assinatura ou as cobranças: cancela lá.
import { db } from '../db.js';
import { HttpError, soDigitos } from '../util.js';
import { carregar } from './documentosService.js';
import * as kedu from '../integracoes/kedu/index.js';
import * as cob from './cobrancasService.js';
import * as mat from './matriculasService.js';
import { chaveTxt } from './series.js';

const INTERVALOS_MIN = [1, 5, 15, 30, 60]; // entre falhas temporárias; o último se repete
const MAX_FALHAS = 10;
const DIAS_DOCUMENTO = 60; // sem resposta depois disso, a Kedu só guardou o arquivo
const MINUTOS_PARCELAS = 10; // tempo que a Kedu pode levar para gerar as parcelas pedidas
const HORAS_DOCUMENTO = 6; // de quanto em quanto tempo consulta a validação do contrato
const SEM_VALOR = ['cancelada', 'transferida', 'nao_renovou'];
export const NAO_CABE = 'Há parcelas de meses que já venceram, e o contrato da Kedu só aceita uma por mês. Com garantia não é possível; a secretaria pode gerar sem garantia.';
const emMinutos = (n) => new Date(Date.now() + n * 60_000);
const espera = (ms) => new Promise((r) => { setTimeout(r, ms); });

export const linhaViva = (matriculaId) => db('kedu_matriculas').where({ matricula_id: matriculaId }).whereNot({ situacao: 'cancelada' }).first();
const salvar = async (linha, dados) => Object.assign(linha, (await db('kedu_matriculas').where({ id: linha.id }).update({ ...dados, updated_at: new Date() }).returning('*'))[0]);
const registrar = (linha, tipo, titulo, detalhe) => (linha.matricula_id ? mat.evento(db, linha.matricula_id, tipo, titulo, detalhe, null) : null);

/* ---------- uma tarefa por matrícula de cada vez ---------- */
const emAndamento = new Map();
export function acertar(id) {
  const p = (emAndamento.get(id) || Promise.resolve()).catch(() => {}).then(() => rodar(id));
  emAndamento.set(id, p);
  return p.finally(() => { if (emAndamento.get(id) === p) emAndamento.delete(id); });
}
/** Chamado pelo fluxo da matrícula: não faz ninguém esperar e nenhuma falha daqui volta para a tela. */
export function agendar(id) {
  if (!kedu.pronta()) return;
  setImmediate(() => { acertar(id).catch((e) => console.error('matrícula na Kedu', id, e.message)); });
}
export const esperar = async (id) => { await emAndamento.get(id)?.catch(() => {}); };

async function rodar(id) {
  try {
    await cob.comTrava(id, async () => {
      const m = await db('matriculas').where({ id }).first();
      const linha = await linhaViva(id);
      if (linha && linha.ambiente !== kedu.ambiente()) return;
      const plano = await cob.planoVivo(id);
      const vale = !!m && !SEM_VALOR.includes(m.status) && (await mat.estado(id)).checks.assinado;
      if (linha && (linha.situacao === 'cancelando' || (!vale && !plano))) { await cancelarLinha(linha).catch((e) => falhou(linha, e)); return; }
      if (!vale || (!linha && (!kedu.comGarantia() || plano || m.status === 'ativa'))) return; // sem linha e já com cobrança: veio do caminho sem garantia
      const { aluno, responsaveis } = await carregar(m.aluno_id);
      await garantirEnvio(id, { m, aluno, p: responsaveis[m.responsavel_chave] }).catch(() => {}); // a falha já ficou registrada na linha
    });
  } catch (e) { if (e.status !== 409) throw e; } // a geração das cobranças está com a trava e faz este mesmo envio
}

/** Para quem não tem mais matrícula aqui: só resta cancelar na Kedu. */
const cancelarOrfa = (linha) => cancelarLinha(linha).catch((e) => falhou(linha, e));

async function falhou(linha, e) {
  if (!(e instanceof HttpError)) console.error('matrícula na Kedu', linha.id, e.message);
  const texto = (e instanceof HttpError ? e.message : 'Erro inesperado ao falar com a Kedu.').slice(0, 300);
  const falhas = linha.falhas + 1;
  if ((e instanceof HttpError && !e.temporario) || falhas >= MAX_FALHAS) {
    const nova = linha.erro !== texto || linha.proxima_em;
    await salvar(linha, { situacao: linha.situacao === 'cancelando' ? 'cancelando' : 'verificar', erro: texto, falhas, proxima_em: null });
    if (nova) await registrar(linha, 'kedu_verificar', 'Verificar a matrícula na Kedu', texto);
  } else await salvar(linha, { erro: texto, falhas, proxima_em: emMinutos(INTERVALOS_MIN[Math.min(falhas, INTERVALOS_MIN.length) - 1]) });
}

/* ---------- ano, série e turma ---------- */
let fila = Promise.resolve(); // uma por vez: duas matrículas juntas não criam a mesma série em dobro
function emFila(fn) { const p = fila.then(fn); fila = p.catch(() => {}); return p; }
/** Acha a série (e a turma) pelo nome; o que não existir na Kedu é criado com o nome que usamos. */
const estruturaDe = (m, termos, turma) => emFila(async () => {
  const nivel = kedu.nivelDaSerie(m.serie);
  if (!nivel) throw new HttpError(409, `Não reconheci a etapa de ensino da série "${m.serie}" para cadastrar na Kedu.`);
  let ano = await kedu.anoLetivo(m.ano);
  const criar = async (fn, achar, nome) => { await fn(); ano = await kedu.anoLetivo(m.ano); const x = ano && achar(); if (!x) throw new HttpError(502, `A Kedu aceitou criar ${nome}, mas não devolveu na consulta.`); return x; };
  if (!ano) await criar(() => kedu.criarAno(m.ano), () => ano, `o ano ${m.ano}`);
  const acharNivel = () => ano.niveis.find((x) => x.nivel === nivel);
  if (!acharNivel()) await criar(() => kedu.criarNivel(ano.id, nivel), acharNivel, 'o nível de ensino');
  const acharSerie = () => acharNivel().series.find((x) => kedu.chaveDaSerie(x.nome, nivel) === kedu.chaveDaSerie(m.serie, nivel));
  if (!acharSerie()) await criar(() => kedu.criarSerie(acharNivel().id, m.serie, { valor: termos.valor, quantidade: m.parcelas || 12 }), acharSerie, `a série ${m.serie}`);
  let turmaKedu = null;
  if (turma) {
    const turno = kedu.turnoDaKedu(turma.turno);
    const acharTurma = () => { const l = acharSerie().turmas.filter((x) => chaveTxt(x.nome) === chaveTxt(turma.nome)); return l.find((x) => x.turno === turno) || l.find((x) => !x.turno); };
    turmaKedu = acharTurma() || (await criar(() => kedu.criarTurma(acharSerie().id, turma.nome, turma.turno), acharTurma, `a turma ${turma.nome}`));
  }
  return { ano: ano.id, nivel: acharNivel().id, serie: acharSerie().id, turma: turmaKedu?.id || null };
});

/* ---------- envio ---------- */
async function pdfAssinado(id) {
  const buscar = () => db('matricula_documentos').where({ matricula_id: id, chave: 'contrato' }).whereIn('versao', ['assinado_autentique', 'assinado_manual']).orderBy('id', 'desc').first('arquivo', 'conteudo');
  let d = await buscar();
  if (!d) { await mat.sincronizar(id, null); d = await buscar(); } // assinado, mas o arquivo ainda não tinha sido baixado
  if (!d) throw Object.assign(new HttpError(409, 'O contrato assinado ainda não chegou do Autentique. Tente de novo em instantes.'), { temporario: true });
  if (d.conteudo.subarray(0, 5).toString() !== '%PDF-') throw new HttpError(409, 'O contrato assinado não está em PDF, e a Kedu só recebe PDF.');
  return { nome: `contrato-${id}.pdf`, conteudo: d.conteudo };
}
const mudou = (linha, m, p) => linha.responsavel_id != null && (linha.responsavel_id !== p?.id || linha.serie !== m.serie || linha.turno !== m.turno);
const iguais = (a, b) => !!a && ['valor', 'desconto', 'dia'].every((k) => Number(a[k]) === Number(b[k])) && a.vencimentos.join() === b.vencimentos.join();

/** Deixa matrícula e contrato prontos na Kedu e devolve a linha. Pode repetir: aproveita o que já existe lá. Roda dentro da trava da matrícula. */
export async function garantirEnvio(id, { m, aluno, p }) {
  let linha = await linhaViva(id);
  if (linha?.situacao === 'cancelando') { await cancelarLinha(linha); linha = null; }
  if (linha?.kedu_id && m.status !== 'ativa' && mudou(linha, m, p)) { // assinatura à mão: dá para trocar o responsável ou a série depois de enviar
    if (await cob.planoVivo(id)) throw new HttpError(409, 'O responsável, a série ou o turno mudaram depois do envio à Kedu. Desista da geração das cobranças e gere de novo.');
    await cancelarLinha(linha); linha = null;
  }
  if (!linha) {
    const registro = String(aluno.matricula ?? '').trim() || `${m.ano}${String(aluno.id).padStart(6, '0')}`; // o mesmo número que o aluno recebe ao efetivar
    [linha] = await db('kedu_matriculas').insert({ matricula_id: id, ambiente: kedu.ambiente(), registro, ano: m.ano, proxima_em: emMinutos(5) }).returning('*');
  }
  try {
    const termos = await termosPara(m);
    if (!linha.kedu_id) await enviarMatricula(linha, { m, aluno, p, termos });
    if (termos.cabe && (m.status !== 'ativa' || (!linha.contrato_id && await cabeContratoAinda(id)))) await enviarContrato(linha, id, termos);
    if (linha.situacao === 'pendente' || linha.situacao === 'verificar') await salvar(linha, { situacao: 'enviada' });
    const turma = m.status === 'ativa' && m.turma_id ? await db('turmas').where({ id: m.turma_id }).first() : null;
    if (turma && linha.turma_id !== turma.id) await enviarTurma(linha, m, termos, turma);
    await salvar(linha, { erro: null, falhas: 0, proxima_em: null });
  } catch (e) { await falhou(linha, e); throw e; }
  await acompanharDocumento(linha, id);
  return linha;
}

/** A Kedu só aceita, no contrato, os dias de vencimento e os números de parcelas cadastrados na escola. */
export function comRegras(t, { dias, quantidades }) {
  const nao = (motivo) => ({ ...t, cabe: false, motivo });
  if (!t.cabe) return t;
  if (dias.length && !dias.includes(t.dia)) return nao(`A Kedu não aceita vencimento no dia ${t.dia} para esta escola. Dias liberados lá: ${dias.join(', ')}. Peça à Kedu para liberar o dia ${t.dia} ou mude o dia no ano letivo.`);
  if (quantidades.length && !quantidades.includes(t.vencimentos.length)) return nao(`A Kedu não aceita ${t.vencimentos.length} parcelas para esta escola. Quantidades liberadas lá: ${quantidades.join(', ')}.`);
  const [primeiro, ...demais] = t.vencimentos;
  const d = Number(primeiro.slice(8));
  if (!dias.length || dias.includes(d)) return t;
  // 1º vencimento já passou: vai para o próximo dia liberado do mesmo mês
  const outro = dias.find((x) => x > d && x <= new Date(Date.UTC(Number(primeiro.slice(0, 4)), Number(primeiro.slice(5, 7)), 0)).getUTCDate());
  return outro ? { ...t, vencimentos: [`${primeiro.slice(0, 8)}${String(outro).padStart(2, '0')}`, ...demais] } : nao(null);
}
/** Efetivada antiga pode não ter valor ou parcelas: isso não impede de estar na relação da Kedu. */
export async function termosPara(m) {
  if (Number(m.desconto_percentual) >= 100) return { valor: Number(m.valor_parcela || 0), desconto: 0, cabe: false, isento: true }; // bolsa integral: matrícula sem cobrança
  try { return comRegras(cob.termosDa(m), await kedu.regrasDoContrato()); } catch (e) { if (m.status !== 'ativa') throw e; return { valor: 0, desconto: 0, cabe: false }; }
}
/** Com cobranças já geradas sem contrato, ou sem o contrato assinado no sistema, não há contrato a criar lá. */
const cabeContratoAinda = async (id) => !(await cob.planoVivo(id)) && temAssinado(id);
const temAssinado = async (id) => !!(await db('matricula_documentos').where({ matricula_id: id, chave: 'contrato' }).whereIn('versao', ['assinado_autentique', 'assinado_manual']).first('id'));

async function enviarMatricula(linha, { m, aluno, p, termos }) {
  cob.exigeCadastro(p);
  const responsavelRef = await cob.vinculo('pessoa', p.id, async () => (await kedu.acharResponsavel(soDigitos(p.cpf))) || kedu.incluirResponsavel(p));
  const dependenteRef = await cob.vinculoDoAluno(aluno, responsavelRef);
  const naKedu = await kedu.responsavelPorRef(responsavelRef);
  // cadastrado em outro ano ou pelo portal: o boleto precisa ir para o e-mail e o endereço de agora. Se falhar, a relação de alunos aponta a diferença.
  if (naKedu && !kedu.mesmoResponsavel(p, naKedu)) await kedu.atualizarResponsavel(responsavelRef, p).catch((e) => console.error('responsável na Kedu', p.id, e.message));
  const [responsavel, dependente] = [naKedu?.id, await kedu.codigoDoDependente(dependenteRef)];
  if (!responsavel || !dependente) throw new HttpError(502, 'A Kedu não encontrou o cadastro do responsável ou do aluno.');
  const chave = { registro: linha.registro, ano: m.ano, dependente };
  const existente = await kedu.acharMatricula(chave);
  const codigo = existente?.id || (await kedu.incluirMatricula({ ...chave, responsavel, estrutura: await estruturaDe(m, termos), turno: m.turno, rematricula: m.tipo === 'rematricula', isento: termos.isento }));
  await salvar(linha, { kedu_id: codigo, responsavel_kedu: responsavel, dependente_kedu: dependente, responsavel_id: p.id, serie: m.serie, turno: m.turno });
}

async function enviarContrato(linha, id, termos) {
  const naKedu = async () => (await kedu.matriculaPorCodigo(linha.kedu_id))?.contratos || [];
  if (linha.contrato_id && (iguais(linha.termos, termos) || pedidasHaPouco(linha))) return;
  let contrato = (await naKedu()).find((c) => !linha.contrato_id || c.id === linha.contrato_id);
  if (linha.contrato_id && contrato?.planoRef) return; // parcelas já geradas: o contrato não muda mais
  const ok = contrato?.planoRef || (await kedu.gravarContrato({ id: contrato?.id, matricula: linha.kedu_id, responsavel: linha.responsavel_kedu, dependente: linha.dependente_kedu, termos }, await pdfAssinado(id)));
  if (!ok) throw new HttpError(502, 'A Kedu não gravou o contrato.');
  contrato ||= (await naKedu()).at(-1);
  if (!contrato) throw new HttpError(502, 'A Kedu aceitou o contrato, mas não devolveu na consulta.');
  const primeira = !linha.contrato_id;
  await salvar(linha, { contrato_id: contrato.id, termos: JSON.stringify(termos) });
  if (primeira) await registrar(linha, 'kedu_enviada', 'Matrícula e contrato enviados à Kedu', `Matrícula ${linha.registro}.`);
}

async function enviarTurma(linha, m, termos, turma) {
  const { turma: codigo } = await estruturaDe({ ...m, serie: turma.serie }, termos, turma);
  const ok = linha.turma_id ? await kedu.trocarTurma({ dependente: linha.dependente_kedu, matricula: linha.kedu_id, turma: codigo }) : await kedu.informarTurma({ dependente: linha.dependente_kedu, registro: linha.registro, turma: codigo });
  if (!ok) throw new HttpError(502, 'A Kedu não gravou a turma.');
  await salvar(linha, { turma_id: turma.id, situacao: 'concluida' });
  await registrar(linha, 'kedu_turma', 'Turma informada à Kedu', `${turma.serie} ${turma.nome} (${turma.turno}).`);
}

/** Envia o contrato para a validação da Kedu e acompanha a resposta. Não segura as cobranças: a falha é tentada de novo. */
async function acompanharDocumento(linha, id) {
  try {
    if (!linha.documento) {
      if (linha.matricula_id && !(await temAssinado(id)) && (await db('matriculas').where({ id }).first('status')).status === 'ativa') return; // veio do sistema antigo, sem o arquivo
      let ja = await kedu.situacaoDoDocumento(linha.kedu_id); // resposta perdida numa tentativa anterior
      if (ja?.situacao === 'DENIED') ja = null;
      if (!ja && !(await kedu.enviarDocumento({ responsavel: linha.responsavel_kedu, dependente: linha.dependente_kedu, matricula: linha.kedu_id, ano: linha.ano }, await pdfAssinado(id)))) throw new HttpError(502, 'A Kedu não recebeu o contrato para validação.');
      await salvar(linha, { documento: ja?.situacao || 'PENDING_VALIDATION', documento_motivo: ja?.motivo?.slice(0, 300) || null, documento_em: new Date() });
    } else if (linha.documento !== 'VALIDATED') {
      const s = await kedu.situacaoDoDocumento(linha.kedu_id);
      if (s && s.situacao !== linha.documento) await registrar(linha, 'kedu_documento', s.situacao === 'VALIDATED' ? 'Contrato validado pela Kedu' : s.situacao === 'DENIED' ? 'Contrato negado pela Kedu' : 'Contrato em validação na Kedu', s.motivo);
      await salvar(linha, { documento: s?.situacao || linha.documento, documento_motivo: s?.motivo?.slice(0, 300) || null, documento_em: new Date() });
    }
  } catch (e) {
    console.error('matrícula na Kedu: documento', linha.id, e.message);
    if (!linha.documento) await salvar(linha, { erro: `O contrato não foi para a validação da Kedu. ${e instanceof HttpError ? e.message : ''}`.slice(0, 300), proxima_em: emMinutos(30) });
    else await salvar(linha, { documento_em: new Date() });
  }
}

/* ---------- relação de alunos ---------- */
/** Efetivada que não está na Kedu: matricula lá, com a turma e o contrato assinado, se houver. */
export async function enviarEfetivada(id) {
  await esperar(id);
  await cob.comTrava(id, async () => {
    const m = await db('matriculas').where({ id }).first();
    const antiga = await linhaViva(id); // o código guardado pode ser de uma matrícula que não existe mais lá
    if (antiga?.kedu_id) { const k = await kedu.matriculaPorCodigo(antiga.kedu_id); if (!k || k.cancelada) await salvar(antiga, { situacao: 'cancelada', proxima_em: null }); }
    const { aluno, responsaveis } = await carregar(m.aluno_id);
    await garantirEnvio(id, { m, aluno, p: responsaveis[m.responsavel_chave] });
  });
}
/** Passa a acompanhar uma matrícula que já existia na Kedu. */
export async function ligarExistente(m, k) {
  const velha = await linhaViva(m.id);
  if (velha) await salvar(velha, { situacao: 'cancelada', proxima_em: null });
  const chave = { ambiente: kedu.ambiente(), tipo: 'aluno', local_id: m.aluno_id };
  if (k.dependenteRef) { // o cadastro ligado passa a ser o do aluno; com cobranças vivas, fica o que elas usam
    const v = db('kedu_vinculos').insert({ ...chave, ref_id: k.dependenteRef }).onConflict(['ambiente', 'tipo', 'local_id']);
    await ((await cob.planoVivo(m.id)) ? v.ignore() : v.merge());
  }
  const s = await kedu.situacaoDoDocumento(k.id);
  const [linha] = await db('kedu_matriculas').insert({ matricula_id: m.id, ambiente: kedu.ambiente(), registro: k.registro, ano: m.ano, situacao: 'enviada', kedu_id: k.id, contrato_id: k.contrato, responsavel_kedu: k.responsavel?.id || null, dependente_kedu: k.dependente, documento: s?.situacao || null, documento_em: s ? new Date() : null }).returning('*');
  return linha;
}
/** Iguala número, série, turno e turma da matrícula na Kedu aos daqui. */
export async function igualarMatricula(id, { m, k, registro }) {
  const linha = (await linhaViva(id)) || (await ligarExistente(m, k));
  const turma = m.turma_id ? await db('turmas').where({ id: m.turma_id }).first() : null;
  const termos = await termosPara(m);
  const estrutura = await estruturaDe(m, termos);
  const turmaKedu = turma ? (await estruturaDe({ ...m, serie: turma.serie }, termos, turma)).turma : null;
  await kedu.atualizarMatricula(k.id, { registro, ano: m.ano, dependente: k.dependente, responsavel: k.responsavel.id, estrutura, turno: m.turno, rematricula: m.tipo === 'rematricula', isento: termos.isento });
  await salvar(linha, { registro });
  if (turmaKedu && !(chaveTxt(k.turma) === chaveTxt(turma.nome) && k.turno === kedu.turnoDaKedu(m.turno))) {
    const ok = k.turma ? await kedu.trocarTurma({ dependente: k.dependente, matricula: k.id, turma: turmaKedu }) : await kedu.informarTurma({ dependente: k.dependente, registro, turma: turmaKedu });
    if (!ok) throw new HttpError(502, 'A Kedu não gravou a turma.');
  }
  await salvar(linha, { turma_id: turma?.id || null, situacao: turma ? 'concluida' : 'enviada', erro: null, falhas: 0, proxima_em: null });
}

/* ---------- parcelas ---------- */
const contratoDaLinha = async (linha) => (linha?.kedu_id && linha.contrato_id ? (await kedu.matriculaPorCodigo(linha.kedu_id))?.contratos.find((x) => x.id === linha.contrato_id) : null);
const pedidasHaPouco = (linha) => !!linha?.parcelas_pedidas_em && Date.now() - new Date(linha.parcelas_pedidas_em) < MINUTOS_PARCELAS * 60_000;
/** O pedido foi feito e as parcelas ainda não apareceram. */
export async function gerandoParcelas(id) { const linha = await linhaViva(id); return pedidasHaPouco(linha) || !!(await contratoDaLinha(linha))?.gerando; }
/** Plano gerado pelo contrato. Nulo se ainda não existe. */
async function planoDaLinha(linha) {
  const c = await contratoDaLinha(linha);
  return c?.planoRef ? kedu.planoPorRef(c.planoRef) : null;
}
export const planoDoContrato = async (id) => planoDaLinha(await linhaViva(id));
export async function parcelasDoContrato(linha) {
  let plano = await planoDaLinha(linha);
  if (!plano && !pedidasHaPouco(linha) && !(await contratoDaLinha(linha))?.gerando) {
    await salvar(linha, { parcelas_pedidas_em: new Date() });
    try {
      if (!(await kedu.gerarParcelasDoContrato(linha.contrato_id))) throw new HttpError(502, 'A Kedu não gerou as parcelas do contrato.');
    } catch (e) { if (!e.temporario) await salvar(linha, { parcelas_pedidas_em: null }); throw e; } // recusou: pode pedir de novo. Sem resposta: espera
  }
  // a Kedu pode terminar em segundo plano: espera um pouco antes de pedir para tentar de novo
  for (let i = 0; i < 10 && !(plano?.cobrancas.length >= linha.termos.vencimentos.length); i += 1) { if (i) await espera(2000); plano = await planoDaLinha(linha); }
  if (!plano) throw new HttpError(502, 'A Kedu ainda está gerando as parcelas. Tente de novo em instantes; nada será cobrado em dobro.');
  return plano;
}

/* ---------- cancelar ---------- */
async function cancelarLinha(linha) {
  if (linha.situacao !== 'cancelando') await salvar(linha, { situacao: 'cancelando', falhas: 0, erro: null, proxima_em: emMinutos(5) });
  // sem código salvo, a resposta pode ter se perdido: procura pelo número antes de dar por encerrado
  const dep = linha.dependente_kedu || (linha.matricula_id && await codigoDoAluno(linha));
  const m = linha.kedu_id ? await kedu.matriculaPorCodigo(linha.kedu_id) : dep ? await kedu.acharMatricula({ registro: linha.registro, ano: linha.ano, dependente: dep }) : null;
  if (m && !m.cancelada && !(await kedu.cancelarMatricula(m.id, 'Cancelada no sistema da escola'))) throw new HttpError(502, 'A Kedu não cancelou a matrícula.');
  await salvar(linha, { situacao: 'cancelada', erro: null, proxima_em: null });
  if (m) await registrar(linha, 'kedu_cancelada', 'Matrícula cancelada na Kedu', `Matrícula ${linha.registro}.`);
}
async function codigoDoAluno(linha) {
  const v = await db('kedu_vinculos as v').join('matriculas as m', 'm.aluno_id', 'v.local_id').where({ 'm.id': linha.matricula_id, 'v.tipo': 'aluno', 'v.ambiente': linha.ambiente }).first('v.ref_id');
  return v ? kedu.codigoDoDependente(v.ref_id) : null;
}
/** Depois de cancelar as cobranças. Se a Kedu falhar, a rotina insiste: as cobranças já estão canceladas. */
export async function cancelarEnviada(id) {
  const linha = await linhaViva(id);
  if (linha) await cancelarLinha(linha).catch((e) => falhou(linha, e));
}

/* ---------- tela e rotina ---------- */
export async function resumo(id, plano) {
  const linha = await linhaViva(id);
  if (!linha && !kedu.comGarantia()) return null;
  let cabe = true; let motivo = null;
  if (!plano && !linha?.contrato_id) { const m = await db('matriculas').where({ id }).first(); try { ({ cabe, motivo } = await termosPara(m)); if (Number(m.desconto_percentual) >= 100) cabe = true; } catch { /* falta valor ou parcelas: a geração explica */ } }
  return {
    situacao: linha?.situacao || null, registro: linha?.kedu_id ? linha.registro : null, erro: linha?.erro || null, tenta_sozinho: !!linha?.proxima_em,
    documento: linha?.documento || null, documento_motivo: linha?.documento_motivo || null, garantia_possivel: cabe !== false, garantia_motivo: motivo || null, pelo_contrato: !!plano?.garantido,
  };
}
export async function tentarDeNovo(id) {
  kedu.exigeConfigurada();
  await db('kedu_matriculas').where({ matricula_id: id, documento: 'DENIED' }).whereNot({ situacao: 'cancelada' }).update({ documento: null, documento_motivo: null }); // negado: envia o contrato outra vez
  await acertar(id);
}

/** Rotina periódica: cobre falha temporária, servidor reiniciado, troca de turma e validação do contrato. */
export async function acertarPendentes() {
  if (!kedu.pronta()) return;
  const l = await db('kedu_matriculas as k').leftJoin('matriculas as m', 'm.id', 'k.matricula_id').where({ 'k.ambiente': kedu.ambiente() }).whereNot({ 'k.situacao': 'cancelada' })
    .where((q) => q.where('k.proxima_em', '<=', new Date())
      .orWhere((x) => x.whereNull('k.matricula_id').whereNot({ 'k.situacao': 'cancelando' }))
      .orWhere((x) => x.whereIn('k.situacao', ['enviada', 'concluida']).where({ 'm.status': 'ativa' }).whereNull('k.proxima_em').whereNotNull('m.turma_id').whereRaw('m.turma_id is distinct from k.turma_id'))
      .orWhere((x) => x.whereIn('k.documento', ['PENDING_VALIDATION', 'DENIED']).whereIn('k.situacao', ['enviada', 'concluida']).where('k.created_at', '>', emMinutos(-1440 * DIAS_DOCUMENTO)).where('k.documento_em', '<', emMinutos(-60 * HORAS_DOCUMENTO))))
    .orderBy('k.id').limit(50).select('k.*');
  for (const linha of l) await (linha.matricula_id ? acertar(linha.matricula_id) : cancelarOrfa(linha)).catch((e) => console.error('matrícula na Kedu', linha.id, e.message));
}
