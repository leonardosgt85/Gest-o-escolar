import { useCallback, useEffect, useState } from 'react';
import { api, qs } from '../../api';
import { Alert, Crumbs, DataTable, Modal, useConfirmar, useFlash, useLimpaErro } from '../../components/ui';
import '../../components/professores.css';

interface Sub { id: number; data: string; acesso_ate: string; motivo: string | null; serie: string; turma: string; turno: string; disciplina: string; substituto: string; titular: string | null; por: string | null; chamada: boolean; aberta: boolean }
interface Pessoa { id: number; nome: string; cargo: string | null; professor: boolean }
interface Aula { turma_id: number; disciplina_id: number; serie: string; turma: string; turno: string; disciplina: string; tem_grade: boolean; aulas: number[]; tem_aula: boolean; substituto: string | null }

const br = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
const somaDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Quem cobre a falta de um professor em um dia. O acesso do substituto abre e fecha sozinho. */
export default function Substituicoes() {
  const flash = useFlash(); const conf = useConfirmar();
  const [passadas, setPassadas] = useState(false);
  const [lista, setLista] = useState<Sub[]>([]); const [carregando, setCarregando] = useState(true);
  const [nova, setNova] = useState(false);
  const [prazo, setPrazo] = useState<{ s: Sub; ate: string; erro: string } | null>(null);
  const carregar = useCallback(() => api.get<Sub[]>(`/professores/substituicoes${qs({ passadas: passadas ? 1 : '' })}`).then(setLista).catch(flash.erro).finally(() => setCarregando(false)), [passadas]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCarregando(true); void carregar(); }, [carregar]);
  async function cancelar(s: Sub) {
    if (!(await conf.pedir({ titulo: 'Cancelar substituição', texto: <><b>{s.substituto}</b> perde agora o acesso a {s.serie} {s.turma}, {s.disciplina}, em {br(s.data)}.{s.chamada ? ' A chamada já lançada continua no diário.' : ''}</>, confirmar: 'Cancelar substituição', cancelar: 'Voltar', perigo: true }))) return;
    try { await api.del(`/professores/substituicoes/${s.id}`); flash.ok('Substituição cancelada.'); void carregar(); } catch (e) { flash.erro(e); }
  }
  async function gravarPrazo() {
    if (!prazo) return;
    try { await api.put(`/professores/substituicoes/${prazo.s.id}`, { acesso_ate: prazo.ate }); setPrazo(null); flash.ok('Prazo alterado.'); void carregar(); } catch (e) { setPrazo({ ...prazo, erro: (e as Error).message }); }
  }
  return (
    <>
      <div className="page-title"><div><Crumbs items={[{ label: 'Pedagógico', to: '/pedagogico' }, { label: 'Substituições' }]} /><h1>Substituições</h1></div></div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {conf.dialog}
      <p className="muted" style={{ marginTop: 0 }}>Um professor faltou? Escolha o dia e quem substitui. No diário, o substituto só vê e lança a chamada daquele dia, sem as notas. O professor da turma continua o mesmo.</p>
      <div className="toolbar">
        <button className="btn btn-green" onClick={() => setNova(true)}>Nova substituição</button>
        <div className="seg-group" role="group" aria-label="Período">{[['Hoje e próximas', false], ['Passadas', true]].map(([r, v]) => <button key={String(r)} className={`seg${passadas === v ? ' on' : ''}`} aria-pressed={passadas === v} onClick={() => setPassadas(v as boolean)}>{r}</button>)}</div>
      </div>
      <DataTable loading={carregando} cartoes rows={lista} rowKey={(s) => s.id} empty={passadas ? 'Nenhuma substituição passada.' : 'Nenhuma substituição marcada.'} cols={[
        { header: 'Dia', render: (s) => <b>{br(s.data)}</b> },
        { header: 'Turma', render: (s) => <>{s.serie} {s.turma}<small className="muted" style={{ display: 'block' }}>{s.disciplina} · {s.turno}</small></> },
        { header: 'Substituto', render: (s) => <>{s.substituto}<small className="muted" style={{ display: 'block' }}>no lugar de {s.titular || '—'}{s.motivo ? ` · ${s.motivo}` : ''}</small></> },
        { header: 'Acesso', render: (s) => <>{s.aberta ? <span className="badge ok">Aberto</span> : passadas ? <span className="badge off">Encerrado</span> : <span className="badge">Abre em {br(s.data)}</span>}<small className="muted" style={{ display: 'block' }}>até {br(s.acesso_ate)}</small></> },
        { header: 'Chamada', render: (s) => (s.chamada ? <span className="badge ok">Lançada</span> : s.data <= hoje() ? <span className="badge warn">Falta lançar</span> : <span className="muted">—</span>) },
        { header: '', render: (s) => <span style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}><button className="btn btn-sm" onClick={() => setPrazo({ s, ate: s.acesso_ate < hoje() ? hoje() : s.acesso_ate, erro: '' })}>{passadas ? 'Reabrir' : 'Prazo'}</button>{!passadas && <button className="btn btn-sm" onClick={() => void cancelar(s)}>Cancelar</button>}</span> },
      ]} />
      {nova && <NovaSubstituicao onClose={() => setNova(false)} onSaved={(avisos) => { setNova(false); setPassadas(false); void carregar(); if (avisos.length) flash.info(`Substituição gravada. Atenção: ${avisos.join(' ')}`); else flash.ok('Substituição gravada.'); }} />}
      {prazo && (
        <Modal title="Até quando ele pode lançar?" onClose={() => setPrazo(null)} footer={<><button className="btn" onClick={() => setPrazo(null)}>Voltar</button><button className="btn btn-primary" onClick={() => void gravarPrazo()}>Gravar</button></>}>
          <Alert>{prazo.erro}</Alert>
          <p style={{ marginTop: 0 }}>{prazo.s.substituto}, {prazo.s.serie} {prazo.s.turma}, {prazo.s.disciplina}, dia {br(prazo.s.data)}. Mesmo com mais prazo, ele só lança a chamada desse dia.</p>
          <div className="field"><label htmlFor="sb-prazo">Acesso até</label><input id="sb-prazo" className="input" type="date" min={prazo.s.data > hoje() ? prazo.s.data : hoje()} value={prazo.ate} onChange={(e) => setPrazo({ ...prazo, ate: e.target.value, erro: '' })} /></div>
        </Modal>
      )}
    </>
  );
}

