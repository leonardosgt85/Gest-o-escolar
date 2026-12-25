import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { horario } from '../../components/SeloBaixa';
import { Alert, Crumbs, DataTable } from '../../components/ui';
import { TIPOS, brl } from '../../lib/matriculas';
import { fmtData } from '../../lib/utils';
import './matriculas.css';
import './dashboard.css';

const migalhas = [{ label: 'Secretaria', to: '/secretaria' }, { label: 'Dashboard', to: '/academico/dashboard' }];

/** Busca a lista, com espera curta na digitação e sem deixar resposta antiga cobrir a nova. */
function useLista<T>(url: string) {
  const [d, setD] = useState<T | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vale = true;
    const t = window.setTimeout(() => { api.get<T>(url).then((r) => { if (vale) { setD(r); setErro(''); } }).catch((e) => { if (vale) setErro((e as Error).message); }); }, 200);
    return () => { vale = false; window.clearTimeout(t); };
  }, [url]);
  return { d, erro };
}

type Grupo = 'link' | 'secretaria' | 'pagamento' | 'familia' | 'suspensas';
const GRUPOS: [Grupo, string, string][] = [
  ['link', 'Por link, a validar', 'A família terminou tudo pelo link. Abra, confira cada passo e efetive.'],
  ['secretaria', 'Da secretaria, a efetivar', 'Feitas na escola, com a 1ª parcela paga. Falta conferir e efetivar.'],
  ['pagamento', 'Aguardando a 1ª parcela', 'Contrato assinado. O pagamento libera a conferência final.'],
  ['familia', 'Com a família', 'A família ainda está preenchendo, enviando documentos ou assinando.'],
  ['suspensas', 'Suspensas', 'Suspensas na conferência, esperando a família resolver.'],
];
interface Mat { id: number; aluno: string; ano: number; tipo: string; serie: string | null; turno: string | null; desde: string | null; situacao: { texto: string; tipo: string }; historico_pendente: boolean }

export function MatriculasValidar() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const grupo = (GRUPOS.find(([k]) => k === sp.get('grupo')) || GRUPOS[0])[0];
  const [busca, setBusca] = useState('');
  const { d, erro } = useLista<{ grupo: Grupo; grupos: Record<Grupo, number>; itens: Mat[] }>(`/dashboard/matriculas${qs({ grupo, busca })}`);
  const pronta = d?.grupo === grupo;
  const conferir = grupo === 'link' || grupo === 'secretaria';
  return (
    <>
      <div className="page-title"><div><Crumbs items={[...migalhas, { label: 'Matrículas a validar' }]} /><h1>Matrículas a validar</h1></div></div>
      {erro && <Alert>{erro}</Alert>}
      <div className="seg-group" role="group" aria-label="Situação" style={{ marginBottom: 12 }}>
        {GRUPOS.map(([k, nome]) => <button key={k} className={`seg${grupo === k ? ' on' : ''}`} aria-pressed={grupo === k} onClick={() => setSp({ grupo: k }, { replace: true })}>{nome}{d && <small>{d.grupos[k]}</small>}</button>)}
      </div>
      <p className="muted" style={{ marginTop: 0 }}>{GRUPOS.find(([k]) => k === grupo)![2]}</p>
      <div className="toolbar"><input className="input" style={{ maxWidth: 320 }} type="search" aria-label="Buscar aluno" placeholder="Buscar aluno" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
      <DataTable loading={!pronta} cartoes clickable rows={pronta ? d.itens : []} rowKey={(m) => m.id} onSelect={(m) => nav(`/academico/matriculas/${m.id}`)} empty={busca ? 'Nenhum resultado para esta busca.' : 'Nenhuma matrícula nesta situação.'} cols={[
        { header: 'Aluno', render: (m) => <b>{m.aluno}</b> },
        { header: 'Matrícula', render: (m) => <span className="db-dois">{TIPOS[m.tipo] || m.tipo} {m.ano}<small>{[m.serie, m.turno].filter(Boolean).join(' · ') || 'Série não definida'}</small></span> },
        { header: 'Situação', render: (m) => <div className="db-sit"><span className={`chip ${m.situacao.tipo}`}>{m.situacao.texto}</span>{m.historico_pendente && <small>Histórico escolar pendente</small>}</div> },
        { header: 'Desde', render: (m) => (m.desde ? horario(m.desde) : '—') },
        { header: 'Ações', render: (m) => <Link className={`btn btn-sm${conferir ? ' btn-primary' : ''}`} to={`/academico/matriculas/${m.id}`} onClick={(e) => e.stopPropagation()} aria-label={`${conferir ? 'Conferir' : 'Abrir'} a matrícula de ${m.aluno}`}>{conferir ? 'Conferir' : 'Abrir'}</Link> },
      ]} />
      {pronta && d.itens.length === 300 && <p className="muted">Mostrando as 300 primeiras. Use a busca para encontrar as demais.</p>}
    </>
  );
}

