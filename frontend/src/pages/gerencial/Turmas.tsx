import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, qs } from '../../api';
import { ACESSO, useAuth } from '../../auth';
import { ACEITA, enviarCalendario } from '../academico/ImportarCalendario';
import { Alert, Crumbs, DataTable, Modal, useFlash, useConfirmar, useLimpaErro } from '../../components/ui';

import type { Quadro } from '../../components/ProfessoresTurma';
import { useLimiteParcela } from '../../lib/matriculas';

type Flash = ReturnType<typeof useFlash>;

interface Turma { id: number; ano: number; serie: string; nome: string; turno: string; ativo: boolean; alunos: number; valor_parcela: number | string | null; limite_alunos: number | null; calendario_id?: number | null; horario_aula_id?: number | null; data_inicio?: string | null; data_fim?: string | null; minutos_hora_aula?: number }
const brl = (v: number | string | null) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const TURNOS = ['Matutino', 'Vespertino', 'Integral'];
const anoAtual = new Date().getFullYear();

export default function Turmas() {
  const { can } = useAuth();
  const nav = useNavigate();
  const manut = can('gerencial.cadastros', ACESSO.manutencao);
  const verGrade = can('academico.grade', ACESSO.consulta) || can('gerencial.cadastros', ACESSO.consulta);
  // valor da parcela: só para quem mantém cadastros ou os valores do ano letivo
  const verValores = manut || can('academico.valores', ACESSO.consulta);
  const [ano, setAno] = useState(String(anoAtual));
  const [lista, setLista] = useState<Turma[]>([]);
  const [sel, setSel] = useState<Turma | null>(null);
  const [modal, setModal] = useState<{ t?: Turma } | null>(null);
  const limite = useLimiteParcela();
  const [quadro, setQuadro] = useState<Quadro | null>(null);
  const acima = verValores && limite ? lista.filter((t) => t.ativo && Number(t.valor_parcela) > limite) : [];
  const [entur, setEntur] = useState(false);
  const flash = useFlash();
  const [carregando, setCarregando] = useState(true);
  const [anosCriados, setAnosCriados] = useState<number[] | null>(null); // só para quem consulta: diz se o ano ainda não existe
  useEffect(() => { if (!manut) api.get<{ ano: number }[]>('/matriculas/anos-letivos').then((r) => setAnosCriados(r.map((x) => x.ano))).catch(() => undefined); }, [manut]);
  const conf = useConfirmar();
  const carregar = () => {
    if (/^20\d\d$/.test(ano)) api.get<Quadro>(`/professores/turmas${qs({ ano })}`).then((q) => setQuadro(q)).catch(() => setQuadro(null)); else setQuadro(null);
    return api.get<Turma[]>(`/cadastros/turmas${qs({ ano })}`).then(setLista).catch(flash.erro).finally(() => setCarregando(false));
  };
  /** O que ainda falta para o diário da turma funcionar por inteiro. */
  function falta(t: Turma): string[] {
    const x = quadro && String(quadro.ano) === ano ? quadro.turmas.find((y) => y.id === t.id) : undefined;
    if (!x) return [];
    if (!x.disciplinas.length) return ['Matriz'];
    const com = new Set(quadro!.vinculos.filter((v) => v.turma_id === t.id && !v.inativo).map((v) => v.disciplina_id));
    const vagas = x.disciplinas.filter((d) => !com.has(d)).length;
    return [...(vagas ? [vagas === x.disciplinas.length ? 'Professores' : `${vagas} ${vagas === 1 ? 'professor' : 'professores'}`] : []), ...(x.horario ? [] : ['Horário']), ...(x.grade ? [] : ['Grade'])];
  }
  useEffect(() => { void carregar(); }, [ano]); // eslint-disable-line react-hooks/exhaustive-deps

  async function excluir(t: Turma) {
    if (!(await conf.pedir({ titulo: 'Excluir turma', texto: t.alunos > 0 ? <>A turma <b>{t.serie} {t.nome} ({t.turno})</b> tem <b>{t.alunos} aluno(s)</b> e não pode ser excluída. Inative-a em vez de excluir.</> : <>Excluir a turma <b>{t.serie} {t.nome} ({t.turno})</b>? Essa ação não pode ser desfeita.</>, confirmar: 'Excluir', perigo: true }))) return;
    try { await api.del(`/cadastros/turmas/${t.id}`); flash.ok('Turma excluída.'); setSel(null); void carregar(); } catch (e) { flash.erro(e); }
  }

  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Estrutura da escola', to: '/estrutura' }, { label: 'Turmas e ano letivo' }]} />
          <h1>Turmas e ano letivo</h1>
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {conf.dialog}
      <div className="toolbar">
        {manut && <button className="btn btn-green" onClick={() => setModal({})}>Nova</button>}
        {manut && <button className="btn btn-orange" disabled={!sel} onClick={() => sel && setModal({ t: sel })}>Editar</button>}
        {manut && <button className="btn" disabled={!sel} onClick={() => sel && void excluir(sel)}>Excluir</button>}
        {verGrade && <button className="btn" disabled={!sel} onClick={() => sel && nav(`/gerencial/cadastros/turmas/${sel.id}`)}>Professores e grade</button>}
        {manut && <button className="btn" onClick={() => setEntur(true)}>Enturmar alunos</button>}
        <label className="switch">Ano letivo <input className="input" style={{ width: 90, marginLeft: 6 }} type="number" min={2000} max={2100} value={ano} onChange={(e) => setAno(e.target.value)} /></label>
      </div>
      {manut && lista.filter((t) => t.ativo && t.limite_alunos && t.alunos >= t.limite_alunos).map((t) => (
        <Alert key={t.id} kind="info">Turma {t.serie} {t.nome} ({t.turno}) está cheia ({t.alunos}/{t.limite_alunos}). Crie outra turma da série {t.serie} para novos alunos.</Alert>
      ))}
      {acima.length > 0 && <Alert kind="info"><b>Parcela acima do limite da Kedu:</b> {acima.map((t) => `${t.serie} ${t.nome}`).join(', ')}. A Kedu só aceita boletos de até {brl(limite)} nesta escola. Peça para ela aumentar o limite antes de abrir a matrícula, senão as cobranças serão recusadas.</Alert>}
      {manut && <PlanoAno ano={ano} onCopiado={() => void carregar()} onMsg={flash} />}
      <DataTable
        loading={carregando}
        cartoes
        rows={lista}
        rowKey={(t) => t.id}
        selectedKey={sel?.id}
        onSelect={setSel}
        onOpen={(t) => (manut ? setModal({ t }) : verGrade && nav(`/gerencial/cadastros/turmas/${t.id}`))}
        empty={manut ? 'Nenhuma turma neste ano. Use “Nova” para cadastrar.' : anosCriados && !anosCriados.includes(Number(ano)) ? `O ano letivo ${ano} ainda não foi criado. Peça à direção.` : `Nenhuma turma cadastrada em ${ano}. Peça à direção.`}
        cols={[
          { header: 'Série', render: (t) => <b>{t.serie}</b> },
          { header: 'Turma', width: 90, render: (t) => t.nome },
          { header: 'Turno', width: 110, render: (t) => t.turno },
          ...(verValores ? [{ header: 'Parcela', width: 120, render: (t: Turma) => (Number(t.valor_parcela) > 0 ? brl(t.valor_parcela) : <span className="badge warn">Sem valor</span>) }] : []),
          { header: 'Alunos', width: 130, render: (t) => (t.limite_alunos ? <>{t.alunos}/{t.limite_alunos} {t.alunos >= t.limite_alunos && <span className="badge warn">Cheia</span>}</> : t.alunos) },
          { header: 'Falta', render: (t) => { const l = falta(t); return l.length ? <span className="falta">{l.map((x) => <span key={x} className={`badge${['Horário', 'Grade'].includes(x) ? '' : ' warn'}`}>{x}</span>)}</span> : quadro && t.ativo ? <span className="badge ok">Nada</span> : null; } },
          { header: 'Situação', width: 100, render: (t) => <span className={`badge ${t.ativo ? 'ok' : 'off'}`}>{t.ativo ? 'Ativa' : 'Inativa'}</span> },
        ]}
      />
      {entur && <EnturmarModal ano={ano} onClose={() => { setEntur(false); void carregar(); }} />}
      {modal && <TurmaModal turma={modal.t} anoPadrao={ano} onClose={() => setModal(null)} onSaved={() => { setModal(null); flash.ok('Turma gravada.'); void carregar(); }} />}
    </>
  );
}

