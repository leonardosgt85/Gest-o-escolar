import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { ACESSO, useAuth } from '../../auth';
import { Alert, Crumbs, DataTable, Modal, useConfirmar, useFlash, useLimpaErro } from '../../components/ui';
import './calendario.css';

interface Horario { id: number; descricao: string; turno: string | null; tolerancia_min: number | null; ativo: boolean; tempos: number; turmas: number }
interface Tempo { aula: number; inicio: string; fim: string; intervalo_apos: boolean }
const TURNOS = ['Matutino', 'Vespertino', 'Integral'];
const hm = (v: string) => String(v || '').slice(0, 5);
type Conf = ReturnType<typeof useConfirmar>;
/**
 * Grava e, se o servidor responder com um aviso (tempo fora do turno, tolerância alta), pergunta
 * "Salvar mesmo assim?" e grava de novo com confirmar = true. Devolve undefined se o usuário desistir.
 */
async function gravarComAviso<T>(conf: Conf, enviar: (confirmar: boolean) => Promise<T>): Promise<T | undefined> {
  try { return await enviar(false); } catch (e) {
    if (!(e instanceof ApiError && e.data?.confirmar)) throw e;
    const avisos: string[] = e.data.avisos || [e.message];
    if (!(await conf.pedir({ titulo: 'Confira antes de salvar', texto: <>{avisos.map((a) => <div key={a}>{a}</div>)}<p style={{ marginBottom: 0 }}>Salvar mesmo assim?</p></>, confirmar: 'Salvar mesmo assim', cancelar: 'Voltar e corrigir' }))) return undefined;
    return enviar(true);
  }
}

export default function HorariosAula() {
  const { can } = useAuth();
  const manut = can('academico.calendario', ACESSO.manutencao);
  const flash = useFlash();
  const conf = useConfirmar();
  const [lista, setLista] = useState<Horario[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [sel, setSel] = useState<Horario | null>(null);
  const [modal, setModal] = useState<{ h?: Horario } | null>(null);
  const carregar = (manter?: number) => api.get<Horario[]>('/calendario/horarios').then((l) => { setLista(l); setSel((s) => l.find((x) => x.id === (manter ?? s?.id)) || l[0] || null); }).catch(flash.erro).finally(() => setCarregando(false));
  useEffect(() => { void carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function excluir(h: Horario) {
    if (!(await conf.pedir({ titulo: 'Excluir horário', texto: h.turmas ? <>O horário <b>{h.descricao}</b> está em {h.turmas} turma(s). Troque o horário delas antes.</> : <>Excluir o horário <b>{h.descricao}</b> e seus tempos?</>, confirmar: 'Excluir', perigo: true }))) return;
    try { await api.del(`/calendario/horarios/${h.id}`); flash.ok('Horário excluído.'); setSel(null); void carregar(); } catch (e) { flash.erro(e); }
  }
  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Pedagógico', to: '/pedagogico' }, { label: 'Horário de Aulas' }]} />
          <h1>Horário de Aulas</h1>
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <div className="toolbar">
        {manut && <button className="btn btn-green" onClick={() => setModal({})}>Novo</button>}
        {manut && <button className="btn btn-orange" disabled={!sel} onClick={() => sel && setModal({ h: sel })}>Editar</button>}
        {manut && <button className="btn" disabled={!sel} onClick={() => sel && void excluir(sel)}>Excluir</button>}
      </div>
      <DataTable
        loading={carregando} cartoes rows={lista} rowKey={(h) => h.id} selectedKey={sel?.id} onSelect={setSel} onOpen={(h) => manut && setModal({ h })}
        empty="Nenhum horário cadastrado. Use “Novo”."
        cols={[
          { header: 'Horário', render: (h) => <><b>{h.descricao}</b> {!h.ativo && <span className="badge off">Inativo</span>}</> },
          { header: 'Turno', width: 120, render: (h) => h.turno || '—' },
          { header: 'Tempos', width: 90, render: (h) => h.tempos || <span className="badge warn">Sem tempos</span> },
          { header: 'Tolerância', width: 110, render: (h) => (h.tolerancia_min != null ? `${h.tolerancia_min} min` : '—') },
          { header: 'Turmas', width: 90, render: (h) => h.turmas },
        ]}
      />
      {sel && <Tempos key={sel.id} horario={sel} manut={manut} flash={flash} conf={conf} onSalvo={() => void carregar(sel.id)} />}
      {modal && <HorarioModal h={modal.h} conf={conf} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); flash.ok('Horário gravado.'); void carregar(id); }} />}
      {conf.dialog}
    </>
  );
}

