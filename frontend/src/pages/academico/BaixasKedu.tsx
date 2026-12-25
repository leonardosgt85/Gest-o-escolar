import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AvisosKedu from './AvisosKedu';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { VerComprovante, type Comprovante } from '../../components/ComprovanteBoleto';
import SeloBaixa, { horario, type Validacao } from '../../components/SeloBaixa';
import { Alert, Crumbs, DataTable, useFlash, type Col } from '../../components/ui';
import { brl } from '../../lib/matriculas';
import { fmtData } from '../../lib/utils';
import '../../components/cobrancas.css';
import './baixas.css';
import './matriculas.css';

interface Item extends Validacao { tipo: 'escola' | 'comprovante'; origem?: string; id: number; matricula_id: number; aluno: string; ano: number; numero: number; em: string; valor?: number; data?: string; forma?: string; comprovante?: string | null; por?: string | null }
interface Numero { qtd: number; valor?: number }
interface Dados { completo: boolean; resumo: { horas: number; alerta: Numero; no_prazo: Numero; validadas?: Numero }; itens: Item[] }
const chave = (i: Item) => `${i.tipo}-${i.id}`;
const FORMA: Record<string, string> = { dinheiro: 'Dinheiro', maquineta_escola: 'Maquininha da escola', pix_escola: 'Pix da escola' };

