// Comprovante do boleto: baixa provisória. Libera a parcela por 2 dias úteis; quem confirma de verdade é a Kedu.
import crypto from 'node:crypto';
import { db } from '../db.js';
import { HttpError, ehData } from '../util.js';
import * as cob from './cobrancasService.js';
import { somaDias, somaDiasUteis } from './diasUteis.js';
import { evento, tipoPorConteudo } from './matriculasService.js';

const PRAZO_DIAS_UTEIS = 2;
const CONSULTA_MIN = 30;
const LIMITE = 10 * 1024 * 1024;
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const br = (iso) => iso.slice(0, 10).split('-').reverse().join('/');
const proxima = () => new Date(Date.now() + CONSULTA_MIN * 60_000);
const SEM_ARQUIVO = ['id', 'cobranca_id', 'data', 'prazo', 'origem', 'situacao', 'motivo', 'arquivo', 'mime', 'validado_em', 'ultima_em', 'proxima_em', 'conferido_em', 'observacao', 'criado_por', 'created_at'];

export const comprovanteVivo = (cobrancaId, trx = db) => trx('comprovantes_pagamento').where({ cobranca_id: cobrancaId }).whereNot({ situacao: 'recusado' }).first(SEM_ARQUIVO);
export const venceu = (c) => c.situacao === 'aguardando' && c.prazo < hoje();
/** Vale como pagamento provisório: esperando a Kedu e ainda no prazo. */
export const valeProvisorio = (c) => c?.situacao === 'aguardando' && !venceu(c);

/** Mesmo formato do controle de baixas, para a tela tratar os dois do mesmo jeito. */
export function situacaoComprovante(c) {
  const validacao = c.situacao === 'validado' ? 'validada' : c.situacao === 'verificar' ? 'problema' : venceu(c) ? 'atrasada' : 'aguardando';
  return {
    validacao, validada_em: c.validado_em, ultima_em: c.ultima_em, proxima_em: validacao === 'aguardando' || validacao === 'atrasada' ? c.proxima_em : null,
    rotulo: { validada: 'Validada na Kedu', aguardando: 'Provisória: aguardando a Kedu', atrasada: 'Verificar presencialmente', problema: 'Comprovante com problema' }[validacao],
    detalhe: validacao === 'aguardando' ? `prazo até ${br(c.prazo)}` : validacao === 'atrasada' ? `prazo venceu em ${br(c.prazo)}` : null,
    motivo: validacao === 'validada' ? null : validacao === 'problema' ? c.motivo : validacao === 'atrasada'
      ? 'O prazo do banco passou e a Kedu não confirmou o pagamento. Chame a família e confira o comprovante presencialmente.'
      : 'O banco pode levar até 2 dias úteis para confirmar o boleto.',
  };
}
export const publico = (c) => (c ? { id: c.id, data: c.data, prazo: c.prazo, origem: c.origem, arquivo: c.arquivo, conferido_em: c.conferido_em, observacao: c.observacao, em: c.created_at, por: c.por ?? null, ...situacaoComprovante(c) } : null);

