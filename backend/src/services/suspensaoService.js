// Conferência final da matrícula: dados completos para o modal, suspensão com motivo e aviso por e-mail ao responsável.
import { db } from '../db.js';
import { HttpError, emailValido, formatarCpf } from '../util.js';
import { carregar, dadosColegio, ROTULOS, telefone } from './documentosService.js';
import * as email from './emailService.js';
import { evento } from './matriculasService.js';

const ENCERRADAS = ['ativa', 'cancelada', 'transferida', 'concluida', 'nao_renovou'];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const endereco = (p) => [[p.rua, p.numero].filter(Boolean).join(', '), p.complemento, p.bairro, [p.cidade, p.uf].filter(Boolean).join('/'), p.cep && `CEP ${p.cep}`].filter(Boolean).join(' · ') || null;

async function obter(id) {
  const m = await db('matriculas').where({ id }).first();
  if (!m) throw new HttpError(404, 'Matrícula não encontrada.');
  return m;
}
async function responsavelDe(m) {
  const { aluno, responsaveis } = await carregar(m.aluno_id);
  return { aluno, responsaveis, resp: responsaveis[m.responsavel_chave] || null };
}

export async function conferencia(id) {
  const m = await obter(id);
  const { aluno: a, responsaveis, resp } = await responsavelDe(m);
  const pessoa = (p, rotulo) => p && { rotulo, nome: p.nome, cpf: formatarCpf(p.cpf) || null, email: p.email || null, celular: telefone(p) || null, endereco: endereco(p) };
  return {
    aluno: {
      nome: a.nome_completo, nascimento: a.data_nascimento, cpf: formatarCpf(a.cpf) || null, rg: a.rg || null, sexo: a.sexo || null,
      naturalidade: [a.naturalidade, a.naturalidade_uf].filter(Boolean).join('/') || null, escola_origem: a.escola_origem || null, endereco: endereco(a),
    },
    contratante: pessoa(resp, ROTULOS[m.responsavel_chave]),
    outros: Object.entries(responsaveis).filter(([k, p]) => p && p.id !== resp?.id && k).map(([k, p]) => pessoa(p, ROTULOS[k])),
    email_pronto: await email.configurado(),
  };
}

/** Envia o aviso e guarda o resultado. Falha de e-mail não desfaz a suspensão: a tela mostra e deixa reenviar. */
export async function avisar(id, usuarioId) {
  const m = await obter(id);
  if (!m.suspensao) throw new HttpError(409, 'Esta matrícula não está suspensa.');
  const { aluno, resp } = await responsavelDe(m);
  const colegio = dadosColegio().nome || 'Colégio São Mateus';
  const primeiro = String(resp?.nome || '').split(' ')[0];
  let erro = null;
  if (!emailValido(resp?.email)) erro = 'O responsável está sem e-mail válido no cadastro.';
  else {
    const motivo = m.suspensao.motivo;
    try {
      await email.enviar({
        para: resp.email, assunto: `Matrícula ${m.ano} suspensa: ${aluno.nome_completo}`,
        texto: `Olá, ${primeiro}!\n\nA matrícula de ${aluno.nome_completo} para ${m.ano} no ${colegio} está suspensa até resolvermos este ponto:\n\n${motivo}\n\nProcure a secretaria para regularizar. Depois disso, a matrícula segue de onde parou.\n\n${colegio}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1c2340">
    <h2 style="color:#0f1a6b;margin:0 0 12px">Matrícula ${m.ano} suspensa</h2>
    <p>Olá, <b>${esc(primeiro)}</b>!</p>
    <p>A matrícula de <b>${esc(aluno.nome_completo)}</b> para ${m.ano} no ${esc(colegio)} está suspensa até resolvermos este ponto:</p>
    <p style="background:#fff8dc;border:1px solid #f0d060;border-radius:8px;padding:12px;white-space:pre-line">${esc(motivo)}</p>
    <p>Procure a secretaria para regularizar. Depois disso, a matrícula segue de onde parou.</p>
    <p style="color:#555">${esc(colegio)}</p></div>`,
      });
    } catch (e) { erro = e instanceof HttpError ? e.message : 'Não foi possível enviar o e-mail agora.'; }
  }
  const novo = { email: resp?.email || null, erro, ...(erro ? {} : { avisado_em: new Date().toISOString() }) };
  // só grava se a suspensão ainda for a mesma (alguém pode ter retomado enquanto o e-mail saía)
  await db('matriculas').where({ id }).whereRaw("suspensao->>'em' = ?", [m.suspensao.em]).update({ suspensao: db.raw('suspensao || ?::jsonb', [JSON.stringify(novo)]), updated_at: new Date() });
  await evento(db, id, erro ? 'suspensao_sem_aviso' : 'suspensao_avisada', erro ? 'Aviso da suspensão não foi enviado' : 'Responsável avisado da suspensão', erro || `E-mail enviado para ${resp.email}.`, usuarioId);
}

export async function suspender(id, motivo, usuario) {
  const texto = String(motivo || '').trim();
  if (texto.length < 10) throw new HttpError(400, 'Explique o motivo da suspensão (mínimo de 10 letras).');
  if (texto.length > 1000) throw new HttpError(400, 'O motivo pode ter até 1000 letras.');
  await db.transaction(async (trx) => {
    const m = await trx('matriculas').where({ id }).forUpdate().first();
    if (!m) throw new HttpError(404, 'Matrícula não encontrada.');
    if (ENCERRADAS.includes(m.status)) throw new HttpError(409, 'Só dá para suspender uma matrícula em andamento.');
    if (m.suspensao) throw new HttpError(409, 'Esta matrícula já está suspensa.');
    await trx('matriculas').where({ id }).update({ suspensao: JSON.stringify({ motivo: texto, por: usuario.nome_completo, usuario_id: usuario.id, em: new Date().toISOString() }), updated_at: new Date() });
    await evento(trx, id, 'suspensa', 'Matrícula suspensa', `Motivo: ${texto}`, usuario.id);
  });
  await avisar(id, usuario.id);
}

export async function retomar(id, usuarioId) {
  await db.transaction(async (trx) => {
    const n = await trx('matriculas').where({ id }).whereNotNull('suspensao').update({ suspensao: null, updated_at: new Date() });
    if (!n) throw new HttpError(409, 'Esta matrícula não está suspensa.');
    await evento(trx, id, 'retomada', 'Matrícula retomada', 'A suspensão foi encerrada.', usuarioId);
  });
}
