// Pré-cadastro do aluno novo pelo link: a família preenche dados, documentos e ficha médica e já segue para assinar e pagar.
// O cadastro e a matrícula nascem no envio, tudo ou nada; a escola verifica na conferência final, antes de efetivar.
// Exceção: aluno que parece já existir, ou responsável já cadastrado com outro e-mail, espera a escola conferir antes.
import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, emailValido, semAcento, soDigitos } from '../util.js';
import { OPCOES } from '../fields.js';
import { prepararAluno, prepararPessoa } from './cadastroService.js';
import { precoDe, precosDoAno } from './precosService.js';
import { dadosColegio } from './documentosService.js';
import { cifrar, decifrar } from './segredo.js';
import * as email from './emailService.js';
import * as ficha from './fichaMedica.js';
import * as mat from './matriculasService.js';
import * as portal from './portalService.js';
import * as cupons from './cuponsService.js';
import * as historico from './historicoService.js';

const DIAS_VALIDADE = 30;
const LIMITE = 10 * 1024 * 1024;
const ANDAMENTO = ['pre_matricula', 'aguardando_documentos', 'aguardando_assinatura', 'aguardando_parcela'];
export const PAPEIS = ['Mãe', 'Pai', 'Outros'];
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const agora = () => new Date();
const colegio = () => dadosColegio().nome || 'Colégio São Mateus';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- formato dos dados ---------- */
const ALUNO = ['nome_completo', 'data_nascimento', 'cpf', 'sexo', 'naturalidade', 'naturalidade_uf', 'nacionalidade', 'rg', 'rg_orgao_emissor', 'rg_uf', 'certidao_matricula', 'cor_raca', 'necessidades_especiais', 'necessidades_especiais_complemento', 'escola_origem'];
const RESP = ['papel', 'nome', 'cpf', 'rg', 'rg_orgao_emissor', 'data_nascimento', 'estado_civil', 'profissao', 'email', 'ddd', 'celular'];
const ENDERECO = ['cep', 'rua', 'numero', 'complemento', 'bairro', 'cidade', 'uf'];
const MAX = { nome_completo: 150, nome: 150, email: 150, rua: 150, escola_origem: 150, necessidades_especiais_complemento: 255, naturalidade: 100, complemento: 100, bairro: 100, cidade: 100, profissao: 100, nacionalidade: 60, certidao_matricula: 40, ddd: 2, uf: 2, naturalidade_uf: 2, rg_uf: 2, numero: 20, celular: 20 };
const grupo = (o, campos) => Object.fromEntries(campos.map((k) => [k, String(o?.[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX[k] || 30)]));

/** Só entram os campos previstos, como texto e no tamanho certo. Serve para o rascunho e para a conferência. */
export function normalizar(d) {
  return { aluno: grupo(d?.aluno, ALUNO), endereco: grupo(d?.endereco, ENDERECO), resp: grupo(d?.resp, RESP), outro: grupo(d?.outro, RESP), ...grupo(d, ['serie', 'turno']) };
}

/** Confere tudo o que é preciso para o contrato. Devolve aluno e pessoas prontos para gravar. */
export async function validarDados(bruto, ano) {
  const d = normalizar(bruto);
  const falta = [];
  const exige = (o, campos) => { for (const [k, rotulo] of campos) if (!o[k]) falta.push(rotulo); };
  exige(d.aluno, [['nome_completo', 'nome do aluno'], ['data_nascimento', 'nascimento do aluno'], ['sexo', 'sexo do aluno'], ['naturalidade', 'cidade onde o aluno nasceu']]);
  exige(d.resp, [['papel', 'quem é o responsável'], ['nome', 'nome do responsável'], ['cpf', 'CPF do responsável'], ['email', 'e-mail do responsável'], ['ddd', 'DDD'], ['celular', 'celular']]);
  exige(d.endereco, [['cep', 'CEP'], ['rua', 'rua'], ['numero', 'número'], ['bairro', 'bairro'], ['cidade', 'cidade'], ['uf', 'UF']]);
  exige(d, [['serie', 'série'], ['turno', 'turno']]);
  if (falta.length) throw new HttpError(400, `Falta preencher: ${falta.join(', ')}.`);
  if (!d.aluno.nome_completo.includes(' ')) throw new HttpError(400, 'Escreva o nome completo do aluno.');
  if (!d.resp.nome.includes(' ')) throw new HttpError(400, 'Escreva o nome completo do responsável.');
  if (soDigitos(d.endereco.cep).length !== 8) throw new HttpError(400, 'O CEP precisa ter 8 números.');
  if (![8, 9].includes(soDigitos(d.resp.celular).length)) throw new HttpError(400, 'Celular: informe o número sem o DDD.');
  if (!PAPEIS.includes(d.resp.papel)) throw new HttpError(400, 'Diga se quem preenche é a mãe, o pai ou outro responsável.');
  const temOutro = !!d.outro.nome;
  if (temOutro && (!PAPEIS.includes(d.outro.papel) || d.outro.papel === d.resp.papel)) throw new HttpError(400, 'O segundo responsável precisa ter um papel diferente do primeiro.');
  if (temOutro && d.outro.cpf && soDigitos(d.outro.cpf) === soDigitos(d.resp.cpf)) throw new HttpError(400, 'Os dois responsáveis estão com o mesmo CPF.');
  if (d.aluno.cpf && soDigitos(d.aluno.cpf) === soDigitos(d.resp.cpf)) throw new HttpError(400, 'O aluno e o responsável estão com o mesmo CPF.');
  if (!(await precoDe(ano, d.serie, d.turno))) throw new HttpError(400, 'A série e o turno escolhidos não estão disponíveis. Escolha de novo.');
  const cep = soDigitos(d.endereco.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2');
  const end = { ...d.endereco, cep, uf: d.endereco.uf.toUpperCase() };
  const pessoa = (r, quem) => {
    const { papel: _p, ...x } = r;
    try { return prepararPessoa({ ...x, celular: soDigitos(x.celular), email: x.email.toLowerCase(), ...end }); } catch (e) { throw new HttpError(e.status || 400, `${quem}: ${e.message}`); }
  };
  return { d, resp: pessoa(d.resp, 'Responsável'), outro: temOutro ? pessoa(d.outro, 'Segundo responsável') : null, aluno: { ...d.aluno, naturalidade_uf: d.aluno.naturalidade_uf.toUpperCase(), rg_uf: d.aluno.rg_uf.toUpperCase(), ...end } };
}

/* ---------- link ---------- */
const urlDe = (t) => `${config.frontendUrl.replace(/\/$/, '')}/pre-cadastro/${t}`;
async function obter(id, trx = db) {
  const p = await trx('pre_cadastros').where({ id }).first();
  if (!p) throw new HttpError(404, 'Pré-cadastro não encontrado.');
  return p;
}
async function anoAberto(ano) {
  const l = ano ? await db('anos_letivos').where({ ano: Number(ano) || 0 }).first() : await db('anos_letivos').where({ ativo: true }).orderBy('ano', 'desc').first();
  if (!l) throw new HttpError(409, 'Nenhum ano letivo com matrícula aberta.');
  if (!l.ativo) throw new HttpError(409, `A matrícula de ${l.ano} não está aberta.`);
  return l;
}

export async function criar({ nome, email: para, ano, cupom_id: cupomId }, usuarioId) {
  const l = await anoAberto(ano);
  const contato = String(nome || '').replace(/\s+/g, ' ').trim().slice(0, 150);
  const mail = String(para || '').trim().toLowerCase();
  if (contato.length < 2) throw new HttpError(400, 'Informe o nome do responsável.');
  if (mail && (!emailValido(mail) || mail.length > 150)) throw new HttpError(400, 'E-mail inválido. Use o formato nome@dominio.com.');
  if (!(await precosDoAno(l.ano)).length) throw new HttpError(409, `Nenhuma turma de ${l.ano} tem valor de parcela. Cadastre as turmas antes de enviar o link.`);
  const cupom = cupomId ? await cupons.exigir({ id: Number(cupomId) || 0 }, l.ano) : null;
  const token = crypto.randomBytes(24).toString('base64url');
  const [p] = await db('pre_cadastros').insert({ ano: l.ano, contato_nome: contato, contato_email: mail || null, token_hash: hash(token), token_enc: cifrar(token), expira_em: new Date(Date.now() + DIAS_VALIDADE * 86_400_000), criado_por: usuarioId, cupom_id: cupom?.id || null, dados: JSON.stringify(normalizar({ resp: { nome: contato, email: mail } })) }).returning('id');
  return detalhe(p.id);
}

/** Endereço do link; se venceu, renova o prazo do mesmo endereço. */
export async function link(id) {
  const p = await obter(id);
  if (!['aberto', 'enviado'].includes(p.status)) throw new HttpError(409, 'Este pré-cadastro já foi encerrado.');
  const t = decifrar(p.token_enc);
  if (!t) throw new HttpError(409, 'Este link não pode ser recuperado. Crie outro.');
  if (new Date(p.expira_em) < agora()) await db('pre_cadastros').where({ id }).update({ expira_em: new Date(Date.now() + DIAS_VALIDADE * 86_400_000) });
  return urlDe(t);
}

function modelo({ titulo, nome, paragrafos, botao, url }) {
  const primeiro = String(nome || '').split(' ')[0] || 'Olá';
  return {
    texto: `Olá, ${primeiro}!\n\n${paragrafos.join('\n\n')}${url ? `\n\n${url}` : ''}\n\nSe você não esperava este e-mail, pode ignorá-lo.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1c2340"><h2 style="color:#0f1a6b;margin:0 0 12px">${esc(titulo)}</h2><p>Olá, <b>${esc(primeiro)}</b>!</p>${paragrafos.map((x) => `<p>${esc(x)}</p>`).join('')}
      ${url ? `<p style="text-align:center;margin:26px 0"><a href="${url}" style="background:#f5c400;color:#0f1a6b;font-weight:bold;text-decoration:none;padding:14px 26px;border-radius:8px;display:inline-block">${esc(botao)}</a></p><p style="color:#888;font-size:12px">Se o botão não abrir, copie este endereço no navegador:<br>${url}</p>` : ''}<p style="color:#888;font-size:12px">Se você não esperava este e-mail, pode ignorá-lo.</p></div>`,
  };
}
export async function enviarEmail(id) {
  const p = await obter(id);
  if (p.status !== 'aberto') throw new HttpError(409, 'O pré-cadastro não está com a família.');
  if (!p.contato_email) throw new HttpError(400, 'Este pré-cadastro foi criado sem e-mail. Use Copiar link.');
  if (!(await email.configurado())) throw new HttpError(409, 'O envio de e-mail ainda não foi configurado. Vá em Administração > E-mail, ou use Copiar link.');
  const url = await link(id);
  const m = modelo({ titulo: `Matrícula ${p.ano}`, nome: p.contato_nome, url, botao: p.devolucao ? 'Corrigir o cadastro' : 'Preencher o cadastro',
    paragrafos: p.devolucao ? [`O ${colegio()} conferiu o seu cadastro e pediu um ajuste:`, p.devolucao, 'O que você já preencheu continua lá.']
      : [`Para começar a matrícula de ${p.ano} no ${colegio()}, preencha o cadastro do aluno pelo celular ou computador. Tenha em mãos os documentos do aluno e o seu CPF.`, 'Dá para parar e continuar depois pelo mesmo link. Ao terminar, você já segue para assinar o contrato e pagar a 1ª parcela.'] });
  await email.enviar({ para: p.contato_email, assunto: p.devolucao ? `Ajuste no cadastro da matrícula ${p.ano}` : `Cadastro para a matrícula ${p.ano}`, ...m });
  await db('pre_cadastros').where({ id }).update({ email_em: agora() });
}

/* ---------- lado da família (sem login) ---------- */
async function porToken(token) {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(String(token || ''))) throw new HttpError(404, 'Link inválido.');
  const p = await db('pre_cadastros').where({ token_hash: hash(token) }).first();
  if (!p || p.status === 'descartado') throw new HttpError(404, 'Link inválido ou cancelado. Fale com a secretaria.');
  if (p.status === 'aberto' && new Date(p.expira_em) < agora()) throw new HttpError(410, 'Este link expirou. Peça um novo link à secretaria.');
  return p;
}
async function abertoPorToken(token) {
  const p = await porToken(token);
  if (p.status !== 'aberto') throw new HttpError(409, 'O cadastro já foi enviado à escola. Para mudar algo, fale com a secretaria.');
  return p;
}
const docsDe = (id) => db('pre_cadastro_documentos').where({ pre_cadastro_id: id }).select('id', 'chave', 'arquivo', 'mime', 'created_at');
const listaDocs = (docs) => mat.DOCS_ALUNO.map(([chave, rotulo]) => { const x = docs.find((y) => y.chave === chave); return { chave, rotulo, id: x?.id || null, arquivo: x?.arquivo || null, enviado_em: x?.created_at || null }; });

export async function estadoPublico(token) {
  const p = await porToken(token);
  if (!p.acesso_em) await db('pre_cadastros').where({ id: p.id }).update({ acesso_em: agora() });
  const base = { colegio: colegio(), ano: p.ano, status: p.status };
  if (p.status === 'validado') {
    const m = p.matricula_id && await db('matriculas').where({ id: p.matricula_id }).whereNotNull('portal_token_hash').first('portal_token_enc');
    const t = m && decifrar(m.portal_token_enc);
    return { ...base, continuar: t ? `/matricula/${t}` : null };
  }
  if (p.status === 'enviado') return base; // depois de enviado, o link não mostra mais os dados
  const precos = await precosDoAno(p.ano);
  return {
    ...base, cupom: cupons.publico(p.cupom_id && await db('cupons').where({ id: p.cupom_id }).first()), devolucao: p.devolucao, dados: normalizar(p.dados), turmas: precos,
    opcoes: { sexo: OPCOES.sexo, cor_raca: OPCOES.cor_raca, estado_civil: OPCOES.estado_civil, necessidades_especiais: OPCOES.necessidades_especiais, papel: PAPEIS },
    docs: listaDocs(await docsDe(p.id)),
    ficha_medica: { ...ficha.definicao(), dados: p.ficha_medica || null, anterior: null, cadastro: { tipo_sanguineo: null } },
  };
}
const emAberto = (id) => db('pre_cadastros').where({ id, status: 'aberto' });
export async function salvarRascunho(token, dados) {
  const p = await abertoPorToken(token);
  if (!dados?.aluno) throw new HttpError(400, 'Nada para salvar.');
  await emAberto(p.id).update({ dados: JSON.stringify(normalizar(dados)), updated_at: agora() });
}
export async function salvarFicha(token, body) {
  const p = await abertoPorToken(token);
  await emAberto(p.id).update({ ficha_medica: JSON.stringify({ ...ficha.validar(body), _em: agora().toISOString(), _por: 'familia', _nome: normalizar(p.dados).resp.nome || p.contato_nome }), updated_at: agora() });
}
export async function anexar(token, chave, buffer, nome) {
  const p = await abertoPorToken(token);
  if (!mat.DOCS_ALUNO.some(([k]) => k === chave)) throw new HttpError(400, 'Documento inválido.');
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new HttpError(400, 'Arquivo vazio.');
  if (buffer.length > LIMITE) throw new HttpError(413, 'Arquivo muito grande (máximo 10 MB).');
  const tipo = mat.tipoPorConteudo(buffer);
  if (!tipo) throw new HttpError(400, 'Envie um arquivo PDF, JPG, PNG ou WEBP.');
  const base = String(nome || '').replace(/\.[^.]*$/, '').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || chave;
  const linha = { arquivo: `${chave}-${base}.${tipo.ext}`, mime: tipo.mime, conteudo: buffer, sha256: crypto.createHash('sha256').update(buffer).digest('hex'), created_at: agora() };
  await db('pre_cadastro_documentos').insert({ pre_cadastro_id: p.id, chave, ...linha }).onConflict(['pre_cadastro_id', 'chave']).merge(linha);
}
/** A família aplica (ou tira, com o código vazio) um cupom. */
export async function aplicarCupom(token, codigo) {
  const p = await abertoPorToken(token);
  const c = String(codigo || '').trim() ? await cupons.exigir({ codigo }, p.ano) : null;
  await emAberto(p.id).update({ cupom_id: c?.id || null, updated_at: agora() });
}
/** A escola troca ou tira o cupom durante a conferência. */
export async function trocarCupom(id, cupomId) {
  const p = await obter(id);
  const c = cupomId ? await cupons.exigir({ id: Number(cupomId) || 0 }, p.ano) : null;
  const n = await db('pre_cadastros').where({ id }).whereIn('status', ['aberto', 'enviado']).update({ cupom_id: c?.id || null, updated_at: agora() });
  if (!n) throw new HttpError(409, 'Este pré-cadastro já foi encerrado.');
}
export async function enviarParaEscola(token, corpo) {
  const dados = corpo?.aluno ? corpo : null; // sem dados no envio, vale o rascunho já salvo
  const p = await abertoPorToken(token);
  if (dados) await emAberto(p.id).update({ dados: JSON.stringify(normalizar(dados)), updated_at: agora() });
  await validarDados(dados || p.dados, p.ano);
  if (!p.ficha_medica) throw new HttpError(400, 'Preencha a ficha médica antes de enviar.');
  if (p.cupom_id) await cupons.exigir({ id: p.cupom_id }, p.ano).catch((e) => { throw e instanceof HttpError ? new HttpError(400, 'O cupom não vale mais. Tire o cupom ou use outro para continuar.') : e; });
  const n = await emAberto(p.id).update({ status: 'enviado', enviado_em: agora(), devolucao: null, updated_at: agora() });
  if (n) await seguirSozinho(p.id);
}

/** Cria a matrícula na hora, sem esperar a escola. O que não dá para decidir sozinho fica em "enviado", para a secretaria. */
async function seguirSozinho(id) {
  try {
    const p = await obter(id);
    const v = await validarDados(p.dados, p.ano);
    if ((await encontrados(v.d)).alunos.length) return; // pode ser a mesma criança
    const ja = await cpfDe('pessoas', v.resp.cpf).first('email');
    // quem digita o CPF de alguém já cadastrado só segue com o mesmo e-mail: a matrícula mostra os dados desse cadastro
    if (ja && String(ja.email || '').trim().toLowerCase() !== v.resp.email) return;
    await criarMatricula(p, v, {}, null);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('pré-cadastro: seguir sozinho', id, e.message);
  }
}

/* ---------- lado da escola ---------- */
export async function listar(situacao) {
  const q = db('pre_cadastros as p').leftJoin('usuarios as u', 'u.id', 'p.criado_por').leftJoin('matriculas as m', 'm.id', 'p.matricula_id').orderByRaw("case p.status when 'enviado' then 0 when 'aberto' then 1 else 2 end, coalesce(p.enviado_em, p.created_at) desc").limit(300)
    .select('p.id', 'p.ano', 'p.contato_nome', 'p.contato_email', 'p.status', 'p.expira_em', 'p.acesso_em', 'p.enviado_em', 'p.email_em', 'p.created_at', 'p.aluno_id', 'p.matricula_id', 'm.passo as mat_passo', 'm.status as mat_status', 'u.nome_completo as criado_por',
      db.raw("p.devolucao is not null as devolvido"), db.raw("p.dados->'aluno'->>'nome_completo' as aluno"), db.raw("coalesce(p.dados->>'serie', m.serie) as serie"));
  if (situacao === 'encerrados') q.where((w) => w.where('p.status', 'descartado').orWhere((x) => x.where('p.status', 'validado').where((y) => y.whereNull('m.id').orWhereNotIn('m.status', ANDAMENTO))));
  else q.where((w) => w.whereIn('p.status', ['aberto', 'enviado']).orWhereIn('m.status', ANDAMENTO));
  const itens = await q;
  const nomes = new Map((await db('alunos').whereIn('id', itens.map((i) => i.aluno_id).filter(Boolean)).select('id', 'nome_completo')).map((a) => [a.id, a.nome_completo]));
  return itens.map((i) => ({ ...i, aluno: i.aluno || nomes.get(i.aluno_id) || null, vencido: i.status === 'aberto' && new Date(i.expira_em) < agora() }));
}
export const aguardando = async () => Number((await db('pre_cadastros').where({ status: 'enviado' }).count('* as n').first()).n);

const CAMPOS_PESSOA = [['nome', 'Nome'], ['rg', 'RG'], ['data_nascimento', 'Nascimento'], ['estado_civil', 'Estado civil'], ['profissao', 'Profissão'], ['email', 'E-mail'], ['ddd', 'DDD'], ['celular', 'Celular'], ['cep', 'CEP'], ['rua', 'Rua'], ['numero', 'Número'], ['bairro', 'Bairro'], ['cidade', 'Cidade'], ['uf', 'UF']];
const igual = (a, b) => semAcento(a).replace(/[^a-z0-9@.]/g, '') === semAcento(b).replace(/[^a-z0-9@.]/g, '');
const cpfDe = (tabela, cpf) => db(tabela).whereRaw("regexp_replace(coalesce(cpf,''), '\\D', '', 'g') = ?", [soDigitos(cpf)]);

/** O que já existe no sistema: aluno repetido e responsáveis já cadastrados, com o que ficou diferente. */
async function encontrados(d) {
  const alunos = [];
  if (soDigitos(d.aluno.cpf).length === 11) alunos.push(...await cpfDe('alunos', d.aluno.cpf).whereNull('excluido_em').select('id', 'nome_completo', 'data_nascimento'));
  if (!alunos.length && d.aluno.nome_completo && /^\d{4}-\d{2}-\d{2}$/.test(d.aluno.data_nascimento)) {
    alunos.push(...(await db('alunos').whereNull('excluido_em').where({ data_nascimento: d.aluno.data_nascimento }).select('id', 'nome_completo', 'data_nascimento')).filter((a) => igual(a.nome_completo, d.aluno.nome_completo)));
  }
  const pessoas = [];
  for (const k of ['resp', 'outro']) {
    if (soDigitos(d[k].cpf).length !== 11) continue;
    const p = await cpfDe('pessoas', d[k].cpf).first();
    if (!p) continue;
    const novo = { ...d[k], ...d.endereco };
    pessoas.push({ quem: k, id: p.id, nome: p.nome, diferencas: CAMPOS_PESSOA.filter(([c]) => novo[c] && p[c] && !igual(p[c], novo[c])).map(([c, rotulo]) => ({ rotulo, atual: String(p[c]), novo: novo[c] })) });
  }
  return { alunos, pessoas };
}

export async function detalhe(id) {
  const p = await obter(id);
  const { token_hash: _h, token_enc: _e, dados, ficha_medica: fm, ...resto } = p;
  const aberto = ['aberto', 'enviado'].includes(p.status);
  const d = normalizar(dados);
  return {
    ...resto, cupom: cupons.publico(p.cupom_id && await db('cupons').where({ id: p.cupom_id }).first()), vencido: p.status === 'aberto' && new Date(p.expira_em) < agora(), dados: aberto ? d : null, turmas: await precosDoAno(p.ano),
    opcoes: { ...OPCOES, papel: PAPEIS }, docs: aberto ? listaDocs(await docsDe(id)) : [], email_pronto: await email.configurado(),
    ficha_medica: { ...ficha.definicao(), dados: fm || null, anterior: null, cadastro: { tipo_sanguineo: null } },
    encontrados: aberto && dados ? await encontrados(d) : { alunos: [], pessoas: [] },
  };
}
export async function documento(id, docId) {
  const d = await db('pre_cadastro_documentos').where({ id: docId, pre_cadastro_id: id }).first();
  if (!d) throw new HttpError(404, 'Documento não encontrado.');
  return d;
}
/** Correção feita pela escola durante a conferência. */
export async function corrigir(id, dados) {
  const n = await db('pre_cadastros').where({ id, status: 'enviado' }).update({ dados: JSON.stringify(normalizar(dados)), updated_at: agora() });
  if (!n) throw new HttpError(409, 'Só dá para corrigir depois que a família enviar.');
}
export async function devolver(id, motivo, usuarioId) {
  const texto = String(motivo || '').trim().slice(0, 1000);
  if (texto.length < 10) throw new HttpError(400, 'Explique o que a família precisa corrigir (mínimo de 10 letras).');
  const n = await db('pre_cadastros').where({ id, status: 'enviado' }).update({ status: 'aberto', devolucao: texto, analisado_por: usuarioId, analisado_em: agora(), expira_em: new Date(Date.now() + DIAS_VALIDADE * 86_400_000), updated_at: agora() });
  if (!n) throw new HttpError(409, 'Este pré-cadastro não está aguardando conferência.');
}
/** Descarta e apaga o que a família enviou. */
export async function descartar(id, usuarioId) {
  await db.transaction(async (trx) => {
    const n = await trx('pre_cadastros').where({ id }).whereIn('status', ['aberto', 'enviado']).update({ status: 'descartado', dados: null, ficha_medica: null, devolucao: null, token_hash: null, token_enc: null, analisado_por: usuarioId, analisado_em: agora(), updated_at: agora() });
    if (!n) throw new HttpError(409, 'Este pré-cadastro já foi encerrado.');
    await trx('pre_cadastro_documentos').where({ pre_cadastro_id: id }).del();
  });
}

/** Responsável: usa o cadastro que já existe pelo CPF ou cria. modo: 'completar' (só o que está vazio), 'atualizar', 'contato' (o que a família já pode mudar pelo link da matrícula) ou 'manter'. */
const DE_CONTATO = ['ddd', 'celular', ...ENDERECO];
async function gravarPessoa(trx, dados, modo, usuarioId) {
  const ja = dados.cpf && await trx('pessoas').whereRaw("regexp_replace(coalesce(cpf,''), '\\D', '', 'g') = ?", [soDigitos(dados.cpf)]).forUpdate().first();
  if (!ja) return (await trx('pessoas').insert({ ...dados, created_by: usuarioId, updated_by: usuarioId }).returning('id'))[0].id;
  if (modo === 'manter') return ja.id;
  const up = Object.fromEntries(Object.entries(dados).filter(([k, v]) => v && k !== 'cpf' && (modo === 'atualizar' || (modo === 'contato' && DE_CONTATO.includes(k)) || ja[k] == null || ja[k] === '')));
  if (Object.keys(up).length) await trx('pessoas').where({ id: ja.id }).update({ ...up, updated_by: usuarioId, updated_at: agora() });
  return ja.id;
}

/** A escola aprovou: cria responsáveis, aluno e matrícula nova já com documentos e ficha, e devolve o link de assinatura. */
export async function validar(id, { dados, atualizar, repetido }, usuario) {
  const p = await obter(id);
  if (p.status !== 'enviado') throw new HttpError(409, 'Este pré-cadastro não está aguardando conferência.');
  const v = await validarDados(dados || p.dados, p.ano);
  await prepararAluno(v.aluno); // CPF repetido aparece antes do aviso de nome repetido
  const iguais = (await encontrados(v.d)).alunos;
  if (iguais.length && !repetido) throw new HttpError(409, `Já existe ${iguais[0].nome_completo} com a mesma data de nascimento (código ${iguais[0].id}).`, { confirmar: true });
  const { matriculaId, alunoId, resp } = await criarMatricula(p, v, { atualizar: atualizar === true }, usuario);
  // a matrícula já existe: se o e-mail falhar, a secretaria envia de novo pela própria matrícula
  let aviso = null;
  try { await avisarValidado(matriculaId, resp, usuario.id); } catch (e) { aviso = e instanceof HttpError ? e.message : 'Não foi possível enviar o e-mail.'; if (!(e instanceof HttpError)) console.error('pré-cadastro: e-mail', matriculaId, e.message); }
  return { matricula_id: matriculaId, aluno_id: alunoId, email: aviso ? null : resp.email, aviso };
}

/** Cria responsáveis, aluno e matrícula com documentos e ficha. `usuario` nulo = a família seguiu direto pelo link. */
async function criarMatricula(p, v, { atualizar }, usuario) {
  const { id } = p;
  const uid = usuario?.id || null;
  const letivo = await anoAberto(p.ano);
  const alunoPronto = await prepararAluno({ ...v.aluno, tipo_resp_financ: v.d.resp.papel, tipo_resp_pedag: v.d.resp.papel });
  const valor = await precoDe(p.ano, v.d.serie, v.d.turno);
  const chaveDe = { 'Mãe': 'mae', Pai: 'pai', Outros: 'resp_pedagogico' };
  const chave = chaveDe[v.d.resp.papel];
  const matriculaId = await db.transaction(async (trx) => {
    const trava = await trx('pre_cadastros').where({ id }).forUpdate().first('status', 'ficha_medica', 'cupom_id');
    if (trava.status !== 'enviado') throw new HttpError(409, 'Outra pessoa já concluiu este pré-cadastro. Atualize a página.');
    const cupom = trava.cupom_id ? await cupons.exigir({ id: trava.cupom_id }, p.ano, trx) : null;
    const respId = await gravarPessoa(trx, v.resp, !usuario ? 'contato' : atualizar ? 'atualizar' : 'completar', uid);
    const outroId = v.outro ? await gravarPessoa(trx, v.outro, !usuario ? 'manter' : atualizar ? 'atualizar' : 'completar', uid) : null;
    const [aluno] = await trx('alunos').insert({ ...alunoPronto, [`${chave}_id`]: respId, ...(outroId ? { [`${chaveDe[v.d.outro.papel]}_id`]: outroId } : {}), created_by: uid, updated_by: uid }).returning('id');
    const docs = await trx('pre_cadastro_documentos').where({ pre_cadastro_id: id }).select('id', 'chave');
    const [m] = await trx('matriculas').insert({
      aluno_id: aluno.id, ano: p.ano, tipo: 'nova', status: 'aguardando_documentos', passo: 3, passo_max: 3, serie: v.d.serie, turno: v.d.turno, origem: 'Link da rematrícula',
      responsavel_chave: chave, responsavel_id: respId, parcelas: letivo.parcelas, dia_vencimento: letivo.dia_vencimento, valor_parcela: valor, desconto_percentual: cupom ? cupom.percentual : 0, desconto_motivo: cupom ? `Cupom ${cupom.codigo}: ${cupom.motivo}` : null, cupom_id: cupom?.id || null,
      docs_entregues: JSON.stringify(Object.fromEntries(docs.map((d) => [d.chave, true]))), ficha_medica: trava.ficha_medica ? JSON.stringify(trava.ficha_medica) : null, dados_confirmados_em: p.enviado_em || agora(), created_by: uid,
    }).returning('id');
    for (const [k, rotulo] of mat.DOCS_ALUNO) {
      const d = docs.find((x) => x.chave === k);
      if (d) await trx.raw(`insert into matricula_documentos (matricula_id, chave, versao, nome, arquivo, mime, conteudo, sha256, created_at) select ?, chave, 'anexo', ?, arquivo, mime, conteudo, sha256, created_at from pre_cadastro_documentos where id = ?`, [m.id, rotulo, d.id]);
    }
    await mat.evento(trx, m.id, 'pre_cadastro', 'Família preencheu o cadastro pelo link', `${docs.length} de ${mat.DOCS_ALUNO.length} documentos enviados.`, null);
    await mat.evento(trx, m.id, 'iniciada', usuario ? `Cadastro validado e matrícula ${p.ano} iniciada` : `Matrícula ${p.ano} iniciada pela família`, `${v.d.serie} · ${v.d.turno}.${usuario ? '' : ' O cadastro é verificado na conferência final.'}`, uid);
    await trx('pre_cadastros').where({ id }).update({ status: 'validado', aluno_id: aluno.id, matricula_id: m.id, dados: null, ficha_medica: null, analisado_por: uid, analisado_em: usuario ? agora() : null, updated_at: agora() });
    await trx('pre_cadastro_documentos').where({ pre_cadastro_id: id }).del(); // agora vivem na matrícula
    return m.id;
  });
  await mat.acompanharFamilia(matriculaId);
  const m = await db('matriculas').where({ id: matriculaId }).first('aluno_id', 'responsavel_id');
  const resp = await db('pessoas').where({ id: m.responsavel_id }).first('nome', 'email'); // o e-mail que ficou no cadastro: é para ele que vai também a assinatura
  await historico.lerDoLink(m.aluno_id, matriculaId).catch((e) => console.error('pré-cadastro: leitura do histórico', matriculaId, e.message));
  if (!usuario) await portal.garantirLink(matriculaId);
  return { matriculaId, alunoId: m.aluno_id, resp };
}
async function avisarValidado(matriculaId, resp, usuarioId) {
  const { url } = await portal.garantirLink(matriculaId);
  if (!(await email.configurado())) throw new HttpError(409, 'O envio de e-mail não está configurado.');
  const e = await mat.estado(matriculaId);
  const faltam = e.docs_aluno.filter((d) => !d.ok).map((d) => d.rotulo);
  const x = modelo({ titulo: `Cadastro conferido: matrícula ${e.matricula.ano}`, nome: resp.nome, url, botao: 'Continuar a matrícula',
    paragrafos: [`O ${colegio()} conferiu o cadastro de ${e.aluno.nome}. ${faltam.length ? `Ainda falta enviar: ${faltam.join(', ')}. Depois é só assinar o contrato e pagar a 1ª parcela.` : 'Agora falta só assinar o contrato e pagar a 1ª parcela.'}`] });
  await email.enviar({ para: resp.email, assunto: `Matrícula ${e.matricula.ano} — ${e.aluno.nome}: falta assinar`, ...x });
  await db.transaction(async (trx) => {
    await trx('matriculas').where({ id: matriculaId }).update({ portal_enviado_em: agora(), portal_enviado_para: resp.email });
    await mat.evento(trx, matriculaId, 'portal_enviado', 'Link da matrícula enviado à família', `Enviado por e-mail para ${resp.nome} (${resp.email}).`, usuarioId);
  });
}
