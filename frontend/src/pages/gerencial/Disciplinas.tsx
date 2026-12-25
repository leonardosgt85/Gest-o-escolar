import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, qs } from '../../api';
import { ACESSO, useAuth } from '../../auth';
import { Alert, Crumbs, DataTable, Modal, useFlash, useConfirmar } from '../../components/ui';
import EscolhaProfessores, { alteradas, escolhasDe, nomeTurma, professorDe, type Escolhas, type LinhaProfessor, type Quadro } from '../../components/ProfessoresTurma';
import { DisciplinaModal, type Disciplina } from '../../components/DisciplinaSelect';

export default function Disciplinas() {
  const { can } = useAuth();
  const manut = can('gerencial.cadastros', ACESSO.manutencao);
  const [lista, setLista] = useState<Disciplina[]>([]);
  const [busca, setBusca] = useState('');
  const [somenteAtivas, setSomenteAtivas] = useState(true);
  const [sel, setSel] = useState<Disciplina | null>(null);
  const [modal, setModal] = useState<{ d?: Disciplina } | null>(null);
  const [profs, setProfs] = useState<Disciplina | null>(null);
  const [ano, setAno] = useState(''); const [anos, setAnos] = useState<number[]>([]);
  const [quadro, setQuadro] = useState<Quadro | null>(null);
  const nav = useNavigate();
  const novoProfessor = can('gerencial.usuarios', ACESSO.manutencao);
  const flash = useFlash();
  const [carregando, setCarregando] = useState(true);
  const conf = useConfirmar();

  const carregar = () => api.get<Disciplina[]>(`/cadastros/disciplinas${qs({ q: busca, somente_ativos: somenteAtivas })}`).then(setLista).catch(flash.erro).finally(() => setCarregando(false));
  useEffect(() => { const t = window.setTimeout(carregar, 250); return () => window.clearTimeout(t); }, [busca, somenteAtivas]); // eslint-disable-line react-hooks/exhaustive-deps

  // abre no ano com matrícula aberta mais recente: é o que a escola está preparando
  useEffect(() => { api.get<{ ano: number }[]>('/professores/anos').then((l) => { const v = l.map((x) => x.ano); setAnos(v); setAno((x) => x || String(v[0] ?? new Date().getFullYear())); }).catch(flash.erro); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!ano) return undefined; let vivo = true; setQuadro(null); api.get<Quadro>(`/professores/turmas${qs({ ano })}`).then((q) => { if (vivo) setQuadro(q); }).catch(flash.erro); return () => { vivo = false; }; }, [ano]); // eslint-disable-line react-hooks/exhaustive-deps
  /** "Ana Lima: 1º ANO A, 5º ANO A" e quantas turmas estão sem ninguém. */
  function resumoDe(d: Disciplina) {
    const turmas = quadro?.turmas.filter((x) => x.disciplinas.includes(d.id)) || [];
    const por = new Map<string, string[]>(); let vagas = 0;
    for (const x of turmas) { const v = quadro && professorDe(quadro, x.id, d.id); if (!v || v.inativo) vagas += 1; else por.set(v.nome, [...(por.get(v.nome) || []), nomeTurma(x)]); }
    return { turmas: turmas.length, vagas, por: [...por] };
  }

  async function excluir(d: Disciplina) {
    if (!(await conf.pedir({ titulo: 'Excluir disciplina', texto: <>Excluir a disciplina <b>{d.nome}</b>? {(d.professores ?? 0) > 0 || (d.usos_matriz ?? 0) > 0 ? <>Ela está em uso ({d.professores ?? 0} professor(es), {d.usos_matriz ?? 0} item(ns) de matriz) e não poderá ser excluída: inative-a.</> : 'Essa ação não pode ser desfeita.'}</>, confirmar: 'Excluir', perigo: true }))) return;
    try { await api.del(`/cadastros/disciplinas/${d.id}`); flash.ok('Disciplina excluída.'); setSel(null); void carregar(); } catch (e) { flash.erro(e); }
  }

  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Estrutura da escola', to: '/estrutura' }, { label: 'Disciplinas e professores' }]} />
          <h1>Disciplinas e professores</h1>
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {conf.dialog}
      <div className="toolbar">
        {manut && <button className="btn btn-green" onClick={() => setModal({})}>Nova disciplina</button>}
        {novoProfessor && <button className="btn btn-green" onClick={() => nav('/gerencial/usuarios?novo=professor')}>Novo professor</button>}
        <button className="btn btn-orange" disabled={!sel || !manut} onClick={() => sel && setModal({ d: sel })}>Editar</button>
        {manut && <button className="btn" disabled={!sel} onClick={() => sel && void excluir(sel)}>Excluir</button>}
        <label className="switch"><input type="checkbox" checked={somenteAtivas} onChange={(e) => setSomenteAtivas(e.target.checked)} /> Somente ativas</label>
        <label className="switch">Ano <select className="input" style={{ marginLeft: 6 }} aria-label="Ano letivo" value={ano} onChange={(e) => setAno(e.target.value)}>{[...anos].sort((a, b) => b - a).map((a) => <option key={a}>{a}</option>)}</select></label>
        <div className="spacer" />
        <input className="input search" placeholder="Pesquisar…" aria-label="Pesquisar disciplina" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>
      {quadro && !quadro.turmas.some((x) => x.disciplinas.length) && <Alert kind="info">A matriz de {ano} está vazia: sem ela, as turmas não têm disciplinas e o diário não abre. <Link to="/gerencial/cadastros/matriz">Abrir a matriz curricular</Link>{quadro.matriz_anterior ? ` e use “Copiar de outro ano” (${quadro.matriz_anterior}).` : '.'}</Alert>}
      {quadro && quadro.choques.length > 0 && <Alert kind="info"><b>Professor em duas turmas na mesma hora:</b> {quadro.choques.slice(0, 5).join(' ')}{quadro.choques.length > 5 ? ` E mais ${quadro.choques.length - 5}.` : ''}</Alert>}
      <DataTable
        loading={carregando}
        cartoes
        rows={lista}
        rowKey={(d) => d.id}
        selectedKey={sel?.id}
        onSelect={setSel}
        onOpen={(d) => manut && setModal({ d })}
        cols={[
          { header: 'Disciplina', render: (d) => <b>{d.nome}</b> },
          { header: 'Sigla', width: 90, render: (d) => d.sigla },
          { header: `Professores em ${ano}`, render: (d) => {
            if (!quadro) return <span className="muted">…</span>;
            const r = resumoDe(d);
            return (
              <div className="disc-profs">
                <div>
                  {r.por.map(([nome, l]) => <div key={nome}>{nome}<small className="muted">: {l.join(', ')}</small></div>)}
                  {r.vagas > 0 && <div><span className="badge warn">{r.vagas === r.turmas ? 'Sem professor' : `${r.vagas} ${r.vagas === 1 ? 'turma' : 'turmas'} sem professor`}</span></div>}
                  {!r.turmas && <span className="muted">Fora da matriz de {ano}</span>}
                </div>
                <button className="btn btn-sm" aria-label={`Professores de ${d.nome}`} onClick={(e) => { e.stopPropagation(); setProfs(d); }}>{!manut || !r.turmas ? 'Ver' : r.por.length ? 'Alterar' : 'Escolher'}</button>
              </div>
            );
          } },
          { header: 'Séries na matriz', width: 130, render: (d) => d.usos_matriz },
          { header: 'Situação', width: 100, render: (d) => <span className={`badge ${d.ativo ? 'ok' : 'off'}`}>{d.ativo ? 'Ativa' : 'Inativa'}</span> },
        ]}
      />
      {profs && quadro && <ProfessoresModal quadro={quadro} disciplina={profs} podeCadastrar={novoProfessor} travado={!manut} onClose={() => setProfs(null)} onSaved={(q) => { setQuadro(q); setProfs(null); flash.ok(`Professores de ${profs.nome} gravados.`); }} />}
      {modal && <DisciplinaModal disciplina={modal.d} onClose={() => setModal(null)} onSaved={() => { setModal(null); flash.ok('Disciplina gravada.'); void carregar(); }} />}
    </>
  );
}