/** Recebe o comprovante. Família (link) e secretaria passam por aqui. */
export async function enviar(id, cobrancaId, { buffer, nome, data, origem }, usuarioId) {
  if (!ehData(data) || data > hoje() || data < somaDias(hoje(), -366)) throw new HttpError(400, 'Informe a data em que o boleto foi pago.');
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new HttpError(400, 'Escolha o arquivo do comprovante.');
  if (buffer.length > LIMITE) throw new HttpError(413, 'Arquivo muito grande (máximo 10 MB).');
  const tipo = tipoPorConteudo(buffer);
  if (!tipo) throw new HttpError(400, 'Envie um arquivo PDF, JPG, PNG ou WEBP.');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const base = String(nome || '').replace(/\.[^.]*$/, '').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'boleto';
  await cob.sincronizar(id, usuarioId).catch((e) => { if (!e.temporario) throw e; }); // Kedu fora do ar não impede receber o comprovante
  const { plano, c } = await cob.exigeCobranca(id, cobrancaId);
  await cob.comTrava(id, async () => {
    const atual = await db('cobrancas').where({ id: c.id }).first();
    if (atual.status === 'PAID') throw new HttpError(409, 'O pagamento desta parcela já foi confirmado.');
    if (!cob.ABERTAS.includes(atual.status)) throw new HttpError(409, 'Esta parcela não está em aberto.');
    await cob.exigeSemRecebimento(atual);
    const repetido = await db('comprovantes_pagamento').where({ sha256 }).whereNot({ situacao: 'recusado' }).first('id');
    if (repetido) throw new HttpError(409, 'Este mesmo arquivo já foi usado em outra parcela. Confira se é o comprovante certo.');
    const prazo = somaDiasUteis(data, PRAZO_DIAS_UTEIS);
    await db.transaction(async (trx) => {
      try {
        await trx('comprovantes_pagamento').insert({ cobranca_id: c.id, data, prazo, origem, arquivo: `comprovante-${base}.${tipo.ext}`, mime: tipo.mime, conteudo: buffer, sha256, criado_por: usuarioId, proxima_em: proxima(), ultima_em: new Date() });
      } catch (e) { if (e.code === '23505') throw new HttpError(409, 'Esta parcela já tem um comprovante em análise.'); throw e; }
      await evento(trx, id, 'comprovante_enviado', `Comprovante da parcela ${c.numero} recebido`, `${origem === 'familia' ? 'Enviado pela família pelo link' : 'Enviado pela secretaria'}. Pago em ${br(data)}. Baixa provisória até ${br(prazo)}.`, usuarioId);
      if (c.numero === 1) await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: new Date(), parcela1_confirmada_por: usuarioId, updated_at: new Date() });
    });
    await cob.encerrarCartoes(plano.id, (q) => q.where({ id: c.id }));
  });
}

/** Chamada a cada consulta à Kedu, dentro da transação que atualiza as parcelas. */
export async function acertarComprovante(trx, matriculaId, c, status) {
  const x = await comprovanteVivo(c.id, trx);
  if (!x) return;
  const muda = (d) => trx('comprovantes_pagamento').where({ id: x.id }).update({ ultima_em: new Date(), proxima_em: proxima(), updated_at: new Date(), ...d });
  if (status === 'PAID') {
    if (x.situacao === 'validado') return;
    await muda({ situacao: 'validado', validado_em: new Date(), motivo: null });
    await evento(trx, matriculaId, 'comprovante_validado', `Pagamento da parcela ${c.numero} validado na Kedu`, 'A baixa provisória virou definitiva.', null);
    return;
  }
  const problema = x.situacao === 'validado' ? 'A Kedu informou que este pagamento foi desfeito.' : !cob.ABERTAS.includes(status) ? 'A cobrança não está mais em aberto na Kedu e não consta como paga.' : null;
  if (problema && (x.situacao !== 'verificar' || x.motivo !== problema)) {
    await muda({ situacao: 'verificar', validado_em: null, motivo: x.situacao === 'verificar' ? x.motivo : problema });
    if (x.situacao !== 'verificar') await evento(trx, matriculaId, 'comprovante_verificar', `Verificar o pagamento da parcela ${c.numero}`, problema, null);
  } else await muda({});
}

