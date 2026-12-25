import { useEffect, useMemo, useRef, useState } from 'react';
import { api, qs } from '../../api';
import { Alert, Crumbs, useFlash } from '../../components/ui';

interface Linha { turma_id: number; serie: string; nome: string; turno: string; disciplina_id: number; disciplina: string }
interface Aluno { id: number; nome_completo: string; matricula: string | null; turma_id: number; serie: string; turma: string; turno: string }
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

// Diário de classe mensal em PDF (A4 paisagem): chamada do mês + notas do bimestre + conteúdo ministrado.
export default function RelatorioDiarioMensal() {
  const hoje = new Date();
  const [ano, setAno] = useState(String(hoje.getFullYear()));
  const [mes, setMes] = useState(String(hoje.getMonth() + 1));
  const [lista, setLista] = useState<Linha[]>([]);
  const [turma, setTurma] = useState('');
  const [disc, setDisc] = useState('');
  const [gerando, setGerando] = useState(false);
  const [anos, setAnos] = useState<number[]>([hoje.getFullYear()]);
  const [aluno, setAluno] = useState<Aluno | null>(null); // com aluno escolhido, a turma é a da matrícula e não se mexe
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<Aluno[] | null>(null);
  const timer = useRef<number>();
  const flash = useFlash();
  useEffect(() => { api.get<number[]>('/diario/anos').then((a) => setAnos([...new Set([hoje.getFullYear(), ...a])].sort((x, y) => y - x))).catch(flash.erro); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    window.clearTimeout(timer.current);
    setAchados(null);
    if (busca.trim().length < 2) return undefined;
    let vale = true;
    timer.current = window.setTimeout(() => { api.get<Aluno[]>(`/diario/alunos${qs({ ano, q: busca.trim() })}`).then((r) => { if (vale) setAchados(r); }).catch(flash.erro); }, 300);
    return () => { vale = false; window.clearTimeout(timer.current); };
  }, [busca, ano]); // eslint-disable-line react-hooks/exhaustive-deps
  const escolher = (a: Aluno) => { setAluno(a); setBusca(''); setTurma(String(a.turma_id)); const d = lista.filter((l) => l.turma_id === a.turma_id); setDisc(d.length === 1 ? String(d[0].disciplina_id) : ''); };
  const trocar = () => { setAluno(null); setTurma(''); setDisc(''); };
  useEffect(() => { trocar(); setLista([]); api.get<Linha[]>(`/diario/minhas${qs({ ano })}`).then(setLista).catch(flash.erro); }, [ano]); // eslint-disable-line react-hooks/exhaustive-deps

  const turmas = useMemo(() => {
    const m = new Map<number, string>();
    for (const l of lista) if (!m.has(l.turma_id)) m.set(l.turma_id, `${l.serie} ${l.nome} — ${l.turno}`);
    return [...m.entries()];
  }, [lista]);
  const discs = useMemo(() => lista.filter((l) => String(l.turma_id) === turma), [lista, turma]);

  async function gerar() {
    setGerando(true);
    try {
      const res = await fetch(`/api/relatorios/diario-mensal${qs({ turma_id: turma, disciplina_id: disc, ano, mes })}`, { credentials: 'include' });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || 'Não foi possível gerar o PDF.'); }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noreferrer'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { flash.erro(e); } finally { setGerando(false); }
  }

  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Pedagógico', to: '/pedagogico' }, { label: 'Diário mensal (PDF)' }]} />
          <h1>Diário mensal (PDF)</h1>
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <div className="card">
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field"><label htmlFor="rd-ano">Ano</label><select id="rd-ano" className="input" value={ano} onChange={(e) => setAno(e.target.value)}>{anos.map((a) => <option key={a} value={a}>{a}</option>)}</select></div>
          <div className="field"><label htmlFor="rd-mes">Mês</label>
            <select id="rd-mes" className="input" value={mes} onChange={(e) => setMes(e.target.value)}>{MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></div>
          <div className="field" style={{ flex: '1 1 260px', position: 'relative' }}><label htmlFor="rd-aluno">Aluno</label>
            {aluno
              ? <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input id="rd-aluno" className="input" style={{ flex: 1 }} readOnly value={aluno.nome_completo} /><button type="button" className="btn btn-sm" onClick={trocar}>Trocar</button></div>
              : <input id="rd-aluno" className="input" type="search" autoComplete="off" placeholder="Digite o nome ou a matrícula" value={busca} onChange={(e) => setBusca(e.target.value)} />}
            {!aluno && achados && (
              <ul className="ar-lista">
                {achados.map((a) => <li key={a.id}><button type="button" onClick={() => escolher(a)}>{a.nome_completo}<small> · {a.serie} {a.turma} · {a.turno}</small></button></li>)}
                {!achados.length && <li style={{ padding: '10px 12px' }}>Nenhum aluno em turma de {ano} com esse nome.</li>}
              </ul>
            )}</div>
          <div className="field"><label htmlFor="rd-turma">{aluno ? 'Turma da matrícula' : 'ou a turma'}</label>
            <select id="rd-turma" className="input" disabled={!!aluno} value={turma} onChange={(e) => { setTurma(e.target.value); setDisc(''); }}><option value="">Selecione…</option>{turmas.map(([id, t]) => <option key={id} value={id}>{t}</option>)}</select></div>
          <div className="field"><label htmlFor="rd-disc">Disciplina</label>
            <select id="rd-disc" className="input" disabled={!turma} value={disc} onChange={(e) => setDisc(e.target.value)}><option value="">Selecione…</option>{discs.map((d) => <option key={d.disciplina_id} value={d.disciplina_id}>{d.disciplina}</option>)}</select></div>
          <button className="btn btn-primary" disabled={!turma || !disc || gerando} onClick={() => void gerar()}>{gerando ? 'Gerando…' : 'Gerar PDF'}</button>
        </div>
        <p className="muted" style={{ margin: '10px 0 0' }}>O PDF traz a turma inteira. Folha A4 paisagem: dias do mês com presença (•) e faltas (F), faltas do mês, P.M., P.B., Simulado e M. Geral do bimestre, e uma página com o conteúdo ministrado de cada aula.</p>
      </div>
    </>
  );
}
