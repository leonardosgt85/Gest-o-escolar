// Situação da entrega de cada link de assinatura, a partir do que o provedor informa (email_events do Autentique).
export const ESPERA_REENVIO_MS = 2 * 60 * 1000; // intervalo mínimo entre reenvios do mesmo documento

/** falhou | visualizado | aberto | reenviado | entregue | enviado | sem_confirmacao; null quando não há link pendente. */
export function situacaoEntrega(a) {
  if (!a || !['enviado', 'visualizado'].includes(a.status)) return null;
  const r = a.retorno || {};
  const e = r.entrega || {};
  if (a.status === 'visualizado') return 'visualizado';
  if (e.recusado && e.recusado !== r.recusa_anterior) return 'falhou'; // falha de antes do reenvio não conta
  if (r.reenviado_em) return 'reenviado';
  if (e.aberto) return 'aberto';
  if (e.entregue) return 'entregue';
  if (e.enviado || a.provedor === 'simulado') return 'enviado';
  return 'sem_confirmacao';
}

/** Segundos que faltam para poder reenviar de novo (0 = liberado). */
export function esperaReenvio(a, agora = Date.now()) {
  const ultimo = Date.parse(a?.retorno?.reenviado_em || '');
  return Number.isNaN(ultimo) ? 0 : Math.max(0, Math.ceil((ultimo + ESPERA_REENVIO_MS - agora) / 1000));
}
