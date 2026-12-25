import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { Alert, Crumbs, Tabs, useConfirmar, useFlash } from '../../components/ui';
import './calendario.css';

interface Aluno { id: number; nome_completo: string }
interface CalInfo { semCalendario: boolean; aviso?: string; calendario?: { descricao: string }; periodo?: { inicio: string; fim: string }; bloquearNaoLetivo: boolean; naoLetivos?: { data: string; legenda: string }[]; diasGrade?: number[] | null; fases?: { numero: number; inicio: string; fim: string | null }[]; ch?: { dadas: number; previstas: number; meta: number | null; situacao: string } }
interface DiaCal { bimestre: number; letivo: boolean | null; legenda?: string | null; avisos: string[]; bloqueio: string | null; semCalendario: boolean }
interface Info { turma: { id: number; serie: string; nome: string; turno: string; ano: number }; disciplina: { id: number; nome: string }; podeLancar: boolean; substituto?: { data: string; acesso_ate: string; titular: string | null }[]; diasAula: number[]; alunos: Aluno[]; calendario?: CalInfo }
interface LinhaResumo { aluno_id: number; nome: string; presenca: Record<string, string>; faltas: number; notas: Record<string, number>; media: number | null; dispensado: boolean }
interface Avaliacao { id: number; sigla: string; nome: string; tipo: string; valor_min: number; valor_max: number }
interface Resumo { dias: { data: string; aulas: number; conteudo: string | null }[]; linhas: LinhaResumo[]; podeLancar: boolean; avaliacoes: Avaliacao[]; esquema: { descricao: string; formula: string; regra: string }; media: number; notaDispensa: number; mediaClasse: number | null }

