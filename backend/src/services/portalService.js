// Link de matrícula ou rematrícula para a família: a secretaria gera/envia o link e os pais conferem os dados,
// enviam os documentos do aluno e assinam. Só o pagamento da 1ª parcela depende da escola.
import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, limpar, formatarCpf } from '../util.js';
import { carregar, dadosColegio, ROTULOS } from './documentosService.js';
import * as email from './emailService.js';
import { cifrar, decifrar } from './segredo.js';
import * as mat from './matriculasService.js';
import * as cob from './cobrancasService.js';
import * as comprovantes from './comprovantesService.js';
import * as historico from './historicoService.js';

const DIAS_VALIDADE = 30;
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const nomeColegio = () => dadosColegio().nome || 'Colégio São Mateus';
const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function obterMat(id) {
  const m = await db('matriculas').where({ id }).first();
  if (!m) throw new HttpError(404, 'Matrícula não encontrada.');
  return m;
}

function validarPronta(m) {
  if (['ativa', 'cancelada', 'transferida', 'concluida', 'nao_renovou'].includes(m.status)) throw new HttpError(409, 'Esta matrícula já está encerrada.');
  if (!m.serie || !m.turno || !m.responsavel_chave || m.valor_parcela == null) {
    throw new HttpError(400, 'Defina série, turno, responsável e valores (passos 1 e 2) antes de gerar o link para a família.');
  }
  if (m.assinatura_modo !== 'autentique') throw new HttpError(409, 'A assinatura desta matrícula está no modo manual (presencial). O link da família usa a assinatura digital.');
}

const urlDoToken = (token, m) => `${config.frontendUrl.replace(/\/$/, '')}/${m.tipo === 'nova' ? 'matricula' : 'rematricula'}/${token}`;
const Nome = (m) => (m.tipo === 'nova' ? 'Matrícula' : 'Rematrícula');

