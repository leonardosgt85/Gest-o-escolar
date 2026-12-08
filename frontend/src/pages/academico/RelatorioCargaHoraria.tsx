import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../../api';
import Icon from '../../components/Icon';
import { Alert, Crumbs, useFlash } from '../../components/ui';
import './calendario.css';

interface Linha { disciplina_id: number; disciplina: string; origem: string | null; meta: number | null; previstas: number; dadas: number; projecao: number; saldo_previsto: number | null; saldo: number | null; situacao: string; horas_previstas: number; horas_dadas: number }
interface TurmaCH { turma: { id: number; serie: string; nome: string; turno: string; minutos_hora_aula: number }; calendario: { descricao: string } | null; semCalendario: boolean; temGrade: boolean; periodo: { inicio: string; fim: string }; linhas: Linha[] }
interface Resp { ano: number; bimestre: number | null; tolerancia: number; turmas: TurmaCH[]; professores: { id: number; nome_completo: string }[]; soProf: boolean }
const SIT: Record<string, string> = { deficit: 'Déficit', excesso: 'Excesso', ok: 'OK', sem_meta: 'Sem meta' };
const br = (iso?: string | null) => (iso ? iso.split('-').reverse().join('/') : '');
const n = (v: number | null) => (v === null || v === undefined ? '—' : String(v).replace('.', ','));
const anoAtual = new Date().getFullYear();