function Tempos({ horario, manut, flash, conf, onSalvo }: { horario: Horario; manut: boolean; flash: ReturnType<typeof useFlash>; conf: Conf; onSalvo: () => void }) {
  const [t, setT] = useState<Tempo[]>([]);
  const [sujo, setSujo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { api.get<Tempo[]>(`/calendario/horarios/${horario.id}/tempos`).then((l) => setT(l.map((x) => ({ ...x, inicio: hm(x.inicio), fim: hm(x.fim) })))).catch(flash.erro); }, [horario.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const up = (i: number, k: keyof Tempo, v: string | boolean) => { setT((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x))); setSujo(true); };
  function adicionar() {
    const ult = t[t.length - 1];
    const soma = (h: string, m: number) => { const [a, b] = h.split(':').map(Number); const n = a * 60 + b + m; return `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
    setT((l) => [...l, { aula: (ult?.aula || 0) + 1, inicio: ult ? ult.fim : '07:00', fim: ult ? soma(ult.fim, 45) : '07:45', intervalo_apos: false }]); setSujo(true);
  }
  async function salvar() {
    setSalvando(true);
    try {
      const r = await gravarComAviso(conf, (confirmar) => api.put(`/calendario/horarios/${horario.id}/tempos`, { tempos: t, confirmar }));
      if (r !== undefined) { setSujo(false); flash.ok('Tempos salvos.'); onSalvo(); }
    } catch (e) { flash.erro(e); } finally { setSalvando(false); }
  }
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Tempos de {horario.descricao}</h2>
      {!t.length && <p className="muted">Sem tempos. Sem eles, a grade das turmas deste horário não tem hora de início e fim.</p>}
      {t.length > 0 && (
        <table className="cal-tab" style={{ maxWidth: 620 }}>
          <thead><tr><th>Aula</th><th>Início</th><th>Fim</th><th>Intervalo depois</th>{manut && <th />}</tr></thead>
          <tbody>
            {t.map((x, i) => (
              <tr key={i}>
                <td><input className="input" style={{ width: 70 }} inputMode="numeric" aria-label="Nº da aula" disabled={!manut} value={x.aula} onChange={(e) => up(i, 'aula', e.target.value.replace(/\D/g, ''))} /></td>
                <td><input className="input" type="time" aria-label={`Início da aula ${x.aula}`} disabled={!manut} value={x.inicio} onChange={(e) => up(i, 'inicio', e.target.value)} /></td>
                <td><input className="input" type="time" aria-label={`Fim da aula ${x.aula}`} disabled={!manut} value={x.fim} onChange={(e) => up(i, 'fim', e.target.value)} /></td>
                <td><label className="switch"><input type="checkbox" disabled={!manut} checked={x.intervalo_apos} onChange={(e) => up(i, 'intervalo_apos', e.target.checked)} /> Sim</label></td>
                {manut && <td><button className="lk" onClick={() => { setT((l) => l.filter((_, j) => j !== i)); setSujo(true); }}>Remover</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {manut && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button className="btn" onClick={adicionar}>Adicionar tempo</button>
          <button className="btn btn-primary" disabled={!sujo || salvando} onClick={() => void salvar()}>{salvando ? 'Salvando…' : 'Salvar tempos'}</button>
        </div>
      )}
    </div>
  );
}

function HorarioModal({ h, conf, onClose, onSaved }: { h?: Horario; conf: Conf; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ descricao: h?.descricao ?? '', turno: h?.turno ?? 'Matutino', tolerancia_min: h?.tolerancia_min != null ? String(h.tolerancia_min) : '', ativo: h?.ativo ?? true });
  const [erro, setErro] = useState('');
  useLimpaErro(erro, () => setErro(''), f);
  async function gravar() {
    try {
      const r = await gravarComAviso(conf, (confirmar) => (h ? api.put<Horario>(`/calendario/horarios/${h.id}`, { ...f, confirmar }) : api.post<Horario>('/calendario/horarios', { ...f, confirmar })));
      if (r) onSaved(r.id);
    }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <Modal title={h ? 'Editar horário' : 'Novo horário'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={() => void gravar()}>Gravar</button></>}>
      <Alert>{erro}</Alert>
      <div className="grid">
        <div className="field span-4"><label htmlFor="h-desc">Descrição</label><input id="h-desc" className="input" maxLength={80} placeholder="Ex.: MATUTINO FUND II e E.M." value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} /></div>
        <div className="field span-2"><label htmlFor="h-turno">Turno</label><select id="h-turno" className="input" value={f.turno} onChange={(e) => setF({ ...f, turno: e.target.value })}>{TURNOS.map((t) => <option key={t}>{t}</option>)}</select></div>
        <div className="field span-2"><label htmlFor="h-tol">Tolerância (min)</label><input id="h-tol" className="input" inputMode="numeric" value={f.tolerancia_min} onChange={(e) => setF({ ...f, tolerancia_min: e.target.value.replace(/\D/g, '') })} /></div>
        {h && <div className="field span-4"><label className="switch"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Ativo</label></div>}
      </div>
    </Modal>
  );
}