/** Gera (ou reaproveita) o link da matrícula. */
export async function garantirLink(id) {
  const m = await obterMat(id);
  validarPronta(m);
  await db.transaction((trx) => mat.puxarDocumentos(trx, id, null));
  if (m.portal_token_enc && m.portal_expira_em && new Date(m.portal_expira_em) > new Date()) {
    const t = decifrar(m.portal_token_enc);
    if (t) return { url: urlDoToken(t, m), expira_em: m.portal_expira_em };
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const expira = new Date(Date.now() + DIAS_VALIDADE * 86_400_000);
  await db('matriculas').where({ id }).update({ portal_token_hash: hash(token), portal_token_enc: cifrar(token), portal_expira_em: expira, updated_at: new Date() });
  return { url: urlDoToken(token, m), expira_em: expira };
}

export async function revogarLink(id, usuarioId) {
  await obterMat(id);
  await db.transaction(async (trx) => {
    await trx('matriculas').where({ id }).update({ portal_token_hash: null, portal_token_enc: null, portal_expira_em: null, updated_at: new Date() });
    await mat.evento(trx, id, 'portal_revogado', 'Link da família cancelado', 'O link enviado deixou de funcionar.', usuarioId);
  });
}

export async function enviarLinkPorEmail(id, destino, usuarioId) {
  const m = await obterMat(id);
  validarPronta(m);
  const { contatos } = await mat.estado(id);
  const c = contatos.emails.find((x) => x.valor.toLowerCase() === String(destino || '').trim().toLowerCase());
  if (!c) throw new HttpError(400, 'Esse e-mail não consta no cadastro do aluno/responsáveis.');
  if (!(await email.configurado())) throw new HttpError(409, 'O envio de e-mail ainda não foi configurado. Vá em Gerencial → E-mail (envio).');
  const { url, expira_em } = await garantirLink(id);
  const [aluno, letivo] = await Promise.all([db('alunos').where({ id: m.aluno_id }).first(), db('anos_letivos').where({ ano: m.ano }).first()]);
  const colegio = nomeColegio();
  const primeiro = String(c.nome || '').split(' ')[0] || 'Olá';
  const prazo = letivo?.encerramento ? new Date(letivo.encerramento).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : null;
  const texto = `Olá, ${primeiro}!\n\nA ${mat.nomeDoTipo(m)} de ${aluno.nome_completo} para ${m.ano} no ${colegio} está aberta. Pelo link abaixo você confere seus dados, envia os documentos do aluno e assina o contrato, tudo pelo celular:\n\n${url}\n\n${prazo ? `Prazo: até ${prazo}.\n` : ''}Depois, a escola confirma o pagamento da 1ª parcela e conclui a ${mat.nomeDoTipo(m)}.\n\nSe você não esperava este e-mail, pode ignorá-lo.`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1c2340">
    <h2 style="color:#0f1a6b;margin:0 0 12px">${Nome(m)} ${m.ano}</h2>
    <p>Olá, <b>${esc(primeiro)}</b>!</p>
    <p>A ${mat.nomeDoTipo(m)} de <b>${esc(aluno.nome_completo)}</b> para ${m.ano} no ${esc(colegio)} está aberta. Pelo botão abaixo você confere seus dados, envia os documentos do aluno e assina o contrato, tudo pelo celular.</p>
    <p style="text-align:center;margin:26px 0"><a href="${url}" style="background:#f5c400;color:#0f1a6b;font-weight:bold;text-decoration:none;padding:14px 26px;border-radius:8px;display:inline-block">Fazer a ${mat.nomeDoTipo(m)}</a></p>
    ${prazo ? `<p style="color:#555">Prazo: até <b>${prazo}</b>.</p>` : ''}
    <p style="color:#555">Depois disso, a escola confirma o pagamento da 1ª parcela e conclui a ${mat.nomeDoTipo(m)}.</p>
    <p style="color:#888;font-size:12px">Se o botão não abrir, copie este endereço no navegador:<br>${url}<br>Se você não esperava este e-mail, pode ignorá-lo.</p></div>`;
  await email.enviar({ para: c.valor, assunto: `${Nome(m)} ${m.ano} — ${aluno.nome_completo}`, html, texto });
  await db.transaction(async (trx) => {
    await trx('matriculas').where({ id }).update({ portal_enviado_em: new Date(), portal_enviado_para: c.valor, updated_at: new Date() });
    await mat.evento(trx, id, 'portal_enviado', `Link da ${mat.nomeDoTipo(m)} enviado à família`, `Enviado por e-mail para ${c.nome} (${c.valor}).`, usuarioId);
  });
  return { url, expira_em };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- lado da família (sem login: o token é a credencial) ---------- */
async function porToken(token) {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(String(token || ''))) throw new HttpError(404, 'Link inválido.');
  const m = await db('matriculas').where({ portal_token_hash: hash(token) }).first();
  if (!m) throw new HttpError(404, 'Link inválido ou cancelado. Peça um novo link à secretaria.');
  if (m.portal_expira_em && new Date(m.portal_expira_em) < new Date()) throw new HttpError(410, 'Este link expirou. Peça um novo link à secretaria.');
  return m;
}

const CAMPOS_RESP = ['email', 'ddd', 'celular', 'telefone', 'cep', 'rua', 'numero', 'complemento', 'bairro', 'cidade', 'uf'];

export async function estadoPublico(token, { atualizar = false } = {}) {
  let m = await porToken(token);
  if (!m.portal_acesso_em) {
    await db.transaction(async (trx) => {
      await trx('matriculas').where({ id: m.id }).update({ portal_acesso_em: new Date() });
      await mat.evento(trx, m.id, 'portal_acessado', 'Família abriu o link', null, null);
    });
  }
  if (atualizar) {
    await mat.sincronizar(m.id, null).catch(() => {});
    await cob.atualizarParaFamilia(m.id).catch(() => {});
  }
  await mat.acompanharFamilia(m.id);
  m = await db('matriculas').where({ id: m.id }).first();
  const e = await mat.estado(m.id);
  const { aluno, responsaveis } = await carregar(m.aluno_id);
  const resp = responsaveis[m.responsavel_chave];
  const letivo = e.letivo;
  const desc = Number(m.desconto_percentual || 0);
  const cheio = m.valor_parcela == null ? null : Number(m.valor_parcela);
  const final = cheio == null ? null : Math.round(cheio * (1 - desc / 100) * 100) / 100;
  const efetivada = m.status === 'ativa';
  const doDoc = (c) => e.assinaturas.find((a) => a.chave === c);
  const envio = e.assinaturas.find((a) => a.signatario_contato && a.status !== 'cancelado');
  return {
    colegio: nomeColegio(),
    aluno: { nome: aluno.nome_completo },
    tipo: m.tipo, ano: m.ano, encerramento: letivo?.encerramento || null,
    serie: m.serie, turno: m.turno,
    financeiro: { parcelas: m.parcelas, dia_vencimento: m.dia_vencimento, valor_parcela: cheio, desconto_percentual: desc, valor_final: final, valor_final_txt: final == null ? null : brl(final) },
    responsavel: resp ? {
      rotulo: ROTULOS[m.responsavel_chave], nome: resp.nome, cpf: formatarCpf(resp.cpf)?.replace(/^(\d{3})\.\d{3}\.\d{3}/, '$1.***.***') || null,
      ...Object.fromEntries(CAMPOS_RESP.map((k) => [k, resp[k] || ''])),
    } : null,
    ficha_medica: { itens: e.ficha_medica.itens, sangue: e.ficha_medica.sangue, dados: e.ficha_medica.dados, anterior: e.ficha_medica.anterior, cadastro: e.ficha_medica.cadastro },
    docs: e.docs_aluno.map((d) => ({ chave: d.chave, rotulo: d.rotulo, enviado: d.ok, arquivo: d.arquivo ? d.arquivo.nome : null, enviado_em: d.arquivo?.enviado_em || null, de_ano: d.arquivo?.de_ano || null })),
    assinaturas: ['contrato', 'termo1', 'termo2'].map((c) => {
      const a = doDoc(c);
      return { chave: c, titulo: { contrato: 'Contrato de prestação de serviços', termo1: 'Termo 1 — Grupo de WhatsApp', termo2: 'Termo 2 — Redes sociais' }[c], status: a?.status || null, link: a && a.status !== 'assinado' && a.status !== 'cancelado' ? a.link : null };
    }),
    modo_assinatura: m.assinatura_modo,
    assinatura_destino: envio ? { canal: envio.canal || 'email', contato: mascararContato(envio.signatario_contato, envio.canal) } : null, // para onde os links foram
    etapas: {
      dados: !!m.dados_confirmados_em,
      documentos: e.checks.docs_entregues === e.checks.docs_total && e.checks.ficha,
      ficha: e.checks.ficha,
      assinatura: e.checks.assinado,
      assinatura_enviada: e.checks.enviado || e.checks.assinado,
      parcela: !!m.parcela1_confirmada_em,
      efetivada,
    },
    pagamento: e.checks.assinado && !efetivada ? await cob.paraFamilia(m.id) : null,
    simulado: e.driver === 'simulado',
  };
}

/** Mostra só o bastante para a pessoa reconhecer: br***a@dominio.com ou (65) *****-1234. */
export function mascararContato(contato, canal) {
  const v = String(contato || '').trim();
  if (canal && canal !== 'email') {
    const d = v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    return d.length >= 10 ? `(${d.slice(0, 2)}) *****-${d.slice(-4)}` : null;
  }
  const i = v.lastIndexOf('@');
  if (i < 1) return null;
  const nome = v.slice(0, i);
  return `${nome.length > 3 ? `${nome.slice(0, 2)}***${nome.slice(-1)}` : `${nome[0]}***`}${v.slice(i)}`;
}

function numeros(v) { return String(v ?? '').replace(/\D/g, ''); }

export async function confirmarDados(token, body) {
  const m = await porToken(token);
  if (m.status === 'ativa') throw new HttpError(409, `${Nome(m)} já concluída.`);
  const { responsaveis } = await carregar(m.aluno_id);
  const resp = responsaveis[m.responsavel_chave];
  if (!resp) throw new HttpError(409, 'Responsável não definido. Procure a secretaria.');
  const d = limpar({ ...Object.fromEntries(CAMPOS_RESP.map((k) => [k, body?.[k]])) });
  if (!d.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) throw new HttpError(400, 'Informe um e-mail válido.');
  const ddd = numeros(d.ddd); const cel = numeros(d.celular);
  if (ddd.length !== 2 || cel.length < 8 || cel.length > 9) throw new HttpError(400, 'Informe o celular com DDD (ex.: 65 99999-1234).');
  if (numeros(d.cep).length !== 8) throw new HttpError(400, 'Informe o CEP com 8 números.');
  if (!d.rua || !d.numero || !d.bairro || !d.cidade || !/^[A-Za-z]{2}$/.test(d.uf || '')) throw new HttpError(400, 'Preencha rua, número, bairro, cidade e UF.');
  const up = {
    email: d.email.toLowerCase().slice(0, 150), ddd, celular: cel,
    telefone: d.telefone ? numeros(d.telefone).slice(0, 20) : null,
    cep: d.cep ? numeros(d.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2').slice(0, 9) : null,
    rua: d.rua?.slice(0, 150) || null, numero: d.numero?.slice(0, 20) || null, complemento: d.complemento?.slice(0, 100) || null,
    bairro: d.bairro?.slice(0, 100) || null, cidade: d.cidade?.slice(0, 100) || null, uf: d.uf ? d.uf.toUpperCase().slice(0, 2) : null,
  };
  const mudou = Object.keys(up).filter((k) => String(resp[k] ?? '') !== String(up[k] ?? ''));
  await db.transaction(async (trx) => {
    if (mudou.length) await trx('pessoas').where({ id: resp.id }).update({ ...up, updated_at: new Date() });
    await trx('matriculas').where({ id: m.id }).update({ dados_confirmados_em: new Date(), updated_at: new Date() });
    await mat.evento(trx, m.id, 'familia_dados', 'Família confirmou os dados cadastrais', mudou.length ? `Atualizou: ${mudou.join(', ')}.` : 'Dados conferidos, sem alterações.', null);
  });
}

export async function anexarDoc(token, chave, buffer, nome) {
  const m = await porToken(token);
  await mat.anexarDocumentoAluno(m.id, chave, buffer, nome, { origem: 'familia' });
  if (chave === 'historico') await historico.lerDoLink(m.aluno_id, m.id).catch((e) => console.error('portal: leitura do histórico', m.id, e.message));
}

export async function salvarFicha(token, body) {
  const m = await porToken(token);
  const { responsaveis } = await carregar(m.aluno_id);
  await mat.salvarFichaMedica(m.id, body, { origem: 'familia', nome: responsaveis[m.responsavel_chave]?.nome || null });
}

export async function iniciarAssinatura(token) {
  const m = await porToken(token);
  if (m.status === 'ativa') throw new HttpError(409, `${Nome(m)} já concluída.`);
  if (!m.dados_confirmados_em) throw new HttpError(409, 'Confirme seus dados antes de assinar.');
  const e = await mat.estado(m.id);
  if (e.checks.docs_entregues < e.checks.docs_total) throw new HttpError(409, 'Envie os documentos do aluno antes de assinar.');
  if (!e.checks.ficha) throw new HttpError(409, 'Preencha a ficha médica antes de assinar.');
  if (!e.checks.enviado && !e.checks.assinado) {
    const { responsaveis } = await carregar(m.aluno_id);
    const resp = responsaveis[m.responsavel_chave];
    await mat.enviarParaAssinatura(m.id, 'email', null, resp?.email);
  }
}

/* ---------- pagamento da 1ª parcela pela família ---------- */
async function pagando(token, fn) {
  const m = await porToken(token);
  if (m.status === 'ativa') throw new HttpError(409, `${Nome(m)} já concluída.`);
  if (!(await mat.estado(m.id)).checks.assinado) throw new HttpError(409, 'O pagamento é liberado depois da assinatura do contrato.');
  if (m.parcela1_confirmada_em) throw new HttpError(409, 'O pagamento da 1ª parcela já foi confirmado.');
  try { return await fn(m); } catch (e) {
    if (e?.extra?.falta && !e.extra.falta.includes('CPF válido')) throw new HttpError(400, `Complete seus dados na etapa 1 e tente de novo. Falta: ${e.extra.falta.join(', ')}.`);
    if (/sendo processadas|não está (mais )?em aberto/.test(e.message)) throw new HttpError(409, 'Só um instante: a situação está mudando. Atualize a página em alguns segundos.');
    // o motivo técnico fica para a secretaria na linha do tempo; a família recebe uma orientação simples
    const motivo = (e instanceof HttpError ? e.message : 'Erro inesperado.').slice(0, 300);
    if (!(e instanceof HttpError)) console.error('portal: pagamento', m.id, e.message);
    const ultimo = await db('matricula_eventos').where({ matricula_id: m.id }).orderBy('id', 'desc').first('tipo', 'detalhe');
    if (ultimo?.tipo !== 'pagamento_falhou' || ultimo.detalhe !== motivo) await mat.evento(db, m.id, 'pagamento_falhou', 'A família não conseguiu abrir o pagamento', motivo, null);
    return null;
  }
}
const INDISPONIVEL = 'A escola já foi avisada. Tente de novo mais tarde ou fale com a secretaria.';

export async function gerarPagamento(token) {
  const ok = await pagando(token, async (m) => {
    const atual = await cob.paraFamilia(m.id);
    if (!atual?.parcela) await cob.gerar(m.id, null);
    return true;
  });
  if (!ok) throw new HttpError(502, `Não conseguimos gerar o pagamento agora. ${INDISPONIVEL}`);
}
export async function abrirPagamento(token, forma) {
  if (!['boleto', 'cartao'].includes(forma)) throw new HttpError(404, 'Forma de pagamento inválida.');
  const url = await pagando(token, async (m) => cob[forma](m.id, await cob.primeiraParcela(m.id)));
  if (!url) throw new HttpError(502, forma === 'cartao' ? 'O cartão não está disponível agora. Você pode pagar pelas outras formas.' : `Não conseguimos abrir o boleto agora. ${INDISPONIVEL}`);
  return url;
}
export async function enviarComprovante(token, buffer, nome, data) {
  const m = await porToken(token);
  if (m.status === 'ativa') throw new HttpError(409, `${Nome(m)} já concluída.`);
  if (m.parcela1_confirmada_em) throw new HttpError(409, 'O pagamento da 1ª parcela já foi informado.');
  await comprovantes.enviar(m.id, await cob.primeiraParcela(m.id), { buffer, nome, data, origem: 'familia' }, null);
}
