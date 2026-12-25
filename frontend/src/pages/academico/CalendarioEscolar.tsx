import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../../api';
import { ACESSO, useAuth } from '../../auth';
import { Alert, Crumbs, DataTable, Modal, Tabs, useConfirmar, useFlash, useLimpaErro } from '../../components/ui';
import { useSearchParams } from 'react-router-dom';
import ImportarCalendario from './ImportarCalendario';
import './calendario.css';

export interface Legenda { sigla: string; descricao: string; letivo: boolean; cor: string; ativo: boolean }
interface Calendario { id: number; ano: number; descricao: string; data_inicio: string; data_fim: string; sabado_letivo: boolean; domingo_letivo: boolean; padrao: boolean; ativo: boolean; dias: number; letivos: number; turmas: number }
interface Dia { data: string; legenda: string; letivo: boolean; observacao: string | null }
interface Fase { numero: number; nome: string; inicio: string; fim: string | null; turma_id: number | null; serie?: string; turma_nome?: string; turno?: string }
interface TurmaLite { id: number; serie: string; nome: string; turno: string }

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SEM = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
export const br = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const anoAtual = new Date().getFullYear();
const hojeIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
const dowSeg = (iso: string) => { const d = new Date(`${iso}T12:00:00`).getDay(); return d === 0 ? 7 : d; }; // 1=seg … 7=dom
function datasEntre(de: string, ate: string) { const out: string[] = []; const d = new Date(`${de}T12:00:00`); const f = new Date(`${ate}T12:00:00`); while (d <= f) { out.push(d.toLocaleDateString('en-CA')); d.setDate(d.getDate() + 1); } return out; }