export default function RelatorioCargaHoraria() {
  const flash = useFlash();
  const [f, setF] = useState({ ano: String(anoAtual), bimestre: '', serie: '', turma: '', professor: '' });
  const [d, setD] = useState<Resp | null>(null);
  const [todas, setTodas] = useState<TurmaCH[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [gerando, setGerando] = useState(false);
  useEffect(() => {
    setCarregando(true);
    api.get<Resp>(`/relatorios/carga-horaria${qs({ ano: f.ano, bimestre: f.bimestre, serie: f.serie, turma: f.turma, professor: f.professor })}`)
      .then((r) => { setD(r); if (!f.turma && !f.serie) setTodas(r.turmas); }).catch(flash.erro).finally(() => setCarregando(false));
  }, [f]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => [...new Set(todas.map((t) => t.turma.serie))], [todas]);
  const turmasOp = todas.filter((t) => !f.serie || t.turma.serie === f.serie);
  const resumo = useMemo(() => { const c: Record<string, number> = {}; for (const t of d?.turmas || []) for (const l of t.linhas) c[l.situacao] = (c[l.situacao] || 0) + 1; return c; }, [d]);

  async function pdf() {
    setGerando(true);
    try {
      const res = await fetch(`/api/relatorios/carga-horaria/pdf${qs({ ano: f.ano, bimestre: f.bimestre, serie: f.serie, turma: f.turma, professor: f.professor })}`, { credentials: 'include' });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || 'Não foi possível gerar o PDF.'); }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noreferrer'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { flash.erro(e); } finally { setGerando(false); }
  }
  const comLinhas = (d?.turmas || []).filter((t) => t.linhas.length);
  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Pedagógico', to: '/pedagogico' }, { label: 'Relatórios', to: '/academico/relatorios' }, { label: 'Carga horária' }]} />
          <h1>Carga horária</h1>
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <label className="switch">Ano <input className="input" style={{ width: 90, marginLeft: 6 }} type="number" min={2000} max={2100} value={f.ano} onChange={(e) => setF({ ...f, ano: e.target.value, turma: '', serie: '' })} /></label>
          <label className="switch">Período
            <select className="input" style={{ marginLeft: 6 }} value={f.bimestre} onChange={(e) => setF({ ...f, bimestre: e.target.value })}>
              <option value="">Ano todo</option>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>{b}º bimestre</option>)}
            </select>
          </label>
          <label className="switch">Série
            <select className="input" style={{ marginLeft: 6 }} value={f.serie} onChange={(e) => setF({ ...f, serie: e.target.value, turma: '' })}>
              <option value="">Todas</option>{series.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label className="switch">Turma
            <select className="input" style={{ marginLeft: 6, maxWidth: 240 }} value={f.turma} onChange={(e) => setF({ ...f, turma: e.target.value })}>
              <option value="">Todas</option>{turmasOp.map((t) => <option key={t.turma.id} value={t.turma.id}>{t.turma.serie} {t.turma.nome} · {t.turma.turno}</option>)}
            </select>
          </label>
          {d && !d.soProf && (
            <label className="switch">Professor
              <select className="input" style={{ marginLeft: 6, maxWidth: 220 }} value={f.professor} onChange={(e) => setF({ ...f, professor: e.target.value })}>
                <option value="">Todos</option>{d.professores.map((p) => <option key={p.id} value={p.id}>{p.nome_completo}</option>)}
              </select>
            </label>
          )}
          <div className="spacer" />
          <button className="btn btn-primary" disabled={gerando || !comLinhas.length} onClick={() => void pdf()}><Icon name="fileDown" size={16} /> {gerando ? 'Gerando…' : 'PDF'}</button>
        </div>
      </div>
      {d?.soProf && <Alert kind="info">Mostrando só as suas disciplinas.</Alert>}
      {d && <p className="muted" style={{ margin: '0 0 10px' }}>C.H. em hora-aula. <b>Projeção</b> = aulas dadas + previstas a partir de amanhã. Abaixo da meta = déficit; mais de {d.tolerancia}% acima = excesso. {Object.keys(resumo).length > 0 && <>Neste filtro: {Object.entries(resumo).map(([k, v]) => <span key={k} className={`ch-sit ${k}`} style={{ marginLeft: 6 }}>{SIT[k]} {v}</span>)}</>}</p>}
      {carregando && <p className="muted">Calculando…</p>}
      {!carregando && d && !comLinhas.length && <p className="muted">Nenhuma turma com disciplinas na matriz para esses filtros.</p>}
      {comLinhas.map((t) => (
        <div key={t.turma.id} className="card">
          <h2 style={{ margin: '0 0 4px', fontSize: 17 }}>{t.turma.serie} {t.turma.nome} · {t.turma.turno}</h2>
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
            {t.semCalendario ? 'Turma sem calendário: as previstas não foram calculadas.' : <>{t.calendario?.descricao} · {br(t.periodo.inicio)} a {br(t.periodo.fim)} · hora-aula de {t.turma.minutos_hora_aula} min{!t.temGrade && ' · sem grade (previstas pela matriz)'}</>}
          </div>
          <div className="rd-scroll">
            <table className="cal-tab">
              <thead><tr><th>Disciplina</th><th className="ch-n">Meta</th><th className="ch-n">Previstas</th><th className="ch-n">Dadas</th><th className="ch-n">Projeção</th><th className="ch-n">Saldo</th><th>Situação</th><th className="ch-n" title="Horas-relógio, só informativo">Horas prev.</th><th className="ch-n">Horas dadas</th></tr></thead>
              <tbody>
                {t.linhas.map((l) => (
                  <tr key={l.disciplina_id}>
                    <td>{l.disciplina}{l.origem === 'turma' && <small className="muted" title="C.H. própria da turma"> *</small>}</td>
                    <td className="ch-n">{n(l.meta)}</td><td className="ch-n">{n(l.previstas)}</td><td className="ch-n">{n(l.dadas)}</td><td className="ch-n">{n(l.projecao)}</td>
                    <td className="ch-n" style={{ color: (l.saldo ?? 0) < 0 ? '#9b1c14' : undefined }}>{n(l.saldo)}</td>
                    <td><span className={`ch-sit ${l.situacao}`}>{SIT[l.situacao] || l.situacao}</span></td>
                    <td className="ch-n">{n(l.horas_previstas)}</td><td className="ch-n">{n(l.horas_dadas)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </>
  );
}