const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
const somaDias = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const dm = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
const bimPorMes = (iso: string) => { const m = Number(iso.slice(5, 7)); return m <= 4 ? 1 : m <= 7 ? 2 : m <= 9 ? 3 : 4; };
const bimPadrao = () => bimPorMes(hoje());
// bimestre de uma data pelas fases do calendário (a mesma regra do servidor); sem fases, pelo mês
const bimDaData = (iso: string, fases?: { numero: number; inicio: string; fim: string | null }[]) => {
  if (!fases?.length) return bimPorMes(iso);
  const f = fases.find((x) => iso >= x.inicio && (!x.fim || iso <= x.fim));
  if (f) return f.numero;
  return iso < fases[0].inicio ? fases[0].numero : fases[fases.length - 1].numero;
};
const SEM_CURTO = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const fmt = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
// nota da avaliação exibida truncada em 1 casa (o banco guarda o valor completo, ex.: 7,78 → 7,7), como no SAE
const fmtNota = (v: number | null | undefined) => (v === null || v === undefined ? '' : fmt(Math.trunc(v * 10 + 1e-9) / 10));
const numNota = (x: string) => { const t = x.trim().replace(',', '.'); return t === '' ? null : Number(t); };
// fora do mínimo/máximo da avaliação (o valor de dispensa, 999, é aceito)
const notaInvalida = (x: string, a?: Avaliacao, disp = 999) => { const n = numNota(x); return n !== null && !(Number.isFinite(n) && (n === disp || (n >= (a?.valor_min ?? 0) && n <= (a?.valor_max ?? 10)))); };
const NOMES_DIA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const ROT_DIA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export default function DiarioTurma() {
  const { turmaId, did } = useParams();
  const nav = useNavigate();
  const flash = useFlash();
  const conf = useConfirmar();
  const [sp] = useSearchParams();
  const base = `/diario/${turmaId}/${did}`;
  const [info, setInfo] = useState<Info | null>(null);
  const [aba, setAba] = useState(0);
  const [bim, setBim] = useState(bimPadrao());
  const [data, setData] = useState(hoje());
  const [aulas, setAulas] = useState(1);
  const [conteudo, setConteudo] = useState('');
  const [faltas, setFaltas] = useState<Set<number>>(new Set());
  const [existe, setExiste] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [notas, setNotas] = useState<Record<number, Record<number, string>>>({});
  const [notasOrig, setNotasOrig] = useState<Record<number, Record<number, string>>>({});
  const [sujoNotas, setSujoNotas] = useState(false);
  const [diaCal, setDiaCal] = useState<DiaCal | null>(null);

  // a chamada só vale dentro do ano letivo da turma e nunca no futuro
  const anoT = info?.turma.ano;
  const per = info?.calendario?.periodo;
  const minD = per ? per.inicio : anoT ? `${anoT}-01-01` : '';
  const fimAno = per ? per.fim : `${anoT}-12-31`;
  const maxD = anoT ? (fimAno < hoje() ? fimAno : hoje()) : hoje();
  const cal = info?.calendario;
  const naoLetivos = useMemo(() => new Map((cal?.naoLetivos || []).map((d) => [d.data, d.legenda])), [cal]);
  const bloqueado = (d: string) => !!cal && !cal.semCalendario && cal.bloquearNaoLetivo && naoLetivos.has(d);
  const naoComecou = !!anoT && minD > hoje();
  useEffect(() => {
    api.get<Info>(base).then((i) => {
      setInfo(i);
      const p = i.calendario?.periodo;
      const ini = p ? p.inicio : `${i.turma.ano}-01-01`;
      const fim = p ? p.fim : `${i.turma.ano}-12-31`;
      const max = fim < hoje() ? fim : hoje();
      // começa no último dia letivo até hoje (pula feriado/fim de semana quando bloqueado)
      const nl = new Set((i.calendario?.naoLetivos || []).map((d) => d.data));
      let d0 = max;
      if (i.calendario && !i.calendario.semCalendario && i.calendario.bloquearNaoLetivo) for (let k = 0; k < 40 && nl.has(d0) && d0 > ini; k++) d0 = somaDias(d0, -1);
      // substituto: só existe o dia dele
      const subs = i.substituto || [];
      if (subs.length && !i.podeLancar) { const meu = subs.find((x) => x.data === sp.get('dia')) || subs[subs.length - 1]; setData(meu.data); setBim(bimDaData(meu.data, i.calendario?.fases)); return; }
      // ao abrir um diário começa sempre em hoje (ou no último dia letivo até hoje); não herda a data do diário anterior
      setData(d0);
      setBim(bimDaData(max, i.calendario?.fases));
    }).catch(flash.erro);
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (sujo || sujoNotas) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [sujo, sujoNotas]);

  const carregarDia = useCallback(async (d: string) => {
    try {
      const r = await api.get<{ registro: { aulas: number; bimestre: number; conteudo: string | null } | null; faltas: number[]; calendario?: DiaCal }>(`${base}/dia?data=${d}`);
      setExiste(!!r.registro); setAulas(r.registro?.aulas ?? 1); setConteudo(r.registro?.conteudo ?? ''); setFaltas(new Set(r.faltas)); setSujo(false);
      setDiaCal(r.calendario || null);
      // o bimestre da chamada vem do calendário (fases); não se escolhe à mão
      setBim(r.calendario?.bimestre ?? r.registro?.bimestre ?? bimPorMes(d));
    } catch (e) { flash.erro(e); }
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (info && !naoComecou && data >= minD && data <= maxD) void carregarDia(data); }, [data, carregarDia, info, naoComecou, minD, maxD]);

  const carregarResumo = useCallback(async () => {
    try {
      const r = await api.get<Resumo>(`${base}/resumo?bimestre=${bim}`);
      setResumo(r);
      const mapa = Object.fromEntries(r.linhas.map((l) => [l.aluno_id, Object.fromEntries(r.avaliacoes.map((a) => [a.id, fmtNota(l.notas[a.id])]))]));
      setNotas(mapa); setNotasOrig(mapa);
      setSujoNotas(false);
    } catch (e) { flash.erro(e); }
  }, [base, bim]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (aba > 0) void carregarResumo(); }, [aba, bim, carregarResumo]);

  // setas: pula os dias não letivos quando o lançamento neles é bloqueado
  const passo = (n: number) => { let d = somaDias(data, n); for (let k = 0; k < 60 && bloqueado(d) && d >= minD && d <= maxD; k++) d = somaDias(d, n); return d; };
  const trocarData = async (d: string) => {
    if (!d || d > maxD || d < minD) return;
    if (sujo && !(await conf.pedir({ titulo: 'Marcações não salvas', texto: 'Há marcações não salvas nesta chamada. Descartar e mudar de data?', confirmar: 'Descartar e mudar', cancelar: 'Continuar aqui', perigo: true }))) return;
    setData(d);
  };
  // chamada ou notas digitadas e não salvas: pergunta antes de trocar de aba, de bimestre ou sair da tela
  const pendente = aba === 0 && sujo ? 'Há marcações não salvas nesta chamada.' : aba === 1 && sujoNotas ? 'Há notas digitadas e não salvas.' : '';
  const podeSair = async () => !pendente || conf.pedir({ titulo: 'Alterações não salvas', texto: `${pendente} Sair mesmo assim?`, confirmar: 'Sair sem salvar', cancelar: 'Ficar', perigo: true });
  const trocarAba = async (i: number) => { if (i !== aba && (await podeSair())) setAba(i); };
  const trocarBim = async (b: number) => { if (await podeSair()) setBim(b); };
  const sair = async (para: string) => { if (await podeSair()) nav(para); };
  const sairRef = useRef(sair); sairRef.current = sair;
  useEffect(() => {
    if (!pendente) return undefined;
    // links do sistema (menu, migalhas)
    const clique = (e: MouseEvent) => {
      const a = (e.target as HTMLElement)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      e.preventDefault(); e.stopPropagation(); void sairRef.current(url.pathname + url.search);
    };
    document.addEventListener('click', clique, true);
    return () => document.removeEventListener('click', clique, true);
  }, [pendente]);
  // aviso (não bloqueia): sábado/domingo ou dia fora dos "dias das aulas" da matriz
  const avisoData = (() => {
    if (!info || !data) return '';
    if (cal && !cal.semCalendario) return diaCal && !diaCal.bloqueio ? diaCal.avisos.join(' ') : '';
    const dow = new Date(`${data}T12:00:00`).getDay();
    const dias = info.diasAula || [];
    if (dias.length && !dias.includes(dow)) return `${dm(data)} cai em ${NOMES_DIA[dow]}, que não está nos dias de aula desta disciplina (${dias.map((n) => ROT_DIA[n]).join(', ')}). Confira a data antes de salvar.`;
    if (!dias.length && (dow === 0 || dow === 6)) return `${dm(data)} cai em ${NOMES_DIA[dow]}. Confira a data antes de salvar.`;
    return '';
  })();
  async function excluirChamada() {
    if (!(await conf.pedir({ titulo: 'Excluir chamada', texto: <>Excluir a chamada de <b>{dm(data)}</b>? As presenças e faltas desse dia ({faltas.size} falta(s) lançada(s)) serão apagadas e deixam de contar no resumo.</>, confirmar: 'Excluir chamada', perigo: true }))) return;
    try { await api.del(`${base}/dia?data=${data}`); flash.ok(`Chamada de ${dm(data)} excluída.`); await carregarDia(data); } catch (e) { flash.erro(e); }
  }
  const alternar = (id: number, falta: boolean) => { setFaltas((s) => { const n = new Set(s); if (falta) n.add(id); else n.delete(id); return n; }); setSujo(true); };
  const subs = info && !info.podeLancar ? info.substituto || [] : [];
  const sub = subs.find((x) => x.data === data);
  const podeLancar = !!info?.podeLancar || !!sub;

  async function salvarChamada() {
    setSalvando(true);
    try {
      const r = await api.put<{ faltas: number; presentes: number; bimestre: number }>(`${base}/dia`, { data, aulas, conteudo, faltas: [...faltas] });
      setExiste(true); setSujo(false); setBim(r.bimestre);
      flash.ok(`Chamada de ${dm(data)} salva (${r.bimestre}º bimestre): ${r.presentes} presente(s), ${r.faltas} falta(s).`);
      if (info) api.get<Info>(base).then((i) => setInfo((x) => (x ? { ...x, calendario: i.calendario } : i))).catch(() => {});
    } catch (e) { flash.erro(e); } finally { setSalvando(false); }
  }
  async function salvarNotas() {
    setSalvando(true);
    try {
      // envia só as notas alteradas (como o SAE)
      const alteradas = Object.entries(notas).map(([id, n]) => ({ aluno_id: Number(id), valores: Object.fromEntries(Object.entries(n).filter(([k, v]) => v !== (notasOrig[Number(id)]?.[Number(k)] ?? ''))) })).filter((x) => Object.keys(x.valores).length);
      if (!alteradas.length) { flash.ok('Nenhuma nota alterada.'); return; }
      await api.put(`${base}/notas`, { bimestre: bim, notas: alteradas });
      flash.ok('Provas salvas.'); void carregarResumo();
    } catch (e) { flash.erro(e); } finally { setSalvando(false); }
  }

  const alunos = info?.alunos || [];
  const titulo = info ? `${info.turma.serie} ${info.turma.nome} — ${info.disciplina.nome}` : 'Diário';
  const presentes = alunos.length - faltas.size;
  const avs = resumo?.avaliacoes || [];
  const disp = resumo?.notaDispensa ?? 999;
  const corte = resumo?.media ?? 6;
  const notasInvalidas = Object.values(notas).reduce((t, n) => t + avs.filter((a) => notaInvalida(n[a.id] ?? '', a, disp)).length, 0);
  const linhaAlterada = (id: number) => avs.some((a) => (notas[id]?.[a.id] ?? '') !== (notasOrig[id]?.[a.id] ?? ''));
  const tabs = useMemo(() => (subs.length ? ['Chamada'] : ['Chamada', 'Provas', 'Resumo']), [subs.length]);

  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Pedagógico', to: '/pedagogico' }, { label: 'Diário de Classe', to: '/academico/diario' }, { label: titulo }]} />
          <h1>{titulo}</h1>
          {info && <div className="muted">{info.turma.turno} · {info.turma.ano} · {alunos.length} aluno(s){cal?.ch && <> · Aulas dadas: <b>{cal.ch.dadas}</b> de <b>{cal.ch.previstas}</b> previstas{cal.ch.meta != null && cal.ch.meta > 0 ? <> (meta {cal.ch.meta})</> : null}</>}</div>}
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {conf.dialog}
      {info && alunos.length === 0 && <Alert kind="info">Esta turma ainda não tem alunos. Em Estrutura da escola › Turmas e ano letivo use “Enturmar alunos”.</Alert>}
      {info && !podeLancar && <Alert kind="info">Somente consulta: você não lança nesta turma.</Alert>}
      {sub && <Alert kind="info">Você substitui {sub.titular || 'o professor'} em {dm(sub.data)}. Só a chamada desse dia fica aberta, até {dm(sub.acesso_ate)}.</Alert>}
      {cal?.semCalendario && <Alert kind="info">{cal.aviso || 'Turma sem calendário.'}</Alert>}

      <div className="dia-barra">
        <Tabs tabs={tabs} active={aba} onChange={(i) => void trocarAba(i)} />
        {aba === 0 ? <span className="dia-bim" title="Pelas fases do calendário escolar">Bimestre <b style={{ marginLeft: 6 }}>{bim}º</b></span> : (
          <label className="dia-bim">Bimestre
            <select className="input" value={bim} onChange={(e) => void trocarBim(Number(e.target.value))}>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>{b}º</option>)}</select>
          </label>
        )}
      </div>

      {naoComecou && <Alert kind="info">O ano letivo {anoT} ainda não começou: a chamada abre a partir de 01/01/{anoT}. Antes disso só dá para consultar.</Alert>}
      {aba === 0 && info && !naoComecou && (
        <div className="card">
          <div className="dia-data">
            {subs.length ? subs.map((x) => <button key={x.data} type="button" className={`btn${x.data === data ? ' btn-primary' : ''}`} aria-pressed={x.data === data} onClick={() => { if (x.data !== data) void trocarData(x.data); }}>{dm(x.data)}</button>) : <>
            <button className="btn" aria-label="Dia anterior" onClick={() => void trocarData(passo(-1))}>‹</button>
            <input className="input" type="date" aria-label="Data da aula" min={minD} max={maxD} value={data} onChange={(e) => void trocarData(e.target.value)} />
            <button className="btn" aria-label="Próximo dia" disabled={data >= maxD} onClick={() => void trocarData(passo(1))}>›</button>
            {data !== maxD && <button className="btn btn-sm" onClick={() => void trocarData(maxD)}>{maxD === hoje() ? 'Hoje' : 'Último dia'}</button>}
            </>}
            <label className="dia-aulas">Aulas no dia
              <select className="input" disabled={!podeLancar} value={aulas} onChange={(e) => { setAulas(Number(e.target.value)); setSujo(true); }}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</select>
            </label>
          </div>
          {!subs.length && cal && !cal.semCalendario && <FaixaDias data={data} minD={minD} maxD={maxD} naoLetivos={naoLetivos} bloquear={cal.bloquearNaoLetivo} diasGrade={cal.diasGrade || null} onEscolher={(d) => void trocarData(d)} />}
          {diaCal?.bloqueio && <Alert>{diaCal.bloqueio}</Alert>}
          {avisoData && <Alert kind="info">{avisoData}</Alert>}
          <p className="muted" style={{ margin: '4px 0 10px' }}>{existe ? 'Chamada já lançada neste dia; você pode corrigir.' : 'Todos começam presentes: toque em F só para quem faltou.'}</p>
          <div className="dia-resumo-chamada"><b>{presentes}</b> presente(s) · <b>{faltas.size}</b> falta(s){existe && podeLancar && <button type="button" className="lk" style={{ marginLeft: 12, color: '#8f241e' }} onClick={() => void excluirChamada()}>Excluir chamada deste dia</button>}</div>
          <ul className="chamada" aria-label="Alunos">
            {alunos.map((a, i) => {
              const f = faltas.has(a.id);
              return (
                <li key={a.id} className={f ? 'falta' : ''}>
                  <span className="n">{i + 1}</span>
                  <span className="nome">{a.nome_completo}</span>
                  <span className="pf" role="group" aria-label={`Presença de ${a.nome_completo}`}>
                    <button type="button" aria-pressed={!f} disabled={!podeLancar} onClick={() => alternar(a.id, false)}>P</button>
                    <button type="button" className="f" aria-pressed={f} disabled={!podeLancar} onClick={() => alternar(a.id, true)}>F</button>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="field" style={{ marginTop: 14 }}>
            <label htmlFor="cont">Conteúdo da aula (opcional)</label>
            <textarea id="cont" className="input" rows={2} maxLength={2000} disabled={!podeLancar} value={conteudo} onChange={(e) => { setConteudo(e.target.value); setSujo(true); }} />
          </div>
        </div>
      )}

      {aba === 1 && resumo && (
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>Provas do {bim}º bimestre · {resumo.esquema.descricao}. M. Geral = <b>{resumo.esquema.formula}</b>{resumo.esquema.regra ? ` (${resumo.esquema.regra})` : ''}, arredondada (recalculada ao salvar). Abaixo de {fmt(corte)} fica em vermelho. Use {disp} para dispensar o aluno.</p>
          {notasInvalidas > 0 && <Alert>{notasInvalidas} nota(s) fora do limite da avaliação (células em vermelho). Corrija para poder salvar.</Alert>}
          <div className="rd-scroll">
            <table className="rd-tab provas">
              <thead><tr><th style={{ textAlign: 'left' }}>Aluno</th>{avs.map((a) => <th key={a.id} title={`${a.sigla} · ${fmt(a.valor_min)} a ${fmt(a.valor_max)}`}>{a.nome}</th>)}<th>M. Geral</th></tr></thead>
              <tbody>
                {resumo.linhas.map((l) => {
                  const n = notas[l.aluno_id] || {};
                  const up = (id: number, v: string) => { setNotas((x) => ({ ...x, [l.aluno_id]: { ...n, [id]: v.replace(/[^\d,.]/g, '') } })); setSujoNotas(true); };
                  const alterada = linhaAlterada(l.aluno_id);
                  return (
                    <tr key={l.aluno_id}>
                      <td style={{ textAlign: 'left' }}>{l.nome}</td>
                      {avs.map((a) => { const v = n[a.id] ?? ''; const inv = notaInvalida(v, a, disp); return <td key={a.id}><input className="input nota" inputMode="decimal" aria-label={`${a.nome} de ${l.nome}`} aria-invalid={inv || undefined} title={inv ? `Nota de ${l.nome}: use um valor de ${fmt(a.valor_min)} a ${fmt(a.valor_max)}` : undefined} disabled={!podeLancar} value={v} onChange={(e) => up(a.id, e.target.value)} /></td>; })}
                      <td title={alterada ? 'Salve para recalcular' : undefined}>{alterada ? <span className="muted">—</span> : l.dispensado ? <span className="muted">Disp.</span> : <b style={{ color: l.media !== null && l.media < corte ? '#b3261e' : undefined }}>{fmt(l.media)}{l.media !== null && l.media < corte ? '*' : ''}</b>}</td>
                    </tr>
                  );
                })}
              </tbody>
              {resumo.mediaClasse !== null && <tfoot><tr><td style={{ textAlign: 'left' }}><b>M. Classe</b></td>{avs.map((a) => <td key={a.id} />)}<td><b>{fmt(resumo.mediaClasse)}</b></td></tr></tfoot>}
            </table>
          </div>
        </div>
      )}

      {aba === 2 && resumo && (
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>Diário do {bim}º bimestre, como no modelo de papel. P = presente, F = falta.</p>
          {resumo.dias.length === 0 && <p className="muted">Nenhuma chamada lançada neste bimestre.</p>}
          <div className="rd-scroll">
            <table className="rd-tab resumo">
              <thead><tr><th className="sticky">Aluno</th>{resumo.dias.map((d) => <th key={d.data} title={d.conteudo || ''}>{dm(d.data)}{d.aulas > 1 ? ` (${d.aulas})` : ''}</th>)}<th>Faltas</th>{avs.map((a) => <th key={a.id}>{a.nome}</th>)}<th>M. Geral</th></tr></thead>
              <tbody>
                {resumo.linhas.map((l, i) => (
                  <tr key={l.aluno_id}>
                    <td className="sticky" style={{ textAlign: 'left' }}>{i + 1}. {l.nome}</td>
                    {resumo.dias.map((d) => <td key={d.data} className={l.presenca[d.data] === 'F' ? 'f' : ''}>{l.presenca[d.data] || ''}</td>)}
                    <td><b>{l.faltas}</b></td>{avs.map((a) => <td key={a.id}>{fmtNota(l.notas[a.id])}</td>)}<td><b style={{ color: l.media !== null && l.media < corte ? '#b3261e' : undefined }}>{fmt(l.media)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="footer-bar">
        <button className="btn" onClick={() => void sair('/academico/diario')}>Voltar</button>
        <div className="spacer" />
        {aba === 0 && podeLancar && !naoComecou && <button className="btn btn-primary" disabled={salvando || alunos.length === 0 || !!diaCal?.bloqueio} onClick={() => void salvarChamada()}>{salvando ? 'Salvando…' : sujo ? 'Salvar chamada' : existe ? 'Salvar chamada' : 'Confirmar chamada'}</button>}
        {aba === 1 && podeLancar && <button className="btn btn-primary" disabled={salvando || !sujoNotas || notasInvalidas > 0} onClick={() => void salvarNotas()}>{salvando ? 'Salvando…' : 'Salvar provas'}</button>}
      </div>
    </>
  );
}

// Dias do mês da data escolhida: não letivos em cinza (bloqueados quando a escola bloqueia), dias da grade com borda.
function FaixaDias({ data, minD, maxD, naoLetivos, bloquear, diasGrade, onEscolher }: { data: string; minD: string; maxD: string; naoLetivos: Map<string, string>; bloquear: boolean; diasGrade: number[] | null; onEscolher: (d: string) => void }) {
  const [a, m] = [Number(data.slice(0, 4)), Number(data.slice(5, 7))];
  const n = new Date(a, m, 0).getDate();
  const dias = Array.from({ length: n }, (_, i) => `${a}-${String(m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`).filter((d) => d >= minD && d <= maxD);
  return (
    <div className="dia-faixa" role="group" aria-label="Dias do mês">
      {dias.map((d) => {
        const dow = new Date(`${d}T12:00:00`).getDay();
        const nl = naoLetivos.get(d);
        const grade = !nl && diasGrade?.includes(dow === 0 ? 7 : dow);
        return (
          <button key={d} type="button" className={`${nl ? 'nl' : ''}${grade ? ' grade' : ''}`} aria-current={d === data ? 'date' : undefined}
            disabled={!!nl && bloquear} title={nl ? `Não letivo (${nl})` : grade ? 'Dia com aula desta disciplina na grade' : 'Dia letivo'}
            aria-label={`${dm(d)}${nl ? ', não letivo' : ''}`} onClick={() => onEscolher(d)}>
            <small>{SEM_CURTO[dow]}</small>{Number(d.slice(8))}
          </button>
        );
      })}
    </div>
  );
}