export default function CalendarioEscolar() {
  const { can } = useAuth();
  const manut = can('academico.calendario', ACESSO.manutencao);
  const flash = useFlash();
  const conf = useConfirmar();
  const [sp] = useSearchParams();
  const [versao, setVersao] = useState(0); // muda quando uma importação regrava os dias
  const [ano, setAno] = useState(/^20\d{2}$/.test(sp.get('ano') || '') ? sp.get('ano')! : String(anoAtual)); // vindo da criação do ano letivo
  const [lista, setLista] = useState<Calendario[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [sel, setSel] = useState<Calendario | null>(null);
  const [modal, setModal] = useState<{ c?: Calendario } | null>(null);
  const [legModal, setLegModal] = useState(false);
  const [cfgModal, setCfgModal] = useState(false);
  const [aba, setAba] = useState(0);
  const [legendas, setLegendas] = useState<Legenda[]>([]);

  const carregar = async (manterId?: number) => {
    try {
      const l = await api.get<Calendario[]>(`/calendario${qs({ ano })}`);
      setLista(l);
      const alvo = l.find((c) => c.id === (manterId ?? sel?.id)) || l.find((c) => c.padrao) || l[0] || null;
      setSel(alvo);
    } catch (e) { flash.erro(e); } finally { setCarregando(false); }
  };
  useEffect(() => { void carregar(); }, [ano]); // eslint-disable-line react-hooks/exhaustive-deps
  const carregarLegendas = () => api.get<Legenda[]>('/calendario/legendas').then(setLegendas).catch(flash.erro);
  useEffect(() => { void carregarLegendas(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function excluir(c: Calendario) {
    if (!(await conf.pedir({ titulo: 'Excluir calendário', texto: c.turmas ? <>O calendário <b>{c.descricao}</b> está em <b>{c.turmas} turma(s)</b>. Troque o calendário delas antes de excluir.</> : <>Excluir <b>{c.descricao}</b> com todos os dias e fases? Essa ação não pode ser desfeita.</>, confirmar: 'Excluir', perigo: true }))) return;
    try { await api.del(`/calendario/${c.id}`); flash.ok('Calendário excluído.'); setSel(null); void carregar(); } catch (e) { flash.erro(e); }
  }
  async function gerar(c: Calendario) {
    const recriar = c.dias > 0 && await conf.pedir({ titulo: 'Gerar calendário', texto: <>O calendário já tem {c.dias} dia(s). <b>Completar</b> cria só as datas que faltam e mantém feriados e recessos lançados. <b>Recriar tudo</b> apaga as marcações e gera de novo (dia útil = L, sábado = S, domingo = D).</>, confirmar: 'Recriar tudo', cancelar: 'Só completar', perigo: true });
    try {
      const r = await api.post<{ criados: number; removidos: number; total: number }>(`/calendario/${c.id}/gerar`, { recriar: !!recriar });
      flash.ok(`${r.criados} dia(s) criados${r.removidos ? `, ${r.removidos} removido(s)` : ''}. O calendário tem ${r.total} dias.`);
      void carregar(c.id);
    } catch (e) { flash.erro(e); }
  }
  async function copiarFeriados(c: Calendario) {
    try {
      const r = await api.post<{ copiados: number; origem: { descricao: string } }>(`/calendario/${c.id}/copiar-feriados`, {});
      flash.ok(`${r.copiados} feriado(s) copiados de “${r.origem.descricao}” (Carnaval, Sexta-feira Santa e Corpus Christi acompanham a Páscoa). Confira e ajuste os municipais.`);
      void carregar(c.id);
    } catch (e) { flash.erro(e); }
  }

  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Pedagógico', to: '/pedagogico' }, { label: 'Calendário Escolar' }]} />
          <h1>Calendário Escolar</h1>
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {conf.dialog}
      <div className="toolbar">
        {manut && <button className="btn btn-green" onClick={() => setModal({})}>Novo</button>}
        {manut && <button className="btn btn-orange" disabled={!sel} onClick={() => sel && setModal({ c: sel })}>Editar</button>}
        {manut && <button className="btn" disabled={!sel} onClick={() => sel && void excluir(sel)}>Excluir</button>}
        {manut && <button className="btn" disabled={!sel} onClick={() => sel && void gerar(sel)}>Gerar Calendário</button>}
        {manut && <button className="btn" disabled={!sel || !sel.dias} onClick={() => sel && void copiarFeriados(sel)}>Copiar feriados do ano anterior</button>}
        <button className="btn" disabled={!sel} onClick={() => window.print()}>Imprimir</button>
        <button className="btn" onClick={() => setLegModal(true)}>Legendas</button>
        {manut && <button className="btn" onClick={() => setCfgModal(true)}>Configurações</button>}
        <label className="switch">Ano <input className="input" style={{ width: 90, marginLeft: 6 }} type="number" min={2000} max={2100} value={ano} onChange={(e) => setAno(e.target.value)} /></label>
      </div>
      <ImportarCalendario ano={ano} legendas={legendas} manut={manut} onGravado={(id) => { flash.ok('Calendário gravado. As aulas previstas de todas as turmas e disciplinas já seguem estas datas.'); setVersao((v) => v + 1); void carregar(id); window.scrollTo({ top: 0 }); }} />
      <div className="cal-noprint">
        <DataTable
          loading={carregando}
          rows={lista}
          rowKey={(c) => c.id}
          selectedKey={sel?.id}
          onSelect={setSel}
          onOpen={(c) => manut && setModal({ c })}
          empty={`Nenhum calendário em ${ano}. Envie o calendário da SEDUC ou use “Novo”.`}
          cols={[
            { header: 'Descrição', render: (c) => <><b>{c.descricao}</b> {c.padrao && <span className="badge ok">Padrão do ano</span>} {!c.ativo && <span className="badge off">Inativo</span>}</> },
            { header: 'Período', width: 200, render: (c) => `${br(c.data_inicio)} a ${br(c.data_fim)}` },
            { header: 'Dias', width: 80, render: (c) => c.dias || <span className="badge warn">Gerar</span> },
            { header: 'Letivos', width: 90, render: (c) => c.letivos },
            { header: 'Turmas', width: 90, render: (c) => c.turmas },
          ]}
        />
      </div>
      {sel && (
        <div className="card" style={{ marginTop: 14 }}>
          <Tabs tabs={['Datas do Calendário', 'Fases (bimestres)', 'Lista de datas']} active={aba} onChange={setAba} />
          {aba === 0 && <DatasCalendario key={`${sel.id}-${versao}`} cal={sel} legendas={legendas} manut={manut} onSalvo={() => void carregar(sel.id)} flash={flash} />}
          {aba === 1 && <Fases key={`${sel.id}-${versao}`} cal={sel} manut={manut} flash={flash} />}
          {aba === 2 && <ListaDatas key={`${sel.id}-${versao}`} cal={sel} legendas={legendas} />}
        </div>
      )}
      {modal && <CalendarioModal cal={modal.c} anoPadrao={ano} onClose={() => setModal(null)} onSaved={(c) => { setModal(null); flash.ok('Calendário gravado.' + (c.dias ? '' : ' Agora use “Gerar Calendário”.')); if (String(c.ano) !== ano) setAno(String(c.ano)); else void carregar(c.id); }} />}
      {legModal && <LegendasModal legendas={legendas} manut={manut} onClose={() => setLegModal(false)} onChange={() => void carregarLegendas()} />}
      {cfgModal && <ConfigModal onClose={() => setCfgModal(false)} onSaved={() => { setCfgModal(false); flash.ok('Configurações salvas.'); }} />}
    </>
  );
}

function DatasCalendario({ cal, legendas, manut, onSalvo, flash }: { cal: Calendario; legendas: Legenda[]; manut: boolean; onSalvo: () => void; flash: ReturnType<typeof useFlash> }) {
  const [dias, setDias] = useState<Map<string, Dia>>(new Map());
  const [pend, setPend] = useState<Map<string, string>>(new Map());
  const [pincel, setPincel] = useState('RE');
  const [ancora, setAncora] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const legMap = useMemo(() => new Map(legendas.map((l) => [l.sigla, l])), [legendas]);
  const carregar = () => api.get<Dia[]>(`/calendario/${cal.id}/dias`).then((l) => { setDias(new Map(l.map((d) => [d.data, d]))); setPend(new Map()); }).catch(flash.erro);
  useEffect(() => { void carregar(); }, [cal.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const legDe = (data: string) => pend.get(data) ?? dias.get(data)?.legenda;
  const meses = useMemo(() => {
    const out: { a: number; m: number }[] = [];
    const [ai, mi] = cal.data_inicio.split('-').map(Number); const [af, mf] = cal.data_fim.split('-').map(Number);
    for (let a = ai, m = mi; a < af || (a === af && m <= mf); m === 12 ? (a++, m = 1) : m++) out.push({ a, m });
    return out;
  }, [cal.data_inicio, cal.data_fim]);
  const contagem = useMemo(() => {
    const c: Record<string, number> = {}; let letivos = 0;
    for (const d of dias.keys()) { const s = legDe(d)!; c[s] = (c[s] || 0) + 1; const l = pend.has(d) ? legMap.get(s)?.letivo : dias.get(d)?.letivo; if (l) letivos++; }
    return { c, letivos };
  }, [dias, pend, legMap]); // eslint-disable-line react-hooks/exhaustive-deps

  function clicar(data: string, shift: boolean) {
    if (!manut || !dias.has(data)) return;
    const alvo = shift && ancora ? datasEntre(ancora < data ? ancora : data, ancora < data ? data : ancora) : [data];
    setPend((p) => {
      const n = new Map(p);
      for (const d of alvo) {
        if (!dias.has(d)) continue;
        // num intervalo, sábado e domingo continuam S/D (ex.: recesso de duas semanas marca só os dias úteis)
        if (alvo.length > 1 && dowSeg(d) >= 6 && !legMap.get(pincel)?.letivo && ['S', 'D'].includes(dias.get(d)!.legenda)) continue;
        if (dias.get(d)!.legenda === pincel) n.delete(d); else n.set(d, pincel);
      }
      return n;
    });
    setAncora(data);
  }
  async function salvar() {
    setSalvando(true);
    try {
      const itens = [...pend.entries()].map(([data, legenda]) => ({ data, legenda }));
      for (let i = 0; i < itens.length; i += 400) await api.put(`/calendario/${cal.id}/dias`, { dias: itens.slice(i, i + 400) });
      flash.ok(`${itens.length} dia(s) atualizado(s). As aulas previstas das turmas já consideram a mudança.`);
      await carregar(); onSalvo();
    } catch (e) { flash.erro(e); } finally { setSalvando(false); }
  }
  const hoje = hojeIso();
  if (!dias.size) return <p className="muted">Este calendário ainda não tem dias. Use “Gerar Calendário” na barra acima.</p>;
  return (
    <>
      <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{cal.descricao} <small className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{br(cal.data_inicio)} a {br(cal.data_fim)}</small></h2>
      <div className="cal-resumo"><b>{contagem.letivos} dias letivos</b>{legendas.filter((l) => contagem.c[l.sigla]).map((l) => <span key={l.sigla}>{l.descricao}: {contagem.c[l.sigla]}</span>)}</div>
      {manut && (
        <>
          <div className="cal-paleta" role="group" aria-label="Legenda para marcar">
            <span className="muted" style={{ fontSize: 13 }}>Marcar como:</span>
            {legendas.filter((l) => l.ativo).map((l) => (
              <button key={l.sigla} type="button" className="cal-leg" aria-pressed={pincel === l.sigla} onClick={() => setPincel(l.sigla)} title={l.letivo ? 'Conta como dia letivo' : 'Não letivo'}>
                <i style={{ background: l.cor }} />{l.sigla} <small>{l.descricao}</small>
              </button>
            ))}
          </div>
          <p className="muted cal-noprint" style={{ margin: '0 0 10px', fontSize: 12.5 }}>Clique no dia para aplicar a legenda escolhida (clique de novo para desfazer). Com <b>Shift</b>, marca do último dia clicado até este — sábados e domingos ficam como estão. Depois clique em “Salvar alterações”.</p>
        </>
      )}
      <div className="cal-meses">
        {meses.map(({ a, m }) => {
          const primeiro = `${a}-${String(m).padStart(2, '0')}-01`;
          const nDias = new Date(a, m, 0).getDate();
          const vazios = dowSeg(primeiro) - 1;
          const datas = Array.from({ length: nDias }, (_, i) => `${a}-${String(m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`);
          const letivosMes = datas.filter((d) => { const s = legDe(d); return s && (pend.has(d) ? legMap.get(s)?.letivo : dias.get(d)?.letivo); }).length;
          return (
            <section key={primeiro} className="cal-mes" aria-label={`${MESES[m - 1]} ${a}`}>
              <h3>{MESES[m - 1]} <small>{letivosMes} letivos</small></h3>
              <div className="cal-grade">
                {SEM.map((s, i) => <span key={i} className="sem" aria-hidden="true">{s}</span>)}
                {Array.from({ length: vazios }, (_, i) => <span key={`v${i}`} className="cal-dia vazio" />)}
                {datas.map((d) => {
                  const s = legDe(d); const l = s ? legMap.get(s) : undefined; const dia = dias.get(d);
                  const letivo = s ? (pend.has(d) ? l?.letivo : dia?.letivo) : false;
                  return (
                    <button key={d} type="button" className={`cal-dia${letivo ? '' : ' nl'}${pend.has(d) ? ' pend' : ''}${d === hoje ? ' hoje' : ''}`} disabled={!manut || !dia}
                      style={{ background: dia ? l?.cor || '#fff' : '#fafafa' }}
                      title={dia ? `${br(d)} · ${l?.descricao || s}${dia.observacao ? ` · ${dia.observacao}` : ''}` : `${br(d)} · fora do calendário`}
                      aria-label={`${br(d)}: ${l?.descricao || 'fora do calendário'}`}
                      onClick={(e) => clicar(d, e.shiftKey)}>
                      {Number(d.slice(8))}{s && s !== 'L' && <small>{s}</small>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {manut && pend.size > 0 && (
        <div className="footer-bar">
          <span><b>{pend.size}</b> dia(s) alterado(s), ainda não salvos.</span>
          <div className="spacer" />
          <button className="btn" disabled={salvando} onClick={() => setPend(new Map())}>Descartar</button>
          <button className="btn btn-primary" disabled={salvando} onClick={() => void salvar()}>{salvando ? 'Salvando…' : 'Salvar alterações'}</button>
        </div>
      )}
    </>
  );
}

/** Feriados, recessos e sábados letivos em lista, com dias seguidos agrupados: leitura rápida para o ano todo. */
function ListaDatas({ cal, legendas }: { cal: Calendario; legendas: Legenda[] }) {
  const [dias, setDias] = useState<Dia[] | null>(null);
  useEffect(() => { api.get<Dia[]>(`/calendario/${cal.id}/dias`).then(setDias).catch(() => setDias([])); }, [cal.id]);
  if (!dias) return <p className="muted">Carregando…</p>;
  const nome = (s: string) => legendas.find((l) => l.sigla === s)?.descricao || s;
  const grupos: { de: string; ate: string; legenda: string; obs: string | null; letivo: boolean }[] = [];
  let aberto = false; // sábado e domingo comuns no meio de um recesso não quebram o período
  for (const d of dias) {
    if (['S', 'D'].includes(d.legenda)) continue;
    if (d.legenda === 'L' && !d.observacao) { aberto = false; continue; }
    const g = grupos[grupos.length - 1];
    if (aberto && g.legenda === d.legenda && g.obs === d.observacao) g.ate = d.data;
    else grupos.push({ de: d.data, ate: d.data, legenda: d.legenda, obs: d.observacao, letivo: d.letivo });
    aberto = true;
  }
  if (!grupos.length) return <p className="muted">Nenhum feriado ou recesso marcado.</p>;
  return <ul className="cal-ev">{grupos.map((g) => <li key={g.de}><span>{br(g.de)}{g.ate !== g.de ? ` a ${br(g.ate)}` : ''}</span><span><b>{g.obs || nome(g.legenda)}</b> <small>{g.obs ? nome(g.legenda) : ''}{g.letivo ? ' · com aula' : ' · sem aula'}</small></span></li>)}</ul>;
}

function Fases({ cal, manut, flash }: { cal: Calendario; manut: boolean; flash: ReturnType<typeof useFlash> }) {
  const [todas, setTodas] = useState<Fase[]>([]);
  const [turmas, setTurmas] = useState<TurmaLite[]>([]);
  const [turmaId, setTurmaId] = useState('');
  const [linhas, setLinhas] = useState<{ numero: number; nome: string; inicio: string; fim: string }[]>([]);
  const [salvando, setSalvando] = useState(false);
  const carregar = () => api.get<{ fases: Fase[] }>(`/calendario/${cal.id}/fases`).then((r) => setTodas(r.fases)).catch(flash.erro);
  useEffect(() => { void carregar(); api.get<TurmaLite[]>(`/cadastros/turmas${qs({ ano: cal.ano })}`).then(setTurmas).catch(() => setTurmas([])); }, [cal.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const doNivel = todas.filter((f) => (turmaId ? f.turma_id === Number(turmaId) : !f.turma_id));
    const base = doNivel.length ? doNivel : [1, 2, 3, 4].map((numero) => ({ numero, nome: 'Bimestre', inicio: '', fim: null } as Fase));
    setLinhas(base.map((f) => ({ numero: f.numero, nome: f.nome || 'Bimestre', inicio: f.inicio || '', fim: f.fim || '' })));
  }, [todas, turmaId]);
  const comExcecao = [...new Set(todas.filter((f) => f.turma_id).map((f) => f.turma_id))];
  async function salvar() {
    setSalvando(true);
    try {
      await api.put(`/calendario/${cal.id}/fases`, { turma_id: turmaId ? Number(turmaId) : null, fases: linhas.filter((l) => l.inicio).map((l) => ({ ...l, fim: l.fim || null })) });
      flash.ok(turmaId ? 'Fases da turma salvas.' : 'Fases do calendário salvas.'); void carregar();
    } catch (e) { flash.erro(e); } finally { setSalvando(false); }
  }
  const up = (i: number, k: 'inicio' | 'fim' | 'nome', v: string) => setLinhas((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>O bimestre de cada data do diário sai daqui: primeiro as fases da turma (exceção), depois as do calendário; sem nenhuma, vale o mês (jan–abr 1º, mai–jul 2º, ago–set 3º, out–dez 4º). Fim em branco = até a véspera da próxima fase; a última vai até o fim da turma.</p>
      <div className="toolbar">
        <label className="switch">Fases de
          <select className="input" style={{ marginLeft: 6, maxWidth: 320 }} value={turmaId} onChange={(e) => setTurmaId(e.target.value)}>
            <option value="">Todo o calendário</option>
            {turmas.map((t) => <option key={t.id} value={t.id}>{t.serie} {t.nome} · {t.turno}{comExcecao.includes(t.id) ? ' (com exceção)' : ''}</option>)}
          </select>
        </label>
      </div>
      <table className="cal-tab" style={{ maxWidth: 640 }}>
        <thead><tr><th>Fase</th><th>Nome</th><th>Início</th><th>Fim</th></tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={l.numero}>
              <td><b>{l.numero}º</b></td>
              <td><input className="input" aria-label={`Nome da fase ${l.numero}`} disabled={!manut} value={l.nome} onChange={(e) => up(i, 'nome', e.target.value)} /></td>
              <td><input className="input" type="date" aria-label={`Início da fase ${l.numero}`} min={cal.data_inicio} max={cal.data_fim} disabled={!manut} value={l.inicio} onChange={(e) => up(i, 'inicio', e.target.value)} /></td>
              <td><input className="input" type="date" aria-label={`Fim da fase ${l.numero}`} min={cal.data_inicio} max={cal.data_fim} disabled={!manut} value={l.fim} onChange={(e) => up(i, 'fim', e.target.value)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {manut && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          {linhas.length < 5 && <button className="btn" onClick={() => setLinhas((l) => [...l, { numero: l.length + 1, nome: 'Bimestre', inicio: '', fim: '' }])}>Adicionar fase</button>}
          {linhas.length > 1 && <button className="btn" onClick={() => setLinhas((l) => l.slice(0, -1))}>Remover a última</button>}
          <button className="btn btn-primary" disabled={salvando} onClick={() => void salvar()}>{salvando ? 'Salvando…' : turmaId ? 'Salvar fases da turma' : 'Salvar fases'}</button>
          {turmaId && comExcecao.includes(Number(turmaId)) && <button className="btn btn-danger" onClick={() => { setLinhas([]); void api.put(`/calendario/${cal.id}/fases`, { turma_id: Number(turmaId), fases: [] }).then(() => { flash.ok('Exceção removida: a turma volta a seguir as fases do calendário.'); void carregar(); }).catch(flash.erro); }}>Remover exceção da turma</button>}
        </div>
      )}
    </>
  );
}

function CalendarioModal({ cal, anoPadrao, onClose, onSaved }: { cal?: Calendario; anoPadrao: string; onClose: () => void; onSaved: (c: Calendario) => void }) {
  const a = cal?.ano ?? Number(anoPadrao);
  const [f, setF] = useState({ ano: String(a), descricao: cal?.descricao ?? `CALENDÁRIO ESCOLAR ${a}`, data_inicio: cal?.data_inicio ?? `${a}-02-01`, data_fim: cal?.data_fim ?? `${a}-12-15`, sabado_letivo: cal?.sabado_letivo ?? false, domingo_letivo: cal?.domingo_letivo ?? false, padrao: cal?.padrao ?? true, ativo: cal?.ativo ?? true });
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  useLimpaErro(erro, () => setErro(''), f);
  async function gravar() {
    setErro('');
    if (f.data_inicio && f.data_fim && f.data_fim < f.data_inicio) { setErro('A data final precisa ser depois da inicial.'); return; }
    if (f.data_inicio.slice(0, 4) !== String(f.ano) || f.data_fim.slice(0, 4) !== String(f.ano)) { setErro(`O período precisa estar dentro do ano ${f.ano}.`); return; }
    setSalvando(true);
    try { const r = cal ? await api.put<Calendario>(`/calendario/${cal.id}`, f) : await api.post<Calendario>('/calendario', f); onSaved({ ...(cal || {}), ...r } as Calendario); }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); } finally { setSalvando(false); }
  }
  return (
    <Modal title={cal ? 'Editar calendário' : 'Novo calendário'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={salvando} onClick={() => void gravar()}>{salvando ? 'Gravando…' : 'Gravar'}</button></>}>
      <Alert>{erro}</Alert>
      <div className="grid">
        <div className="field"><label htmlFor="c-ano">Ano</label><input id="c-ano" className="input" type="number" value={f.ano} onChange={(e) => setF({ ...f, ano: e.target.value })} /></div>
        <div className="field span-3"><label htmlFor="c-desc">Descrição</label><input id="c-desc" className="input" maxLength={100} value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} /></div>
        <div className="field span-2"><label htmlFor="c-ini">Data inicial</label><input id="c-ini" className="input" type="date" min={`${f.ano}-01-01`} max={`${f.ano}-12-31`} value={f.data_inicio} onChange={(e) => setF({ ...f, data_inicio: e.target.value })} /></div>
        <div className="field span-2"><label htmlFor="c-fim">Data final</label><input id="c-fim" className="input" type="date" min={`${f.ano}-01-01`} max={`${f.ano}-12-31`} value={f.data_fim} onChange={(e) => setF({ ...f, data_fim: e.target.value })} /></div>
        <div className="field span-4">
          <label className="switch"><input type="checkbox" checked={f.sabado_letivo} onChange={(e) => setF({ ...f, sabado_letivo: e.target.checked })} /> Sábado é letivo</label>
          <label className="switch"><input type="checkbox" checked={f.domingo_letivo} onChange={(e) => setF({ ...f, domingo_letivo: e.target.checked })} /> Domingo é letivo</label>
          <label className="switch"><input type="checkbox" checked={f.padrao} onChange={(e) => setF({ ...f, padrao: e.target.checked })} /> Calendário padrão do ano (vale para as turmas sem calendário próprio)</label>
          <label className="switch"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Ativo</label>
          {cal && cal.dias > 0 && <small className="muted">Mudou o período ou a regra do sábado/domingo? Use “Gerar Calendário” depois de gravar.</small>}
        </div>
      </div>
    </Modal>
  );
}

function LegendasModal({ legendas, manut, onClose, onChange }: { legendas: Legenda[]; manut: boolean; onClose: () => void; onChange: () => void }) {
  const [f, setF] = useState<Legenda>({ sigla: '', descricao: '', letivo: false, cor: '#FFFFFF', ativo: true });
  const [erro, setErro] = useState('');
  async function gravar() {
    setErro('');
    try { await api.put('/calendario/legendas', f); setF({ sigla: '', descricao: '', letivo: false, cor: '#FFFFFF', ativo: true }); onChange(); }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <Modal wide title="Legendas do calendário" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Fechar</button>}>
      <Alert>{erro}</Alert>
      <table className="cal-tab">
        <thead><tr><th>Cor</th><th>Sigla</th><th>Descrição</th><th>Tipo</th><th>Situação</th>{manut && <th />}</tr></thead>
        <tbody>
          {legendas.map((l) => (
            <tr key={l.sigla}>
              <td><i style={{ display: 'inline-block', width: 22, height: 18, borderRadius: 4, border: '1px solid #c9cfdf', background: l.cor }} /></td>
              <td><b>{l.sigla}</b></td><td>{l.descricao}</td>
              <td>{l.letivo ? <span className="badge ok">Letivo</span> : <span className="badge">Não letivo</span>}</td>
              <td>{l.ativo ? 'Ativa' : 'Inativa'}</td>
              {manut && <td><button className="lk" onClick={() => setF(l)}>Editar</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {manut && (
        <div className="grid" style={{ marginTop: 14, alignItems: 'end' }}>
          <div className="field"><label htmlFor="l-sig">Sigla</label><input id="l-sig" className="input" maxLength={4} value={f.sigla} onChange={(e) => setF({ ...f, sigla: e.target.value.toUpperCase() })} /></div>
          <div className="field span-2"><label htmlFor="l-desc">Descrição</label><input id="l-desc" className="input" maxLength={60} value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} /></div>
          <div className="field"><label htmlFor="l-cor">Cor</label><input id="l-cor" className="input" type="color" value={f.cor} onChange={(e) => setF({ ...f, cor: e.target.value })} /></div>
          <div className="field span-2">
            <label className="switch"><input type="checkbox" checked={f.letivo} onChange={(e) => setF({ ...f, letivo: e.target.checked })} /> Conta como dia letivo</label>
            <label className="switch"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Ativa</label>
          </div>
          <div className="field span-2"><button className="btn btn-primary" disabled={!f.sigla || !f.descricao} onClick={() => void gravar()}>Gravar legenda</button></div>
        </div>
      )}
      <p className="muted" style={{ fontSize: 12 }}>Mudar o tipo de uma legenda vale para as próximas marcações; os dias já marcados mantêm o tipo que tinham.</p>
    </Modal>
  );
}

function ConfigModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<{ bloquear_nao_letivo: boolean; tolerancia_excesso: number } | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => { api.get('/calendario/config').then(setF).catch((e) => setErro(e.message)); }, []);
  async function gravar() { try { await api.put('/calendario/config', f); onSaved(); } catch (e) { setErro(e instanceof Error ? e.message : String(e)); } }
  return (
    <Modal title="Configurações do calendário e da carga horária" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={!f} onClick={() => void gravar()}>Gravar</button></>}>
      <Alert>{erro}</Alert>
      {f && (
        <>
          <label className="switch" style={{ marginBottom: 12 }}><input type="checkbox" checked={f.bloquear_nao_letivo} onChange={(e) => setF({ ...f, bloquear_nao_letivo: e.target.checked })} /> Bloquear lançamento no diário em dia não letivo (desmarcado: só avisa)</label>
          <div className="field" style={{ maxWidth: 260 }}><label htmlFor="cfg-tol">Tolerância de excesso da C.H. (%)</label><input id="cfg-tol" className="input" type="number" min={0} max={100} value={f.tolerancia_excesso} onChange={(e) => setF({ ...f, tolerancia_excesso: Number(e.target.value) })} /><small className="muted">Acima da meta + esta porcentagem, a disciplina aparece como “Excesso”.</small></div>
        </>
      )}
    </Modal>
  );
}