/** Professor de uma disciplina, turma por turma. */
function ProfessoresModal({ quadro, disciplina, podeCadastrar, travado, onClose, onSaved }: { quadro: Quadro; disciplina: Disciplina; podeCadastrar: boolean; travado: boolean; onClose: () => void; onSaved: (q: Quadro) => void }) {
  const nav = useNavigate();
  const linhas: LinhaProfessor[] = quadro.turmas.filter((x) => x.disciplinas.includes(disciplina.id)).map((x) => ({ turma_id: x.id, disciplina_id: disciplina.id, rotulo: nomeTurma(x), detalhe: x.turno }));
  const [valor, setValor] = useState<Escolhas>(() => escolhasDe(quadro, linhas));
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mudou = alteradas(quadro, linhas, valor);
  async function gravar() {
    setErro(''); setSalvando(true);
    try { onSaved(await api.put<Quadro>('/professores/turmas', { ano: quadro.ano, itens: mudou })); }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); } finally { setSalvando(false); }
  }
  return (
    <Modal title={`${disciplina.nome} em ${quadro.ano}`} onClose={onClose}
      footer={<><button className="btn" disabled={salvando} onClick={onClose}>{travado || !linhas.length ? 'Fechar' : 'Cancelar'}</button>{!travado && linhas.length > 0 && <button className="btn btn-primary" disabled={salvando || !mudou.length} onClick={() => void gravar()}>{salvando ? 'Gravando…' : 'Gravar'}</button>}</>}>
      <Alert>{erro}</Alert>
      {linhas.length > 0 ? <EscolhaProfessores quadro={quadro} linhas={linhas} valor={valor} onChange={(v) => { setErro(''); setValor(v); }} travado={travado} todas="O mesmo em todas as turmas" />
        : <Alert kind="info">{disciplina.nome} não está na matriz de {quadro.ano}, por isso nenhuma turma aparece aqui. <Link to="/gerencial/cadastros/matriz">Abrir a matriz curricular</Link></Alert>}
      {podeCadastrar && !travado && <button className="linklike" style={{ marginTop: 12 }} onClick={() => nav(`/gerencial/usuarios?novo=professor&disciplina=${disciplina.id}`)}>Cadastrar novo professor</button>}
    </Modal>
  );
}