interface Inad {
  matricula_id: number; aluno_id: number; aluno: string; ano: number; serie: string | null; turno: string | null; responsavel: string | null; fone: string | null;
  parcelas: { numero: number; vencimento: string; valor: number; garantida: boolean }[]; total: number; atualizado: number | null; desde: string; consultado_em: string | null;
  situacao: 'confirmada' | 'refazer' | 'validar'; validacao: { em: string; por: string | null } | null;
}
interface Diverg { id: number; matricula_id: number; aluno: string; ano: number; serie: string | null; turno: string | null; responsavel: string | null; fone: string | null; numero: number; vencimento: string; valor: number; motivo: string; baixa: boolean }
interface Lista { horas: number; itens: Inad[]; alunos: number; parcelas: number; total: number; divergencias: number }
type Resultado = 'confirmada' | 'paga' | 'divergente';
const VALIDADE: Record<Inad['situacao'], [string, string]> = { confirmada: ['Confirmado na Kedu', 'ok'], refazer: ['Validar de novo', 'warn'], validar: ['Falta validar', 'mute'] };
const conta = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function Inadimplentes() {
  const { can } = useAuth();
  const podeValidar = can('academico.alunos', 2);
  const [sp, setSp] = useSearchParams();
  const aba = sp.get('aba') === 'divergencias' ? 'divergencias' : 'lista';
  const [busca, setBusca] = useState('');
  const [versao, setVersao] = useState(0); // muda depois de validar, para buscar a lista de novo
  const { d, erro } = useLista<Lista>(`/dashboard/inadimplentes${qs({ busca, v: versao })}`);
  const dv = useLista<{ itens: Diverg[] }>(`/dashboard/inadimplentes/divergencias${qs({ busca, v: versao })}`);
  const [andamento, setAndamento] = useState<{ feitos: number; total: number; id: number | null } | null>(null);
  const [aviso, setAviso] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const parar = useRef(false);
  useEffect(() => () => { parar.current = true; }, []);

  /** Uma matrícula por vez: dá para acompanhar, e a Kedu não recebe tudo junto. */
  async function validar(ids: number[]) {
    parar.current = false; setAviso(null);
    const soma: Record<Resultado, number> = { confirmada: 0, paga: 0, divergente: 0 }; let falhas = 0; let ultimo = '';
    for (const [i, id] of ids.entries()) {
      if (parar.current) break;
      setAndamento({ feitos: i, total: ids.length, id });
      try {
        const r = await api.post<{ parcelas: { resultado: Resultado }[] }>(`/dashboard/inadimplentes/${id}/validar`);
        for (const p of r.parcelas) soma[p.resultado] += 1;
      } catch (e) { falhas += 1; ultimo = (e as Error).message; if (falhas >= 3 && falhas === i + 1) break; } // as 3 primeiras falharam: a Kedu deve estar fora do ar
    }
    setAndamento(null); setVersao((v) => v + 1);
    const partes = [soma.confirmada && conta(soma.confirmada, 'parcela confirmada', 'parcelas confirmadas'), soma.paga && conta(soma.paga, 'já estava paga e saiu da lista', 'já estavam pagas e saíram da lista'), soma.divergente && conta(soma.divergente, 'com divergência', 'com divergência')].filter(Boolean);
    const texto = partes.length ? `${partes.join(', ')}.` : '';
    setAviso(falhas ? { kind: 'error', text: `${texto} ${conta(falhas, 'aluno não foi validado', 'alunos não foram validados')}: ${ultimo}`.trim() } : { kind: soma.divergente ? 'info' : 'ok', text: texto || 'Validação interrompida.' });
  }
  const faltam = d?.itens.filter((x) => x.situacao !== 'confirmada').map((x) => x.matricula_id) || [];
  return (
    <>
      <div className="page-title"><div><Crumbs items={[...migalhas, { label: 'Inadimplentes' }]} /><h1>Alunos inadimplentes</h1></div></div>
      {(erro || dv.erro) && <Alert>{erro || dv.erro}</Alert>}
      <div className="seg-group" role="group" aria-label="Lista" style={{ marginBottom: 12 }}>
        <button className={`seg${aba === 'lista' ? ' on' : ''}`} aria-pressed={aba === 'lista'} onClick={() => setSp({}, { replace: true })}>Inadimplentes{d && <small>{d.itens.length}</small>}</button>
        <button className={`seg${aba === 'divergencias' ? ' on' : ''}`} aria-pressed={aba === 'divergencias'} onClick={() => setSp({ aba: 'divergencias' }, { replace: true })}>Divergências{dv.d && <small>{dv.d.itens.length}</small>}</button>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>{aba === 'lista'
        ? `Parcelas vencidas há mais de 2 dias úteis, o prazo do banco para avisar. Antes de falar com a família, valide na Kedu: a confirmação vale por ${d?.horas ?? 24} horas.`
        : 'Vencidas para a escola, mas a Kedu mostra outra situação. Não cobre a família antes de resolver.'}</p>
      {aviso && <Alert fixo kind={aviso.kind} onClose={() => setAviso(null)}>{aviso.text}</Alert>}
      <div className="toolbar">
        <input className="input" style={{ maxWidth: 320 }} type="search" aria-label="Buscar aluno" placeholder="Buscar aluno" value={busca} onChange={(e) => setBusca(e.target.value)} />
        {aba === 'lista' && podeValidar && (andamento
          ? <><span role="status">Validando {andamento.feitos + 1} de {andamento.total}…</span>{andamento.total > 1 && <button className="btn" onClick={() => { parar.current = true; }}>Parar</button>}</>
          : faltam.length > 0 && <button className="btn btn-primary" onClick={() => void validar(faltam)}>Validar na Kedu ({faltam.length})</button>)}
      </div>
      {aba === 'lista' ? (
        <DataTable loading={!d} cartoes rows={d?.itens || []} rowKey={(x) => x.matricula_id} empty={busca ? 'Nenhum resultado para esta busca.' : 'Nenhuma parcela em atraso.'} cols={[
          { header: 'Aluno', render: (x) => <span className="db-dois"><b>{x.aluno}</b><small>{[x.ano, x.serie, x.turno].filter(Boolean).join(' · ')}</small></span> },
          { header: 'Responsável', render: (x) => <span className="db-dois">{x.responsavel || '—'}{x.fone && <small>{x.fone}</small>}</span> },
          { header: 'Parcelas vencidas', render: (x) => <span className="db-dois">{x.parcelas.length}<small>{x.parcelas.slice(0, 4).map((p) => `${p.numero}ª em ${fmtData(p.vencimento)}`).join(', ')}{x.parcelas.length > 4 ? '…' : ''}</small>{x.parcelas.every((p) => p.garantida) && <small>Com garantia da Kedu</small>}</span> },
          { header: 'Total', render: (x) => <span className="db-dois"><b>{brl(x.total)}</b><small>{x.atualizado != null ? `${brl(x.atualizado)} com juros e multa` : 'sem juros'}</small></span> },
          { header: 'Kedu', render: (x) => <div className="db-sit"><span className={`chip ${VALIDADE[x.situacao][1]}`}>{VALIDADE[x.situacao][0]}</span>{x.validacao && <small>{x.situacao === 'confirmada' ? '' : 'Última: '}{horario(x.validacao.em)}{x.validacao.por && ` · ${x.validacao.por}`}</small>}</div> },
          { header: 'Ações', render: (x) => <span className="db-acoes">{podeValidar && x.situacao !== 'confirmada' && <button className="btn btn-sm" disabled={!!andamento} aria-label={`Validar ${x.aluno} na Kedu`} onClick={() => void validar([x.matricula_id])}>{andamento?.id === x.matricula_id ? 'Validando…' : 'Validar'}</button>}<Link className="btn btn-sm" to={`/academico/matriculas/${x.matricula_id}`} aria-label={`Ver cobranças de ${x.aluno}`}>Ver cobranças</Link></span> },
        ]} />
      ) : (
        <DataTable loading={!dv.d} cartoes rows={dv.d?.itens || []} rowKey={(x) => x.id} empty={busca ? 'Nenhum resultado para esta busca.' : 'Nenhuma divergência com a Kedu.'} cols={[
          { header: 'Aluno', render: (x) => <span className="db-dois"><b>{x.aluno}</b><small>{[x.ano, x.serie, x.turno].filter(Boolean).join(' · ')}</small></span> },
          { header: 'Responsável', render: (x) => <span className="db-dois">{x.responsavel || '—'}{x.fone && <small>{x.fone}</small>}</span> },
          { header: 'Parcela', render: (x) => <span className="db-dois">{x.numero}ª · {brl(x.valor)}<small>venceu em {fmtData(x.vencimento)}</small></span> },
          { header: 'O que a Kedu mostra', render: (x) => <div className="db-sit">{x.motivo}</div> },
          { header: 'Ações', render: (x) => (x.baixa ? <Link className="btn btn-sm" to="/academico/baixas-kedu" aria-label={`Ver a baixa de ${x.aluno}`}>Ver baixas</Link> : <Link className="btn btn-sm" to={`/academico/matriculas/${x.matricula_id}`} aria-label={`Ver cobranças de ${x.aluno}`}>Ver cobranças</Link>) },
        ]} />
      )}
      {aba === 'lista' && !!d?.itens.length && <p className="muted">Total: {d.alunos} {d.alunos === 1 ? 'aluno' : 'alunos'}, {d.parcelas} {d.parcelas === 1 ? 'parcela' : 'parcelas'}, {brl(d.total)} sem juros.</p>}
    </>
  );
}