function NovaSubstituicao({ onClose, onSaved }: { onClose: () => void; onSaved: (avisos: string[]) => void }) {
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [f, setF] = useState({ professor: '', data: hoje(), substituto: '', ate: hoje(), motivo: '' });
  const [aulas, setAulas] = useState<Aula[] | null>(null);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [erro, setErro] = useState(''); const [salvando, setSalvando] = useState(false);
  useLimpaErro(erro, () => setErro(''), `${JSON.stringify(f)}${marcadas.join()}`);
  const k = (a: Aula) => `${a.turma_id}-${a.disciplina_id}`;
  useEffect(() => { api.get<Pessoa[]>('/professores/substituicoes/opcoes').then(setPessoas).catch((e) => setErro(e.message)); }, []);
  useEffect(() => {
    if (!f.professor || !f.data) { setAulas(null); return undefined; }
    let vivo = true;
    api.get<Aula[]>(`/professores/substituicoes/aulas${qs({ professor: f.professor, dia: f.data })}`).then((l) => { if (!vivo) return; setAulas(l); setMarcadas(l.filter((a) => a.tem_grade && a.tem_aula && !a.substituto).map(k)); }).catch((e) => { if (vivo) { setAulas([]); setErro(e.message); } });
    return () => { vivo = false; };
  }, [f.professor, f.data]);
  const trocarDia = (d: string) => setF((x) => ({ ...x, data: d, ate: d > hoje() ? d : hoje() }));
  const professores = pessoas.filter((p) => p.professor); const outros = pessoas.filter((p) => !p.professor);
  const livres = (aulas || []).filter((a) => !a.substituto);
  const base = f.data > hoje() ? f.data : hoje();
  async function gravar() {
    setErro(''); setSalvando(true);
    try {
      const r = await api.post<{ avisos: string[] }>('/professores/substituicoes', { data: f.data, acesso_ate: f.ate, substituto_id: Number(f.substituto), motivo: f.motivo, itens: (aulas || []).filter((a) => marcadas.includes(k(a))).map((a) => ({ turma_id: a.turma_id, disciplina_id: a.disciplina_id })) });
      onSaved(r.avisos);
    } catch (e) { setErro((e as Error).message); } finally { setSalvando(false); }
  }
  return (
    <Modal title="Nova substituição" onClose={() => !salvando && onClose()}
      footer={<><button className="btn" disabled={salvando} onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={salvando || !f.substituto || !marcadas.length} onClick={() => void gravar()}>{salvando ? 'Gravando…' : 'Gravar'}</button></>}>
      <Alert>{erro}</Alert>
      <div className="grid">
        <div className="field span-2"><label htmlFor="sb-prof">Quem faltou</label><select id="sb-prof" className="input" value={f.professor} onChange={(e) => setF({ ...f, professor: e.target.value, substituto: f.substituto === e.target.value ? '' : f.substituto })}><option value="">Escolher professor…</option>{professores.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></div>
        <div className="field span-2"><label htmlFor="sb-dia">Dia</label><input id="sb-dia" className="input" type="date" value={f.data} onChange={(e) => trocarDia(e.target.value)} /></div>
        <div className="field span-4"><label id="sb-aulas">Turmas a cobrir {livres.length > 1 && <button type="button" className="linklike" style={{ marginLeft: 8 }} onClick={() => setMarcadas(marcadas.length === livres.length ? [] : livres.map(k))}>{marcadas.length === livres.length ? 'Desmarcar todas' : 'Marcar todas'}</button>}</label>
          {!aulas ? <p className="muted" style={{ margin: 0 }}>{f.professor ? 'Carregando…' : 'Escolha o professor para ver as turmas dele.'}</p>
            : !aulas.length ? <p className="muted" style={{ margin: 0 }}>Este professor não tem turma no ano dessa data. Confira em Disciplinas e professores.</p>
              : (
                <div className="sub-itens" role="group" aria-labelledby="sb-aulas">
                  {aulas.map((a) => (
                    <label key={k(a)}>
                      <input type="checkbox" disabled={!!a.substituto} checked={marcadas.includes(k(a))} onChange={() => setMarcadas((m) => (m.includes(k(a)) ? m.filter((x) => x !== k(a)) : [...m, k(a)]))} />
                      <span><b>{a.serie} {a.turma}</b> · {a.disciplina}<small className="muted">{a.substituto ? `Já coberta por ${a.substituto}` : a.aulas.length ? `${a.aulas.map((n) => `${n}ª`).join(', ')} aula · ${a.turno}` : a.tem_grade ? `Sem aula neste dia pela grade · ${a.turno}` : a.turno}</small></span>
                    </label>
                  ))}
                </div>
              )}
        </div>
        <div className="field span-2"><label htmlFor="sb-sub">Quem substitui</label><select id="sb-sub" className="input" value={f.substituto} onChange={(e) => setF({ ...f, substituto: e.target.value })}><option value="">Escolher…</option>
          <optgroup label="Professores">{professores.filter((p) => String(p.id) !== f.professor).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</optgroup>
          <optgroup label="Outros usuários">{outros.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.cargo ? ` (${p.cargo})` : ''}</option>)}</optgroup></select></div>
        <div className="field span-2"><label htmlFor="sb-ate">Pode lançar até</label><input id="sb-ate" className="input" type="date" min={base} max={somaDias(base, 7)} value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value })} /></div>
        <div className="field span-4"><label htmlFor="sb-mot">Motivo (opcional)</label><input id="sb-mot" className="input" maxLength={200} value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} /></div>
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>O acesso abre no dia {br(f.data || hoje())} e fecha sozinho no fim do prazo. Ninguém vira professor da turma por isso.</p>
    </Modal>
  );
}