function TurmaModal({ turma, anoPadrao, onClose, onSaved }: { turma?: Turma; anoPadrao: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ ano: turma?.ano ?? Number(anoPadrao), serie: turma?.serie ?? '', nome: turma?.nome ?? '', turno: turma?.turno ?? 'Matutino', ativo: turma?.ativo ?? true, limite_alunos: turma?.limite_alunos != null ? String(turma.limite_alunos) : '', valor_parcela: turma?.valor_parcela != null ? String(turma.valor_parcela).replace('.', ',') : '',
    calendario_id: turma?.calendario_id ? String(turma.calendario_id) : '', horario_aula_id: turma?.horario_aula_id ? String(turma.horario_aula_id) : '', data_inicio: turma?.data_inicio || '', data_fim: turma?.data_fim || '', minutos_hora_aula: String(turma?.minutos_hora_aula ?? 45) });
  const [series, setSeries] = useState<string[]>([]);
  const [cals, setCals] = useState<{ id: number; descricao: string; padrao: boolean; data_inicio: string; data_fim: string }[]>([]);
  const [hors, setHors] = useState<{ id: number; descricao: string; turno: string | null; ativo: boolean }[]>([]);
  useEffect(() => { api.get(`/calendario${qs({ ano: f.ano })}`).then(setCals).catch(() => setCals([])); }, [f.ano]);
  useEffect(() => { api.get('/calendario/horarios').then(setHors).catch(() => setHors([])); }, []);
  const padrao = cals.find((c) => c.padrao);
  const [erro, setErro] = useState('');
  useLimpaErro(erro, () => setErro(''), f);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { api.get<string[]>('/cadastros/series').then(setSeries).catch(() => {}); }, []);
  async function gravar() {
    setErro(''); setSalvando(true);
    try { if (turma) await api.put(`/cadastros/turmas/${turma.id}`, f); else await api.post('/cadastros/turmas', f); onSaved(); }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); } finally { setSalvando(false); }
  }
  return (
    <Modal title={turma ? 'Editar turma' : 'Nova turma'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={salvando} onClick={() => void gravar()}>{salvando ? 'Gravando…' : 'Gravar'}</button></>}>
      <Alert>{erro}</Alert>
      <div className="grid">
        <div className="field"><label htmlFor="t-ano">Ano letivo</label><input id="t-ano" className="input" type="number" value={f.ano} onChange={(e) => setF({ ...f, ano: Number(e.target.value) })} /></div>
        <div className="field span-3"><label htmlFor="t-serie">Série</label>
          <input id="t-serie" className="input" list="t-series" placeholder="Ex.: 8º Ano" value={f.serie} onChange={(e) => setF({ ...f, serie: e.target.value })} />
          <datalist id="t-series">{series.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div className="field"><label htmlFor="t-nome">Turma</label><input id="t-nome" className="input" maxLength={20} placeholder="A" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></div>
        <div className="field span-2"><label htmlFor="t-turno">Turno</label>
          <select id="t-turno" className="input" value={f.turno} onChange={(e) => setF({ ...f, turno: e.target.value })}>{TURNOS.map((t) => <option key={t}>{t}</option>)}</select>
        </div>
        <div className="field span-2"><label htmlFor="t-valor">Valor da parcela (R$)</label><input id="t-valor" className="input" inputMode="decimal" placeholder="0,00" value={f.valor_parcela} onChange={(e) => setF({ ...f, valor_parcela: e.target.value.replace(/[^\d,.]/g, '') })} /></div>
        <div className="field span-2"><label htmlFor="t-lim">Limite de alunos</label><input id="t-lim" className="input" inputMode="numeric" placeholder="Sem limite" value={f.limite_alunos} onChange={(e) => setF({ ...f, limite_alunos: e.target.value.replace(/\D/g, '') })} /><small className="muted">Ao lotar, a turma bloqueia novas enturmações e avisa para criar outra da mesma série.</small></div>
        <div className="field span-4" style={{ borderTop: '1px solid var(--border)', paddingTop: 10, marginTop: 2 }}><b>Calendário e horário</b></div>
        <div className="field span-2"><label htmlFor="t-cal">Calendário</label>
          <select id="t-cal" className="input" value={f.calendario_id} onChange={(e) => setF({ ...f, calendario_id: e.target.value })}>
            <option value="">{padrao ? `Padrão do ano (${padrao.descricao})` : 'Padrão do ano (nenhum cadastrado)'}</option>
            {cals.map((c) => <option key={c.id} value={c.id}>{c.descricao}</option>)}
          </select>
        </div>
        <div className="field span-2"><label htmlFor="t-hor">Horário de aula</label>
          <select id="t-hor" className="input" value={f.horario_aula_id} onChange={(e) => setF({ ...f, horario_aula_id: e.target.value })}>
            <option value="">Não definido</option>
            {hors.filter((h) => h.ativo || String(h.id) === f.horario_aula_id).map((h) => <option key={h.id} value={h.id}>{h.descricao}{h.turno ? ` (${h.turno})` : ''}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="t-ini">Início das aulas</label><input id="t-ini" className="input" type="date" value={f.data_inicio} onChange={(e) => setF({ ...f, data_inicio: e.target.value })} /></div>
        <div className="field"><label htmlFor="t-fim">Fim das aulas</label><input id="t-fim" className="input" type="date" value={f.data_fim} onChange={(e) => setF({ ...f, data_fim: e.target.value })} /></div>
        <div className="field span-2"><label htmlFor="t-min">Minutos da hora-aula</label><input id="t-min" className="input" inputMode="numeric" value={f.minutos_hora_aula} onChange={(e) => setF({ ...f, minutos_hora_aula: e.target.value.replace(/\D/g, '') })} /><small className="muted">Só para mostrar horas-relógio no relatório de C.H. (a meta é em hora-aula). Datas em branco: vale o período do calendário.</small></div>
        {turma && <div className="field span-4"><label className="switch"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Turma ativa</label></div>}
      </div>
    </Modal>
  );
}

interface SemTurma { matricula_id: number; aluno: string; serie: string | null; turno: string | null; candidatas: { id: number; nome: string; cheia?: boolean }[] }

function EnturmarModal({ ano, onClose }: { ano: string; onClose: () => void }) {
  const [lista, setLista] = useState<SemTurma[] | null>(null);
  const [msg, setMsg] = useState('');
  const [erro, setErro] = useState('');
  const [avisos, setAvisos] = useState<string[]>([]);
  const carregar = () => api.get<SemTurma[]>(`/cadastros/enturmacao?ano=${ano}`).then(setLista).catch((e) => setErro(e.message));
  useEffect(() => { void carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function automatica() {
    setErro('');
    try { const r = await api.post<{ enturmados: number; restantes: SemTurma[]; avisos: string[] }>('/cadastros/enturmacao/automatica', { ano: Number(ano) }); setMsg(`${r.enturmados} aluno(s) enturmados automaticamente (mesma série e turno).`); setAvisos(r.avisos || []); setLista(r.restantes); }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); }
  }
  async function escolher(m: SemTurma, turmaId: string) {
    if (!turmaId) return;
    try { await api.put(`/cadastros/enturmacao/${m.matricula_id}`, { turma_id: Number(turmaId) }); setLista((l) => (l || []).filter((x) => x.matricula_id !== m.matricula_id)); }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <Modal wide title={`Enturmar alunos — ${ano}`} onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Fechar</button>}>
      <Alert>{erro}</Alert>
      {msg && <Alert kind="ok">{msg}</Alert>}
      {avisos.map((a) => <Alert key={a} kind="info">{a}</Alert>)}
      <p style={{ marginTop: 0 }}>Considera os alunos com matrícula efetivada em {ano} que ainda não estão em nenhuma turma. A automática coloca cada um na turma de mesma série e turno; o que sobrar você escolhe abaixo.</p>
      <button className="btn btn-green" onClick={() => void automatica()}>Enturmar automaticamente</button>
      {lista && lista.length === 0 && <p className="muted">Nenhum aluno sem turma.</p>}
      {lista && lista.length > 0 && (
        <ul className="chamada" style={{ marginTop: 12 }}>
          {lista.map((m) => (
            <li key={m.matricula_id}>
              <span className="nome">{m.aluno}<br /><small className="muted">{m.serie || 'sem série'} · {m.turno || 'sem turno'}</small>{m.candidatas.length > 0 && m.candidatas.every((c) => c.cheia) && <small className="err-txt" style={{ display: 'block', color: '#b45309' }}>Todas as turmas de {m.serie} estão cheias. Crie outra turma.</small>}</span>
              <select className="input" style={{ maxWidth: 220 }} aria-label={`Turma de ${m.aluno}`} value="" onChange={(e) => void escolher(m, e.target.value)}>
                <option value="">Escolher turma…</option>
                {m.candidatas.map((c) => <option key={c.id} value={c.id} disabled={c.cheia}>{c.nome}{c.cheia ? ' — CHEIA' : ''}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

interface Letivo { ano: number; ativo: boolean; abertura: string | null; encerramento: string | null; divulgacao_valores: string | null; parcelas: number; dia_vencimento: number }
const dia10 = (v: string | null) => (v ? v.slice(0, 10) : '');

// Ano letivo: matrícula aberta, datas, plano de parcelas e cópia das turmas e valores de outro ano.
function PlanoAno({ ano, onCopiado, onMsg }: { ano: string; onCopiado: () => void; onMsg: Flash }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const podePlano = can('academico.valores', ACESSO.manutencao);
  const podeCal = can('academico.calendario', ACESSO.manutencao);
  const [calendario, setCalendario] = useState<File | null>(null);
  const [criando, setCriando] = useState(false);
  const [anos, setAnos] = useState<Letivo[] | null>(null);
  const [f, setF] = useState({ ativo: false, abertura: '', encerramento: '', divulgacao: '', parcelas: '', dia: '' });
  const [copia, setCopia] = useState({ de: '', reajuste: '0', matriz: true, professores: true });
  const [aberto, setAberto] = useState(false);
  const letivo = anos?.find((a) => String(a.ano) === ano);
  useEffect(() => { if (anos && !letivo) setAberto(true); }, [anos, letivo]);
  const recarregar = () => api.get<Letivo[]>('/matriculas/anos-letivos').then(setAnos).catch(() => setAnos([]));
  useEffect(() => { void recarregar(); }, []);
  useEffect(() => {
    if (letivo) setF({ ativo: letivo.ativo, abertura: dia10(letivo.abertura), encerramento: dia10(letivo.encerramento), divulgacao: dia10(letivo.divulgacao_valores), parcelas: String(letivo.parcelas), dia: String(letivo.dia_vencimento) });
  }, [letivo]);
  async function criar() {
    setCriando(true);
    try {
      await api.post('/matriculas/anos-letivos', { ano: Number(ano) });
      if (calendario) {
        // o ano já existe: se o envio do arquivo falhar, dá para enviar de novo na tela do calendário
        try { await enviarCalendario(ano, calendario); nav(`/academico/calendario?ano=${ano}`); return; } catch (e) { onMsg.erro(new Error(`Ano letivo ${ano} criado, mas o calendário não foi enviado: ${(e as Error).message} Envie de novo em Pedagógico > Calendário Escolar.`)); }
      } else onMsg.ok(`Ano letivo ${ano} criado. Defina as datas e abra a matrícula.`);
      await recarregar();
    } catch (e) { onMsg.erro(e); } finally { setCriando(false); }
  }
  async function salvar() {
    try {
      await api.put(`/matriculas/anos-letivos/${ano}`, { ativo: f.ativo, abertura: f.abertura || null, encerramento: f.encerramento || null, divulgacao_valores: f.divulgacao || null, parcelas: Number(f.parcelas), dia_vencimento: Number(f.dia) });
      onMsg.ok(`Ano letivo ${ano} salvo.`); await recarregar();
    } catch (e) { onMsg.erro(e); }
  }
  async function copiar() {
    try {
      const r = await api.post<{ criadas: number; existentes: number; matriz: number; professores: number }>('/cadastros/turmas/copiar-ano', { de: Number(copia.de), para: Number(ano), reajuste_percentual: copia.reajuste, matriz: copia.matriz, professores: copia.professores });
      const n = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;
      const partes = [r.criadas && n(r.criadas, 'turma', 'turmas'), r.matriz && n(r.matriz, 'disciplina na matriz', 'disciplinas na matriz'), r.professores && n(r.professores, 'professor de turma', 'professores de turma')].filter(Boolean);
      onMsg.ok(`${partes.length ? `Copiado de ${copia.de}: ${partes.join(', ')}.` : `Nada novo para copiar de ${copia.de}.`}${r.existentes ? ` ${n(r.existentes, 'turma já existia', 'turmas já existiam')}.` : ''}`); onCopiado();
    } catch (e) { onMsg.erro(e); }
  }
  const campo = (id: string, rot: string, el: React.ReactNode) => <div className="field"><label htmlFor={id}>{rot}</label>{el}</div>;
  return (
    <details className="card" style={{ marginBottom: 12 }} open={aberto} onToggle={(e) => setAberto(e.currentTarget.open)}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
        Ano letivo {ano} {letivo && <span className={`badge ${letivo.ativo ? 'ok' : 'off'}`} style={{ marginLeft: 8 }}>{letivo.ativo ? 'Matrícula aberta' : 'Matrícula fechada'}</span>}
        {anos && !letivo && <span className="badge warn" style={{ marginLeft: 8 }}>Ano não criado</span>}
      </summary>
      {podePlano && anos && !letivo && (
        <div style={{ marginTop: 10 }}><p className="muted" style={{ margin: '0 0 8px' }}>O ano {ano} ainda não existe como ano letivo; sem ele não dá para abrir matrículas.</p>
          {podeCal && <div className="field" style={{ maxWidth: 460, marginBottom: 10 }}><label htmlFor="al-cal">Calendário da SEDUC (opcional)</label><input id="al-cal" className="input" type="file" accept={ACEITA} onChange={(e) => setCalendario(e.target.files?.[0] || null)} /><div className="hint">PDF ou foto. A IA organiza as datas e você confere na tela seguinte. Pode enviar ou atualizar depois.</div></div>}
          <button className="btn btn-green" disabled={criando} onClick={() => void criar()}>{criando ? 'Criando…' : `Criar ano letivo ${ano}`}</button></div>
      )}
      {podePlano && letivo && (
        <>
          <label className="switch" style={{ margin: '10px 0' }}><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Matrícula aberta (libera iniciar matrículas e enviar rematrícula)</label>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {campo('al-ab', 'Abertura', <input id="al-ab" className="input" type="date" value={f.abertura} onChange={(e) => setF({ ...f, abertura: e.target.value })} />)}
            {campo('al-en', 'Encerramento', <input id="al-en" className="input" type="date" value={f.encerramento} onChange={(e) => setF({ ...f, encerramento: e.target.value })} />)}
            {campo('al-dv', 'Divulgação dos valores', <input id="al-dv" className="input" type="date" value={f.divulgacao} onChange={(e) => setF({ ...f, divulgacao: e.target.value })} />)}
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 8 }}>
            {campo('pl-par', 'Parcelas', <input id="pl-par" className="input" style={{ width: 90 }} inputMode="numeric" value={f.parcelas} onChange={(e) => setF({ ...f, parcelas: e.target.value })} />)}
            {campo('pl-dia', 'Vencimento (dia)', <input id="pl-dia" className="input" style={{ width: 90 }} inputMode="numeric" value={f.dia} onChange={(e) => setF({ ...f, dia: e.target.value })} />)}
            <button className="btn btn-primary" onClick={() => void salvar()}>Salvar ano letivo</button>
            <button className="btn" onClick={() => nav(`/academico/calendario?ano=${ano}`)}>Calendário escolar</button>
          </div>
          <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>Parcelas e vencimento valem para as matrículas iniciadas depois. A lei pede divulgar valores e vagas com 45 dias de antecedência.</p>
        </>
      )}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
        {campo('cp-de', 'Copiar turmas de', <input id="cp-de" className="input" style={{ width: 110 }} type="number" placeholder="Ano" value={copia.de} onChange={(e) => setCopia({ ...copia, de: e.target.value })} />)}
        {campo('cp-rj', 'Reajuste do valor (%)', <input id="cp-rj" className="input" style={{ width: 110 }} inputMode="decimal" value={copia.reajuste} onChange={(e) => setCopia({ ...copia, reajuste: e.target.value })} />)}
        <button className="btn" disabled={!copia.de} onClick={() => void copiar()}>Copiar turmas e valores</button>
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 8 }}>
        <label className="switch"><input type="checkbox" checked={copia.matriz} onChange={(e) => setCopia({ ...copia, matriz: e.target.checked })} /> Levar a matriz curricular</label>
        <label className="switch"><input type="checkbox" checked={copia.professores} onChange={(e) => setCopia({ ...copia, professores: e.target.checked })} /> Levar os professores de cada turma</label>
      </div>
      <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>A cópia não leva alunos nem repete o que já existe. Depois, dá para mudar a matriz e trocar qualquer professor.</p>
    </details>
  );
}
