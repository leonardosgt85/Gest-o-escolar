import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../../api';
import { horario } from '../../components/SeloBaixa';
import { Alert, DataTable, useFlash } from '../../components/ui';
import './baixas.css';
import './dashboard.css';

interface Aviso { id: number; origem: 'aviso' | 'recuperado' | 'conferencia'; tipo: string | null; resultado: 'pendente' | 'processado' | 'ignorado' | 'falhou'; detalhe: string | null; em: string; proxima_em: string | null; matricula_id: number | null; ano: number | null; aluno: string | null }
interface Dados { ligada: boolean; ultimo_aviso: string | null; itens: Aviso[]; conferencia: { iniciada_em: string; terminada_em: string | null; conferidas: number; corrigidas: number; falhas: number; por: string | null } | null }
const ORIGEM: Record<Aviso['origem'], string> = { aviso: 'Aviso da Kedu', recuperado: 'Aviso recuperado', conferencia: 'Conferência' };
const RESULTADO: Record<Aviso['resultado'], [string, string]> = { processado: ['Tratado', 'ok'], pendente: ['Tentando de novo', 'warn'], ignorado: ['Sem efeito', 'mute'], falhou: ['Falhou', 'danger'] };
const TIPO: Record<string, string> = {
  BILLING_PAYMENT: 'Pagamento', BILLING_MANUAL_PAYMENT: 'Baixa manual', BILLING_UNDO_MANUAL_PAYMENT: 'Baixa desfeita', BILLING_REFUND: 'Estorno', BILLING_CANCEL: 'Cancelamento', BILLING_REISSUE: '2ª via',
  BILLING_STATUS_CHANGED: 'Mudança de situação', BILLING_UPDATE: 'Alteração', BILLING_UNDER_NEGOTIATION: 'Acordo iniciado', BILLING_NEGOTIATION_COMPLETED: 'Acordo concluído', BILLING_UNDO_AGREEMENT: 'Acordo desfeito', PAYMENT_LINK_PAID: 'Cartão pago',
};
const pl = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Avisos recebidos da Kedu, os recuperados e o que a conferência da madrugada corrigiu. */
export default function AvisosKedu() {
  const flash = useFlash();
  const [d, setD] = useState<Dados | null>(null);
  const [busca, setBusca] = useState('');
  const [origem, setOrigem] = useState('');
  const [pedindo, setPedindo] = useState(false);
  const url = `/recebimentos/avisos${qs({ busca, origem })}`;
  const vez = useRef(0);
  const carregar = useCallback(async () => { const n = ++vez.current; const r = await api.get<Dados>(url); if (n === vez.current) setD(r); }, [url]);
  const c = d?.conferencia;
  const andando = !!c && !c.terminada_em;
  useEffect(() => {
    const t = window.setTimeout(() => { carregar().catch(flash.erro); }, busca ? 300 : 0);
    const r = window.setInterval(() => { if (!document.hidden) carregar().catch(() => undefined); }, andando ? 3000 : 60000);
    return () => { window.clearTimeout(t); window.clearInterval(r); };
  }, [carregar, andando]); // eslint-disable-line react-hooks/exhaustive-deps
  async function conferir() {
    flash.clear(); setPedindo(true);
    try { await api.post('/recebimentos/conferir'); await carregar(); } catch (e) { flash.erro(e); } finally { setPedindo(false); }
  }
  return (
    <>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <div className="bx-conf">
        <div>
          <b>{!c ? 'Nenhuma conferência ainda' : andando ? 'Conferindo agora…' : `Última conferência: ${horario(c.terminada_em!)}`}</b>
          <p>{c ? `${pl(c.conferidas, 'matrícula conferida', 'matrículas conferidas')}, ${pl(c.corrigidas, 'parcela corrigida', 'parcelas corrigidas')}${c.falhas ? `, ${pl(c.falhas, 'não consultada', 'não consultadas')}` : ''}${c.por ? `. Pedida por ${c.por}` : ''}. ` : ''}Toda madrugada o sistema compara com a Kedu as parcelas em aberto e as pagas nos últimos 30 dias.</p>
          <p>{d && (d.ultimo_aviso ? `Último aviso recebido: ${horario(d.ultimo_aviso)}.` : 'Nenhum aviso recebido ainda. Ele só chega com o sistema publicado e o endereço cadastrado na Kedu; até lá, o sistema consulta sozinho.')}</p>
        </div>
        {d?.ligada && <button className="btn btn-primary" disabled={pedindo || andando} onClick={() => void conferir()}>{andando ? 'Conferindo…' : 'Conferir agora'}</button>}
      </div>
      <div className="toolbar">
        <select className="input" style={{ width: 'auto' }} aria-label="Origem" value={origem} onChange={(e) => setOrigem(e.target.value)}><option value="">Todas as origens</option>{Object.entries(ORIGEM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input className="input" style={{ maxWidth: 320 }} type="search" aria-label="Buscar aluno" placeholder="Buscar aluno" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>
      <DataTable loading={!d} cartoes rows={d?.itens || []} rowKey={(x) => x.id} empty={busca || origem ? 'Nenhum resultado para este filtro.' : 'Nada por aqui ainda.'} cols={[
        { header: 'Quando', render: (x) => horario(x.em) },
        { header: 'Origem', render: (x) => <span className="db-dois">{ORIGEM[x.origem]}{x.tipo && <small>{TIPO[x.tipo] || 'Outro evento'}</small>}</span> },
        { header: 'Aluno', render: (x) => (x.aluno ? <span className="db-dois"><b>{x.aluno}</b><small>{x.ano}</small></span> : '—') },
        { header: 'O que mudou', render: (x) => <div className="bx-motivo">{x.detalhe}</div> },
        { header: 'Situação', render: (x) => <span className={`chip ${RESULTADO[x.resultado][1]}`}>{RESULTADO[x.resultado][0]}</span> },
        { header: 'Ações', render: (x) => (x.matricula_id ? <Link className="btn btn-sm" to={`/academico/matriculas/${x.matricula_id}`} aria-label={`Abrir a matrícula de ${x.aluno}`}>Matrícula</Link> : '—') },
      ]} />
      {d?.itens.length === 200 && <p className="muted">Mostrando os 200 mais recentes.</p>}
    </>
  );
}