async function exige(id, comprovanteId) {
  const x = await db('comprovantes_pagamento as x').join('cobrancas as c', 'c.id', 'x.cobranca_id').join('cobranca_planos as p', 'p.id', 'c.plano_id')
    .where({ 'x.id': comprovanteId, 'p.matricula_id': id }).whereNot({ 'x.situacao': 'recusado' }).first(...SEM_ARQUIVO.map((k) => `x.${k}`), 'c.numero');
  if (!x) throw new HttpError(404, 'Comprovante não encontrado.');
  return x;
}
export async function arquivo(id, comprovanteId) {
  await exige(id, comprovanteId);
  return db('comprovantes_pagamento').where({ id: comprovanteId }).first('arquivo', 'mime', 'conteudo');
}
/** Resultado da verificação feita pela escola. Confere: mais 2 dias úteis de prazo. Não confere: a parcela volta a ficar em aberto. */
export async function conferir(id, comprovanteId, { confere, observacao }, usuarioId) {
  const texto = String(observacao || '').trim().slice(0, 200);
  if (texto.length < 5) throw new HttpError(400, 'Escreva o que foi verificado.');
  await cob.sincronizar(id, usuarioId).catch((e) => { if (!e.temporario) throw e; });
  await cob.comTrava(id, () => db.transaction(async (trx) => {
    const m = await trx('matriculas').where({ id }).forUpdate().first();
    const x = await exige(id, comprovanteId);
    if (x.situacao === 'validado') throw new HttpError(409, 'A Kedu já confirmou este pagamento.');
    const feito = { conferido_em: new Date(), conferido_por: usuarioId, observacao: texto, updated_at: new Date() };
    if (confere === true) {
      if (x.situacao === 'verificar') throw new HttpError(409, 'A cobrança não está em aberto na Kedu. Resolva com a Kedu ou marque que não foi pago.');
      const prazo = somaDiasUteis(hoje(), PRAZO_DIAS_UTEIS);
      await trx('comprovantes_pagamento').where({ id: x.id }).update({ ...feito, prazo });
      await evento(trx, id, 'comprovante_conferido', `Comprovante da parcela ${x.numero} verificado na escola`, `${texto}${/[.!?]$/.test(texto) || !texto ? '' : '.'} Novo prazo para a Kedu: ${br(prazo)}.`.slice(0, 300), usuarioId);
      return;
    }
    await trx('comprovantes_pagamento').where({ id: x.id }).update({ ...feito, situacao: 'recusado' });
    await evento(trx, id, 'comprovante_recusado', `Pagamento da parcela ${x.numero} não confirmado`, texto, usuarioId);
    if (x.numero === 1) {
      if (m.status !== 'ativa') await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: null, parcela1_confirmada_por: null, updated_at: new Date() });
      await evento(trx, id, 'parcela_desfeita', '1ª parcela voltou a ficar em aberto', 'O comprovante não foi confirmado.', usuarioId);
    }
  }));
}
export async function consultar(comprovanteId, usuarioId) {
  const x = await controle().where({ 'x.id': comprovanteId }).first('m.id');
  if (!x) throw new HttpError(404, 'Comprovante não encontrado.');
  await cob.sincronizar(x.id, usuarioId);
}

/* ---------- controle e rotina ---------- */
export const controle = () => db('comprovantes_pagamento as x').join('cobrancas as c', 'c.id', 'x.cobranca_id').join('cobranca_planos as p', 'p.id', 'c.plano_id').join('matriculas as m', 'm.id', 'p.matricula_id').join('alunos as a', 'a.id', 'm.aluno_id').leftJoin('usuarios as u', 'u.id', 'x.criado_por').whereNot({ 'x.situacao': 'recusado' });
export const foraDoPrazo = (q) => q.whereNot({ 'x.situacao': 'validado' }).where((w) => w.where({ 'x.situacao': 'verificar' }).orWhere('x.prazo', '<', hoje()));
/** O que a Kedu recebeu; enquanto ela não confirma, o valor da parcela na data do pagamento. */
export const valorPago = (x) => (x.status_cobranca === 'PAID' && x.valor_pago != null ? Number(x.valor_pago) : cob.valorNoDia({ valor: x.integral, desconto: x.desconto, vencimento: x.vencimento }, x.data));
export const CAMPOS_VALOR = ['x.data', 'c.valor as integral', 'c.desconto', 'c.vencimento', 'c.valor_pago', 'c.status as status_cobranca'];
export const camposControle = () => [...SEM_ARQUIVO.map((k) => `x.${k}`), 'c.numero', ...CAMPOS_VALOR, 'm.id as matricula_id', 'm.ano', 'a.nome_completo as aluno', 'u.nome_completo as por'];

/** Sem o aviso da Kedu, a rotina consulta os boletos com comprovante a cada 30 minutos. */
export async function consultarPendentes(ambiente) {
  const l = await controle().where({ 'x.situacao': 'aguardando', 'p.status': 'ativo', 'p.ambiente': ambiente }).where('x.proxima_em', '<=', new Date()).orderBy('x.proxima_em').limit(50).select('x.id', 'm.id as matricula_id');
  for (const x of l) {
    try { await cob.sincronizar(x.matricula_id, null); } catch (e) {
      console.error('comprovante', x.id, e.message);
      await db('comprovantes_pagamento').where({ id: x.id }).update({ proxima_em: proxima() });
    }
  }
}