/** Controle das baixas: o que foi recebido na escola ou por comprovante e se a Kedu já validou. Aberto a todos os usuários. */
export default function BaixasKedu() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const completo = can('academico.alunos', 1) || can('academico.recebimentos', 1);
  const avisos = completo && sp.get('aba') === 'avisos';
  return (
    <>
      <div className="page-title"><div><Crumbs items={[{ label: 'Secretaria', to: can('academico.alunos', 1) ? '/secretaria' : undefined }, { label: 'Baixas na Kedu' }]} /><h1>Baixas na Kedu</h1></div></div>
      {completo && <div className="seg-group" role="group" aria-label="Lista" style={{ marginBottom: 12 }}>
        <button className={`seg${avisos ? '' : ' on'}`} aria-pressed={!avisos} onClick={() => setSp({}, { replace: true })}>Baixas</button>
        <button className={`seg${avisos ? ' on' : ''}`} aria-pressed={avisos} onClick={() => setSp({ aba: 'avisos' }, { replace: true })}>Avisos e conferência</button>
      </div>}
      {avisos ? <AvisosKedu /> : <Baixas />}
    </>
  );
}
function Baixas() {
  const { can } = useAuth();
  const flash = useFlash();
  const [d, setD] = useState<Dados | null>(null);
  const [filtro, setFiltro] = useState<'pendentes' | 'validadas'>('pendentes');
  const [busca, setBusca] = useState('');
  const [tentando, setTentando] = useState<string | null>(null);
  const [aberto, setAberto] = useState<{ i: Item; c: Comprovante } | null>(null);
  const consulta = qs({ filtro, busca });
  const vez = useRef(0);
  const carregar = useCallback(async () => {
    const n = ++vez.current;
    const r = await api.get<Dados>(`/recebimentos${consulta}`);
    if (n === vez.current) setD(r); // resposta antiga não cobre a nova
  }, [consulta]);
  useEffect(() => {
    const t = window.setTimeout(() => { carregar().catch(flash.erro); }, busca ? 300 : 0);
    const r = window.setInterval(() => { if (!document.hidden) carregar().catch(() => undefined); }, 60000);
    return () => { window.clearTimeout(t); window.clearInterval(r); };
  }, [carregar]); // eslint-disable-line react-hooks/exhaustive-deps

  async function tentar(i: Item) {
    if (tentando) return;
    flash.clear(); setTentando(chave(i));
    try {
      const r = await api.post<Dados>(`/recebimentos/${i.tipo === 'escola' ? `${i.id}/reenviar` : `comprovantes/${i.id}/consultar`}${consulta}`);
      vez.current += 1; setD(r);
      const novo = r.itens.find((x) => chave(x) === chave(i));
      if (!novo) flash.ok(`${i.aluno}, parcela ${i.numero}: pagamento validado na Kedu.`);
      else flash.info(`${i.aluno}, parcela ${i.numero}: a Kedu ainda não validou. ${novo.motivo}`);
    } catch (e) { flash.erro(e); void carregar().catch(() => undefined); } finally { setTentando(null); }
  }

  async function abrir(i: Item) {
    flash.clear();
    try {
      const m = await api.get<{ parcelas: { comprovante: Comprovante | null }[] }>(`/matriculas/${i.matricula_id}/cobrancas`);
      const c = m.parcelas.map((p) => p.comprovante).find((x) => x?.id === i.id);
      if (c) setAberto({ i, c }); else void carregar();
    } catch (e) { flash.erro(e); }
  }

  const r = d?.resumo;
  const cartao = (classe: string, n: Numero | undefined, titulo: string) => n && <div className={`bx-num ${classe}${n.qtd ? '' : ' zero'}`}><b>{n.qtd}</b><span>{titulo}</span>{n.valor !== undefined && <small>{brl(n.valor)}</small>}</div>;
  const pendentes = filtro === 'pendentes';
  const cols: Col<Item>[] = [
    { header: 'Aluno', render: (i) => <span className="bx-aluno"><b>{i.aluno}</b><small>{i.ano} · parcela {i.numero}</small></span> },
    ...(d?.completo ? [{ header: 'Pagamento', render: (i: Item) => <span className="bx-aluno">{brl(i.valor)} em {fmtData(i.data)}<small>{(i.tipo === 'comprovante' ? ['Comprovante do boleto', i.origem === 'familia' ? 'enviado pela família' : i.por && `por ${i.por}`] : ['Recebido na escola', FORMA[i.forma || ''], i.comprovante, i.por && `por ${i.por}`]).filter(Boolean).join(' · ')}</small></span> }] : []),
    { header: 'Kedu', render: (i) => <SeloBaixa v={i} desde={i.em} /> },
    ...(pendentes ? [{ header: 'Motivo', render: (i: Item) => <div className="bx-motivo">{i.motivo}<small>{[i.ultima_em && `Última ${i.tipo === 'escola' ? 'tentativa' : 'consulta'} em ${horario(i.ultima_em)}.`, i.tipo === 'comprovante' ? (i.proxima_em ? 'O sistema consulta de novo sozinho.' : '') : i.proxima_em ? 'O sistema tenta de novo sozinho.' : 'O sistema parou de tentar.'].filter(Boolean).join(' ')}</small></div> }] : []),
    { header: 'Ações', render: (i) => <span className="bx-acoes">{pendentes && <button className={`btn btn-sm${i.tipo === 'escola' ? ' btn-primary' : ''}`} disabled={!!tentando} aria-label={`${i.tipo === 'escola' ? 'Tentar a baixa' : 'Consultar a Kedu'} de ${i.aluno}, parcela ${i.numero}`} onClick={() => void tentar(i)}>{tentando === chave(i) ? 'Aguarde…' : i.tipo === 'escola' ? 'Tentar de novo' : 'Consultar a Kedu'}</button>}{i.tipo === 'comprovante' && can('academico.alunos', 1) && <button className={`btn btn-sm${pendentes ? ' btn-primary' : ''}`} onClick={() => void abrir(i)}>{pendentes ? 'Verificar' : 'Comprovante'}</button>}{can('academico.alunos', 1) && <Link className="btn btn-sm" to={`/academico/matriculas/${i.matricula_id}`}>Matrícula</Link>}</span> },
  ];
  return (
    <>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <p className="muted" style={{ marginTop: 0 }}>Pagamentos recebidos na escola e boletos com comprovante. Cada um só está completo quando a Kedu valida.</p>
      {r && <div className="bx-resumo">{cartao('alerta', r.alerta, 'Verificar: com problema ou fora do prazo')}{cartao('prazo', r.no_prazo, 'Aguardando a Kedu, dentro do prazo')}{cartao('ok', r.validadas, 'Validadas na Kedu')}</div>}
      <div className="toolbar">
        {d?.completo && <select className="input" style={{ width: 'auto' }} aria-label="Mostrar" value={filtro} onChange={(e) => { flash.clear(); setD({ ...d, itens: [] }); setFiltro(e.target.value as typeof filtro); }}><option value="pendentes">Sem validação</option><option value="validadas">Validadas</option></select>}
        <input className="input" style={{ maxWidth: 320 }} type="search" aria-label="Buscar aluno" placeholder="Buscar aluno" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>
      <DataTable loading={!d} cartoes rows={d?.itens || []} rowKey={chave} empty={busca ? 'Nenhum resultado para esta busca.' : pendentes ? 'Tudo certo: nenhum pagamento esperando a Kedu.' : 'Nenhum pagamento validado ainda.'} cols={cols} />
      {r && pendentes && <p className="muted">Prazos: recebido na escola, {r.horas} horas; comprovante de boleto, 2 dias úteis depois do pagamento.</p>}
      {aberto && <VerComprovante matriculaId={aberto.i.matricula_id} numero={aberto.i.numero} c={aberto.c} podeConferir={can('academico.recebimentos', 1)} onFechar={() => setAberto(null)} onFeito={(_, confere) => { setAberto(null); flash.ok(confere ? 'Verificação registrada. A Kedu ganhou mais 2 dias úteis.' : 'Comprovante recusado. A parcela voltou a ficar em aberto.'); void carregar().catch(() => undefined); }} />}
      {d?.itens.length === 200 && <p className="muted">Mostrando as 200 primeiras. Use a busca para encontrar as demais.</p>}
    </>
  );
}
