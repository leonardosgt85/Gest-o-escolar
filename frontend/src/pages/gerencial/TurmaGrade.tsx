import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { ACESSO, useAuth } from '../../auth';
import { Alert, Crumbs, Modal, Tabs, useConfirmar, useFlash } from '../../components/ui';
import EscolhaProfessores, { alteradas, escolhasDe, type Escolhas, type LinhaProfessor, type Quadro } from '../../components/ProfessoresTurma';
import '../academico/calendario.css';

interface Linha { dia_semana: number; aula: number; disciplina_id: number; disciplina?: string; professor?: string | null }
interface Grade {
  turma: { id: number; ano: number; serie: string; nome: string; turno: string; horario_aula_id: number | null; data_inicio: string | null };
  horario: { id: number; descricao: string } | null;
  disciplinas: { id: number; nome: string; sigla: string | null; na_turma: boolean }[];
  professores: { id: number; nome: string; disciplina_id: number }[]; choques?: string[];
  tempos: { aula: number; inicio: string; fim: string; intervalo_apos: boolean }[];
  versoes: string[]; vigente_desde: string | null; linhas: Linha[]; todas: Record<string, Linha[]>;
}
interface Pendencia { n: number; rotulo: string; salvar: () => Promise<void>; descartar: () => void }
const DIAS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const ABREV = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const br = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const hm = (v: string) => String(v || '').slice(0, 5);
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });

export default function TurmaGrade() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const manutGrade = can('academico.grade', ACESSO.manutencao);
  const manutProf = manutGrade || can('gerencial.cadastros', ACESSO.manutencao);
  const flash = useFlash();
  const conf = useConfirmar();
  const [g, setG] = useState<Grade | null>(null);
  const [aba, setAba] = useState(0);
  // alterações pendentes da Grade de Aulas (informadas pela aba): protegem troca de aba, Voltar, links e recarga
  const [pend, setPend] = useState<Pendencia | null>(null);
  const n = pend?.n || 0;
  const guarda = useCallback(async (seguir: () => void) => {
    if (n && !(await conf.pedir({ titulo: 'Alterações não salvas', texto: <>Há <b>{n}</b> alteração(ões) não salvas nesta aba. Se continuar, elas serão descartadas.</>, confirmar: 'Descartar e continuar', cancelar: 'Ficar e salvar', perigo: true }))) return;
    if (n) pend?.descartar();
    seguir();
  }, [n, pend, conf]);
  useEffect(() => {
    if (!n) return undefined;
    const antes = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    // links do sistema (menu, migalhas): pergunta antes de sair da tela
    const clique = (e: MouseEvent) => {
      const a = (e.target as HTMLElement)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      e.preventDefault(); e.stopPropagation();
      void guarda(() => nav(url.pathname + url.search));
    };
    window.addEventListener('beforeunload', antes);
    document.addEventListener('click', clique, true);
    return () => { window.removeEventListener('beforeunload', antes); document.removeEventListener('click', clique, true); };
  }, [n, guarda, nav]);
  const carregar = () => api.get<Grade>(`/calendario/turmas/${id}/grade`).then(setG).catch(flash.erro);
  useEffect(() => { void carregar(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const titulo = g ? `${g.turma.serie} ${g.turma.nome} · ${g.turma.turno} · ${g.turma.ano}` : 'Turma';
  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Estrutura da escola', to: '/estrutura' }, { label: 'Turmas e ano letivo', to: '/gerencial/cadastros/turmas' }, { label: titulo }]} />
          <h1>{titulo}</h1>
          {g && <div className="muted">Horário de aula: {g.horario ? g.horario.descricao : <b>não definido</b>} {!g.horario && '(edite a turma para escolher)'}</div>}
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {conf.dialog}
      <Tabs tabs={['Professores', 'Grade de Aulas', 'Aulas Previstas', 'C.H. da turma']} active={aba} onChange={(i) => void guarda(() => setAba(i))} />
      {g && aba === 0 && <ProfessoresDaTurma turma={g.turma} manut={manutProf} flash={flash} onPendente={setPend} onSalvo={() => void carregar()} />}
      {g && aba === 1 && <GradeAulas g={g} irProfessores={() => void guarda(() => setAba(0))} manut={manutGrade} flash={flash} conf={conf} onSalvo={(novo) => setG(novo)} recarregar={() => void carregar()} onPendente={setPend} />}
      {g && aba === 2 && <AulasPrevistas g={g} manut={manutGrade} flash={flash} conf={conf} />}
      {g && aba === 3 && <Componentes g={g} manut={manutGrade} flash={flash} />}
      <div className="footer-bar cal-noprint">
        <button className="btn" onClick={() => void guarda(() => nav('/gerencial/cadastros/turmas'))}>Voltar</button>
        <div className="spacer" />
        {n > 0 && pend && (
          <>
            <span><b>{n}</b> alteração(ões) não salvas</span>
            <button className="btn" onClick={() => pend.descartar()}>Descartar</button>
            <button className="btn btn-primary" onClick={() => void pend.salvar()}>{pend.rotulo}</button>
          </>
        )}
      </div>
    </>
  );
}

/** Um professor para cada disciplina da turma. É o mesmo quadro da tela Disciplinas e professores. */
function ProfessoresDaTurma({ turma, manut, flash, onPendente, onSalvo }: { turma: Grade['turma']; manut: boolean; flash: ReturnType<typeof useFlash>; onPendente: (p: Pendencia | null) => void; onSalvo: () => void }) {
  const [q, setQ] = useState<Quadro | null>(null);
  const [valor, setValor] = useState<Escolhas>({});
  const linhas = useMemo<LinhaProfessor[]>(() => {
    const t = q?.turmas.find((x) => x.id === turma.id);
    return (q?.disciplinas || []).filter((d) => t?.disciplinas.includes(d.id)).map((d) => ({ turma_id: turma.id, disciplina_id: d.id, rotulo: d.nome }));
  }, [q, turma.id]);
  useEffect(() => { api.get<Quadro>(`/professores/turmas${qs({ ano: turma.ano })}`).then(setQ).catch(flash.erro); }, [turma.id, turma.ano]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (q) setValor(escolhasDe(q, linhas)); }, [q, linhas]);
  const mudou = q ? alteradas(q, linhas, valor) : [];
  const acoes = useRef({ salvar: async () => {}, descartar: () => {} });
  acoes.current = {
    salvar: async () => { try { const novo = await api.put<Quadro>('/professores/turmas', { ano: turma.ano, itens: mudou }); setQ(novo); flash.ok('Professores da turma gravados.'); onSalvo(); } catch (e) { flash.erro(e); } },
    descartar: () => { if (q) setValor(escolhasDe(q, linhas)); },
  };
  useEffect(() => { onPendente(mudou.length ? { n: mudou.length, rotulo: 'Gravar professores', salvar: () => acoes.current.salvar(), descartar: () => acoes.current.descartar() } : null); }, [mudou.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPendente(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!q) return <p className="muted" role="status">Carregando…</p>;
  const choques = q.choques.filter((c) => c.includes(`${turma.serie} ${turma.nome}`));
  return (
    <div className="card" style={{ maxWidth: 760 }}>
      <p className="muted" style={{ marginTop: 0 }}>O professor só vê no diário as turmas em que está aqui. Quem deixa a turma continua vendo o que lançou, só para consulta.</p>
      {choques.length > 0 && <Alert kind="info"><b>Mesma hora em duas turmas:</b> {choques.join(' ')}</Alert>}
      {linhas.length ? <EscolhaProfessores quadro={q} linhas={linhas} valor={valor} onChange={setValor} travado={!manut} todas="Um professor para todas" /> : <Alert kind="info">Esta turma ainda não tem disciplinas. Monte a matriz de {turma.serie} em {turma.ano} em Estrutura da escola › Matriz curricular.</Alert>}
    </div>
  );
}

function GradeAulas({ g, manut, irProfessores, flash, conf, onSalvo, recarregar, onPendente }: { g: Grade; manut: boolean; irProfessores: () => void; flash: ReturnType<typeof useFlash>; conf: ReturnType<typeof useConfirmar>; onSalvo: (g: Grade) => void; recarregar: () => void; onPendente: (p: Pendencia | null) => void }) {
  const [versao, setVersao] = useState(g.vigente_desde || '');
  const [nova, setNova] = useState(!g.versoes.length);
  const [vig, setVig] = useState(g.vigente_desde || g.turma.data_inicio || `${g.turma.ano}-01-01`);
  const [dia, setDia] = useState(1);
  const [mapa, setMapa] = useState<Map<string, { disciplina_id: number }>>(new Map());
  const [copiar, setCopiar] = useState(false);
  const base = useMemo(() => new Map((versao ? g.todas[versao] || [] : []).map((l) => [`${l.dia_semana}-${l.aula}`, { disciplina_id: l.disciplina_id }])), [versao, g]);
  const restaurar = useCallback(() => { setMapa(new Map(base)); if (versao) setVig(versao); }, [base, versao]);
  useEffect(() => { restaurar(); }, [restaurar]);
  // nº de alterações: aulas diferentes da versão carregada + a data de vigência (nova versão ou data trocada)
  const nAlt = useMemo(() => {
    let c = 0;
    for (const k of new Set([...base.keys(), ...mapa.keys()])) { const a = base.get(k), b = mapa.get(k); if (a?.disciplina_id !== b?.disciplina_id) c++; }
    if ((nova && g.versoes.length) || (!nova && versao && vig !== versao) || (!g.versoes.length && mapa.size && c === 0)) c++;
    return manut ? c : 0;
  }, [base, mapa, nova, versao, vig, g.versoes.length, manut]);
  const temSabado = [...mapa.keys()].some((k) => k.startsWith('6-'));
  const [mostrarSab, setMostrarSab] = useState(false);
  const diasVis = temSabado || mostrarSab ? 6 : 5;
  const aulas = useMemo(() => {
    const deTempos = g.tempos.map((t) => t.aula);
    const usadas = [...mapa.keys()].map((k) => Number(k.split('-')[1]));
    const max = Math.max(6, ...usadas, ...deTempos);
    return g.tempos.length ? deTempos : Array.from({ length: max }, (_, i) => i + 1);
  }, [g.tempos, mapa]);
  const tempoDe = (a: number) => g.tempos.find((t) => t.aula === a);
  const nomeDisc = new Map(g.disciplinas.map((d) => [d.id, d.nome]));
  // professor da turma na disciplina; a grade não escolhe professor, só mostra
  const quem = new Map(g.professores.map((p) => [p.disciplina_id, p.nome]));
  const set = (k: string, v: string) => setMapa((m) => { const n = new Map(m); if (v) n.set(k, { disciplina_id: Number(v) }); else n.delete(k); return n; });
  async function salvar() {
    if (!manut) return;
    try {
      const linhas = [...mapa.entries()].map(([k, v]) => ({ dia_semana: Number(k.split('-')[0]), aula: Number(k.split('-')[1]), ...v }));
      const r = await api.put<Grade>(`/calendario/turmas/${g.turma.id}/grade`, { vigente_desde: vig, linhas });
      const feito = nova && versao !== vig ? `Nova versão da grade, vigente desde ${br(vig)}. As datas anteriores seguem a versão anterior.` : 'Grade salva.';
      if (r.choques?.length) flash.info(`${feito} Atenção: ${r.choques.join(' ')}`); else flash.ok(feito);
      setNova(false); onSalvo(r); setVersao(vig);
    } catch (e) { flash.erro(e); }
  }
  const descartar = () => { if (g.versoes.length) setNova(false); restaurar(); };
  const rotulo = nova && g.versoes.length ? `Salvar nova versão (desde ${br(vig)})` : 'Salvar';
  // informa a tela (barra fixa e proteção de saída)
  const acoes = useRef({ salvar, descartar });
  acoes.current = { salvar, descartar };
  useEffect(() => { onPendente(nAlt ? { n: nAlt, rotulo, salvar: () => acoes.current.salvar(), descartar: () => acoes.current.descartar() } : null); }, [nAlt, rotulo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPendente(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const trocarVersao = async (v: string) => {
    if (nAlt && !(await conf.pedir({ titulo: 'Alterações não salvas', texto: <>Há <b>{nAlt}</b> alteração(ões) não salvas nesta versão. Trocar de versão e descartar?</>, confirmar: 'Descartar e trocar', cancelar: 'Ficar', perigo: true }))) return;
    setNova(false); setVersao(v); if (v === versao) restaurar();
  };
  async function excluirVersao() {
    if (!versao || !(await conf.pedir({ titulo: 'Excluir versão', texto: <>Excluir a versão da grade vigente desde <b>{br(versao)}</b>?</>, confirmar: 'Excluir', perigo: true }))) return;
    try { await api.del(`/calendario/turmas/${g.turma.id}/grade/${versao}`); flash.ok('Versão excluída.'); setVersao(''); recarregar(); } catch (e) { flash.erro(e); }
  }
  const porDia = (d: number) => aulas.filter((a) => mapa.has(`${d}-${a}`)).length;
  return (
    <>
      <div className="card cal-noprint">
        <div className="toolbar" style={{ marginBottom: 8 }}>
          {g.versoes.length > 0 && (
            <label className="switch">Versão vigente desde
              <select className="input" style={{ marginLeft: 6 }} value={nova ? '' : versao} onChange={(e) => void trocarVersao(e.target.value)}>
                {nova && <option value="">(nova versão)</option>}
                {g.versoes.map((v) => <option key={v} value={v}>{br(v)}{v === g.vigente_desde ? ' (atual)' : ''}</option>)}
              </select>
            </label>
          )}
          {manut && (
            <>
              <label className="switch">{nova ? 'Começa em' : 'Vigente desde'} <input className="input" type="date" style={{ marginLeft: 6 }} value={vig} onChange={(e) => setVig(e.target.value)} /></label>
              {!nova && g.versoes.length > 0 && <button className="btn" onClick={() => { setNova(true); setVig(hoje()); }} title="Mudança de grade no meio do ano: as datas anteriores continuam com a versão atual">Nova versão (mudança de grade)</button>}
              <button className="btn" onClick={() => setCopiar(true)}>Copiar grade de outra turma</button>
              {!nova && versao && g.versoes.length > 1 && <button className="btn btn-danger" onClick={() => void excluirVersao()}>Excluir esta versão</button>}
            </>
          )}
          <button className="btn" onClick={() => window.print()}>Imprimir Horário</button>
        </div>
        <div className="grade-dias" role="tablist" aria-label="Dia da semana">
          {Array.from({ length: diasVis }, (_, i) => i + 1).map((d) => <button key={d} type="button" role="tab" aria-selected={dia === d} className="chip" aria-pressed={dia === d} onClick={() => setDia(d)}>{DIAS[d - 1]} <small style={{ marginLeft: 6, opacity: .8 }}>{porDia(d)}</small></button>)}
          {!temSabado && !mostrarSab && manut && <button type="button" className="chip novo" onClick={() => { setMostrarSab(true); setDia(6); }}>+ Sábado</button>}
        </div>
        {!g.tempos.length && <Alert kind="info">O horário da turma não tem tempos cadastrados (Pedagógico › Horário de Aulas): a grade fica sem hora de início e fim.</Alert>}
        <table className="cal-tab">
          <thead><tr><th style={{ width: 70 }}>Aula</th><th style={{ width: 120 }}>Horário</th><th>Disciplina</th><th>Professor</th></tr></thead>
          <tbody>
            {aulas.map((a) => {
              const k = `${dia}-${a}`; const v = mapa.get(k); const t = tempoDe(a);
              return (
                <tr key={k}>
                  <td><b>{a}ª</b></td>
                  <td>{t ? `${hm(t.inicio)}–${hm(t.fim)}` : '—'}{t?.intervalo_apos && <small className="muted" style={{ display: 'block' }}>intervalo depois</small>}</td>
                  <td>
                    <select className="input" aria-label={`Disciplina da ${a}ª aula de ${DIAS[dia - 1]}`} disabled={!manut} value={v?.disciplina_id || ''} onChange={(e) => set(k, e.target.value)}>
                      <option value="">—</option>
                      <optgroup label="Da matriz da turma">{g.disciplinas.filter((d) => d.na_turma).map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}</optgroup>
                      <optgroup label="Outras">{g.disciplinas.filter((d) => !d.na_turma).map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}</optgroup>
                    </select>
                  </td>
                  <td>
                    {v ? quem.get(v.disciplina_id) || <button type="button" className="lk" onClick={irProfessores}>Sem professor</button> : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!manut && <p className="muted" style={{ margin: '10px 0 0', fontSize: 12.5 }}>Somente consulta: você não altera a grade desta turma.</p>}
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Horário semanal — {g.turma.serie} {g.turma.nome} ({g.turma.turno}) {versao && <small className="muted" style={{ fontWeight: 400 }}>vigente desde {br(versao)}</small>}</h2>
        <div className="rd-scroll">
          <table className="cal-tab">
            <thead><tr><th>Aula</th>{Array.from({ length: diasVis }, (_, i) => <th key={i}>{ABREV[i]}</th>)}</tr></thead>
            <tbody>
              {aulas.map((a) => (
                <tr key={a}>
                  <td><b>{a}ª</b>{tempoDe(a) && <small className="muted" style={{ display: 'block' }}>{hm(tempoDe(a)!.inicio)}–{hm(tempoDe(a)!.fim)}</small>}</td>
                  {Array.from({ length: diasVis }, (_, i) => { const v = mapa.get(`${i + 1}-${a}`); return <td key={i}>{v ? nomeDisc.get(v.disciplina_id) : ''}{v && quem.get(v.disciplina_id) && <small className="muted" style={{ display: 'block' }}>{quem.get(v.disciplina_id)}</small>}</td>; })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {copiar && <CopiarGrade g={g} onClose={() => setCopiar(false)} onOk={(n) => { setCopiar(false); flash.ok('Grade copiada.'); onSalvo(n); setNova(false); setVersao(n.vigente_desde || ''); }} />}
    </>
  );
}

function CopiarGrade({ g, onClose, onOk }: { g: Grade; onClose: () => void; onOk: (g: Grade) => void }) {
  const [turmas, setTurmas] = useState<{ id: number; serie: string; nome: string; turno: string }[]>([]);
  const [de, setDe] = useState('');
  const [vig, setVig] = useState(g.turma.data_inicio || `${g.turma.ano}-01-01`);
  const [erro, setErro] = useState('');
  useEffect(() => { api.get(`/cadastros/turmas${qs({ ano: g.turma.ano })}`).then((l) => setTurmas(l.filter((t: { id: number }) => t.id !== g.turma.id))).catch((e) => setErro(e.message)); }, [g.turma.ano, g.turma.id]);
  async function copiar() { try { onOk(await api.put<Grade>(`/calendario/turmas/${g.turma.id}/grade`, { copiar_de: Number(de), vigente_desde: vig })); } catch (e) { setErro(e instanceof Error ? e.message : String(e)); } }
  return (
    <Modal title="Copiar grade de outra turma" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={!de} onClick={() => void copiar()}>Copiar</button></>}>
      <Alert>{erro}</Alert>
      <div className="field"><label htmlFor="cg-de">Turma de origem ({g.turma.ano})</label><select id="cg-de" className="input" value={de} onChange={(e) => setDe(e.target.value)}><option value="">Escolha…</option>{turmas.map((t) => <option key={t.id} value={t.id}>{t.serie} {t.nome} · {t.turno}</option>)}</select></div>
      <div className="field"><label htmlFor="cg-vig">Vigente desde</label><input id="cg-vig" className="input" type="date" value={vig} onChange={(e) => setVig(e.target.value)} /></div>
      <p className="muted">Copia a grade atual da turma escolhida (só as aulas; os professores são os desta turma). Se já houver uma versão com a mesma data, ela é substituída.</p>
    </Modal>
  );
}

interface Previstas { semCalendario: boolean; temGrade: boolean; calendario?: { descricao: string }; periodo: { inicio: string; fim: string }; dias: { data: string; legenda: string; letivo: boolean; grade: { aula: number; disciplina: string }[]; previstas: number }[]; ajustes: { id: number; data: string; aula: number | null; tipo: string; disciplina: string | null; motivo: string | null }[]; total: { disciplina_id: number; disciplina: string; previstas: number }[] }
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function AulasPrevistas({ g, manut, flash, conf }: { g: Grade; manut: boolean; flash: ReturnType<typeof useFlash>; conf: ReturnType<typeof useConfirmar> }) {
  const mesAtual = hoje().slice(0, 4) === String(g.turma.ano) ? hoje().slice(0, 7) : `${g.turma.ano}-02`;
  const [mes, setMes] = useState(mesAtual);
  const [disc, setDisc] = useState('');
  const [p, setP] = useState<Previstas | null>(null);
  const [ajuste, setAjuste] = useState<{ tipo: 'cancelada' | 'extra'; data: string } | null>(null);
  const carregar = () => api.get<Previstas>(`/calendario/turmas/${g.turma.id}/aulas-previstas${qs({ mes, disciplina: disc })}`).then(setP).catch(flash.erro);
  useEffect(() => { void carregar(); }, [mes, disc]); // eslint-disable-line react-hooks/exhaustive-deps
  async function remover(id: number) {
    if (!(await conf.pedir({ titulo: 'Desfazer ajuste', texto: 'Remover este ajuste? As aulas previstas voltam a seguir o calendário e a grade.', confirmar: 'Remover' }))) return;
    try { await api.del(`/calendario/turmas/${g.turma.id}/ajustes/${id}`); void carregar(); } catch (e) { flash.erro(e); }
  }
  const dow = (iso: string) => ABREV[(new Date(`${iso}T12:00:00`).getDay() + 6) % 7];
  const ajustesDe = (d: string) => (p?.ajustes || []).filter((a) => a.data === d);
  const totalMes = (p?.total || []).reduce((s, t) => s + t.previstas, 0);
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>Só leitura: as previstas são calculadas na hora (dias letivos do calendário × grade da turma). Para um dia sem aula ou uma reposição, use “Cancelar aula” ou “Aula extra”; feriados e recessos se lançam no Calendário Escolar.</p>
      <div className="toolbar">
        <label className="switch">Mês
          <select className="input" style={{ marginLeft: 6 }} value={mes} onChange={(e) => setMes(e.target.value)}>
            {MESES.map((m, i) => { const v = `${g.turma.ano}-${String(i + 1).padStart(2, '0')}`; return <option key={v} value={v}>{m}/{g.turma.ano}</option>; })}
          </select>
        </label>
        <label className="switch">Disciplina
          <select className="input" style={{ marginLeft: 6 }} value={disc} onChange={(e) => setDisc(e.target.value)}>
            <option value="">Todas</option>{g.disciplinas.filter((d) => d.na_turma).map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
          </select>
        </label>
        {manut && <button className="btn" onClick={() => setAjuste({ tipo: 'extra', data: '' })}>Aula extra</button>}
      </div>
      {p?.semCalendario && <Alert kind="info">Turma sem calendário: cadastre o calendário do ano (padrão) ou escolha um na turma.</Alert>}
      {p && !p.semCalendario && (
        <>
          {!p.temGrade && <Alert kind="info">A turma não tem grade de aulas: as previstas saem da matriz (aulas por semana ÷ dias das aulas).</Alert>}
          <div className="cal-resumo"><b>{totalMes} aula(s) previstas no mês</b>{p.total.map((t) => <span key={t.disciplina_id}>{t.disciplina}: {t.previstas}</span>)}</div>
          {p.dias.map((d) => (
            <div key={d.data} className={`prev-dia${d.letivo ? '' : ' nl'}`}>
              <span>{dow(d.data)} {br(d.data)} {d.legenda !== 'L' && <small className="badge">{d.legenda}</small>}</span>
              <span className="aulas">
                {d.letivo && d.grade.map((a) => <span key={a.aula}>{a.aula}ª {a.disciplina}</span>)}
                {ajustesDe(d.data).map((a) => <span key={`a${a.id}`} style={{ background: a.tipo === 'extra' ? '#dcf3e6' : '#fde2df' }}>{a.tipo === 'extra' ? 'Extra' : 'Cancelada'}{a.disciplina ? `: ${a.disciplina}` : ' (dia todo)'}{a.aula ? ` · ${a.aula}ª` : ''}{a.motivo ? ` · ${a.motivo}` : ''}{manut && <button className="lk" style={{ marginLeft: 6 }} aria-label="Desfazer ajuste" onClick={() => void remover(a.id)}>×</button>}</span>)}
              </span>
              <span>{d.letivo ? <><b>{d.previstas}</b> {manut && <button className="lk" onClick={() => setAjuste({ tipo: 'cancelada', data: d.data })}>Cancelar aula</button>}</> : <small>não letivo</small>}</span>
            </div>
          ))}
        </>
      )}
      {ajuste && <AjusteModal g={g} tipo={ajuste.tipo} data={ajuste.data} onClose={() => setAjuste(null)} onOk={() => { setAjuste(null); flash.ok('Ajuste registrado.'); void carregar(); }} />}
    </div>
  );
}

function AjusteModal({ g, tipo, data, onClose, onOk }: { g: Grade; tipo: 'cancelada' | 'extra'; data: string; onClose: () => void; onOk: () => void }) {
  const [f, setF] = useState({ data, disciplina_id: '', aula: '', motivo: '' });
  const [erro, setErro] = useState('');
  async function gravar() { try { await api.post(`/calendario/turmas/${g.turma.id}/ajustes`, { tipo, ...f }); onOk(); } catch (e) { setErro(e instanceof Error ? e.message : String(e)); } }
  return (
    <Modal title={tipo === 'extra' ? 'Aula extra (reposição)' : `Cancelar aula de ${br(data)}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Voltar</button><button className="btn btn-primary" disabled={!f.data || (tipo === 'extra' && !f.disciplina_id)} onClick={() => void gravar()}>Registrar</button></>}>
      <Alert>{erro}</Alert>
      <div className="grid">
        {tipo === 'extra' && <div className="field span-2"><label htmlFor="aj-d">Data</label><input id="aj-d" className="input" type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></div>}
        <div className="field span-2"><label htmlFor="aj-disc">Disciplina</label>
          <select id="aj-disc" className="input" value={f.disciplina_id} onChange={(e) => setF({ ...f, disciplina_id: e.target.value })}>
            <option value="">{tipo === 'extra' ? 'Escolha…' : 'Todas (dia todo da turma)'}</option>{g.disciplinas.filter((d) => d.na_turma).map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="aj-aula">Aula (opcional)</label><input id="aj-aula" className="input" inputMode="numeric" placeholder="Todas" value={f.aula} onChange={(e) => setF({ ...f, aula: e.target.value.replace(/\D/g, '') })} /></div>
        <div className="field span-4"><label htmlFor="aj-mot">Motivo</label><input id="aj-mot" className="input" maxLength={200} value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} /></div>
      </div>
      <p className="muted" style={{ fontSize: 12.5 }}>{tipo === 'extra' ? 'Soma 1 aula prevista nesse dia para a disciplina (ex.: reposição num sábado).' : 'Tira as aulas da grade nesse dia: de uma disciplina, de uma aula específica ou do dia todo.'}</p>
    </Modal>
  );
}

interface Comp { disciplina_id: number; disciplina?: string; carga_horaria: number | null; aulas_semana: number | null; tipo: string }
function Componentes({ g, manut, flash }: { g: Grade; manut: boolean; flash: ReturnType<typeof useFlash> }) {
  const [d, setD] = useState<{ matriz: Comp[]; componentes: Comp[] } | null>(null);
  const [linhas, setLinhas] = useState<{ disciplina_id: string; carga_horaria: string; aulas_semana: string; tipo: string }[]>([]);
  const carregar = () => api.get(`/cadastros/turmas/${g.turma.id}/componentes`).then((r) => { setD(r); setLinhas(r.componentes.map((c: Comp) => ({ disciplina_id: String(c.disciplina_id), carga_horaria: c.carga_horaria == null ? '' : String(c.carga_horaria), aulas_semana: c.aulas_semana == null ? '' : String(c.aulas_semana), tipo: c.tipo }))); }).catch(flash.erro);
  useEffect(() => { void carregar(); }, [g.turma.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function salvar() { try { await api.put(`/cadastros/turmas/${g.turma.id}/componentes`, { componentes: linhas.filter((l) => l.disciplina_id) }); flash.ok('C.H. da turma salva.'); void carregar(); } catch (e) { flash.erro(e); } }
  const up = (i: number, k: string, v: string) => setLinhas((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  if (!d) return null;
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>A meta de C.H. (em hora-aula) vem da matriz da série. Lance aqui só o que é diferente nesta turma (ex.: turma Integral) ou uma disciplina extra. A C.H. da turma prevalece sobre a da série.</p>
      <h3 style={{ fontSize: 15, margin: '6px 0' }}>Matriz da série {g.turma.serie} ({g.turma.ano})</h3>
      {!d.matriz.length ? <p className="muted">Sem matriz para esta série no ano.</p> : (
        <table className="cal-tab" style={{ maxWidth: 640 }}>
          <thead><tr><th>Disciplina</th><th className="ch-n">C.H. anual</th><th className="ch-n">Aulas/semana</th></tr></thead>
          <tbody>{d.matriz.map((m) => <tr key={m.disciplina_id}><td>{m.disciplina}</td><td className="ch-n">{m.carga_horaria ?? '—'}</td><td className="ch-n">{m.aulas_semana ?? '—'}</td></tr>)}</tbody>
        </table>
      )}
      <h3 style={{ fontSize: 15, margin: '16px 0 6px' }}>Diferenças desta turma</h3>
      {!linhas.length && <p className="muted">Nenhuma: a turma segue a matriz da série.</p>}
      {linhas.length > 0 && (
        <table className="cal-tab" style={{ maxWidth: 760 }}>
          <thead><tr><th>Disciplina</th><th>C.H. anual</th><th>Aulas/semana</th><th>Tipo</th>{manut && <th />}</tr></thead>
          <tbody>
            {linhas.map((l, i) => (
              <tr key={i}>
                <td><select className="input" aria-label="Disciplina" disabled={!manut} value={l.disciplina_id} onChange={(e) => up(i, 'disciplina_id', e.target.value)}><option value="">Escolha…</option>{g.disciplinas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></td>
                <td><input className="input" style={{ width: 90 }} inputMode="numeric" aria-label="C.H. anual" disabled={!manut} value={l.carga_horaria} onChange={(e) => up(i, 'carga_horaria', e.target.value.replace(/\D/g, ''))} /></td>
                <td><input className="input" style={{ width: 80 }} inputMode="numeric" aria-label="Aulas por semana" disabled={!manut} value={l.aulas_semana} onChange={(e) => up(i, 'aulas_semana', e.target.value.replace(/\D/g, ''))} /></td>
                <td><select className="input" aria-label="Tipo" disabled={!manut} value={l.tipo} onChange={(e) => up(i, 'tipo', e.target.value)}><option value="curricular">Curricular</option><option value="extra">Extra</option></select></td>
                {manut && <td><button className="lk" onClick={() => setLinhas((x) => x.filter((_, j) => j !== i))}>Remover</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {manut && <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><button className="btn" onClick={() => setLinhas((l) => [...l, { disciplina_id: '', carga_horaria: '', aulas_semana: '', tipo: 'curricular' }])}>Adicionar diferença</button><button className="btn btn-primary" onClick={() => void salvar()}>Salvar</button></div>}
    </div>
  );
}
