import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { ACESSO, useAuth } from '../../auth';
import { useAvisoSaida, useSujo, Crumbs, Alert, DataTable, FormSections, Modal, Tabs, useConfirmar, useFlash, type Section, useLimpaErro } from '../../components/ui';
import DisciplinaSelect from '../../components/DisciplinaSelect';
import PermissionEditor from '../../components/PermissionEditor';
import { fmtDataHora, lerArquivoComoDataUrl } from '../../lib/utils';

interface Usuario {
  id: number; nome_completo: string; email: string; nivel: string; situacao: string; grupo_id: number | null; grupo_nome: string | null;
  cargo: string | null; ultimo_acesso: string | null; [k: string]: any;
}

const NIVEIS = ['Administrador', 'Adm. Financeiro', 'Adm. Pedagógico', 'Usuário'];
const SIM_NAO = ['Não', 'Sim'];
// Comissão e "Outras informações" ainda não são aplicadas pelo sistema: ficam ocultas até serem usadas.
const MOSTRAR_NAO_APLICADOS = false;
const OUTRAS: [string, string][] = [
  ['exporta_excel', 'Exporta Relatórios para Excel'],
  ['acessa_ips_validos', 'Acessa apenas IPs válidos'],
  ['acessa_chat', 'Acessa chat de usuários'],
];

export default function Usuarios() {
  const { me, can } = useAuth();
  const manut = can('gerencial.usuarios', ACESSO.manutencao);
  const [lista, setLista] = useState<Usuario[]>([]);
  const [somenteAtivos, setSomenteAtivos] = useState(true);
  const [busca, setBusca] = useState('');
  const [sel, setSel] = useState<Usuario | null>(null);
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  // veio de "Disciplinas e professores": abre o cadastro já como professor e volta para lá ao gravar
  const professorNovo = sp.get('novo') === 'professor' && manut ? { professor: true, cargo: 'Professor(a)', disciplinas_ids: Number(sp.get('disciplina')) ? [Number(sp.get('disciplina'))] : [] } : null;
  const [modal, setModal] = useState<{ id?: number; inicial?: Record<string, any> } | null>(professorNovo ? { inicial: professorNovo } : null);
  const voltar = !!modal?.inicial;
  const fecharModal = () => { setModal(null); if (voltar) setSp({}, { replace: true }); };
  const flash = useFlash();
  const [carregando, setCarregando] = useState(true);
  const timer = useRef<number>();

  const carregar = () => api.get<Usuario[]>(`/usuarios${qs({ q: busca, somente_ativos: somenteAtivos ? '' : 'false' })}`).then(setLista).catch(flash.erro).finally(() => setCarregando(false));
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(carregar, 250);
    return () => window.clearTimeout(timer.current);
  }, [somenteAtivos, busca]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Administração', to: '/administracao' }, { label: 'Usuários' }]} />
          <h1>Usuários</h1>
        </div>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <div className="toolbar">
        {manut && <button className="btn btn-green" onClick={() => setModal({})}>Novo</button>}
        <button className="btn btn-orange" disabled={!sel} onClick={() => sel && setModal({ id: sel.id })}>{manut ? 'Editar' : 'Consultar'}</button>
        <label className="switch"><input type="checkbox" checked={somenteAtivos} onChange={(e) => setSomenteAtivos(e.target.checked)} /> Somente ativos</label>
        <div className="spacer" />
        <input className="input search" placeholder="Pesquisar…" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>
      <DataTable
        loading={carregando}
        rows={lista}
        rowKey={(u) => u.id}
        selectedKey={sel?.id}
        onSelect={setSel}
        onOpen={(u) => setModal({ id: u.id })}
        cols={[
          { header: 'Código', width: 80, render: (u) => u.id },
          { header: 'Nome completo', render: (u) => <b>{u.nome_completo}</b> },
          { header: 'E-mail (login)', render: (u) => u.email },
          { header: 'Cargo', render: (u) => u.cargo },
          { header: 'Professor', width: 90, render: (u) => (u.professor ? 'Sim' : '') },
          { header: 'Nível', render: (u) => u.nivel },
          { header: 'Situação', render: (u) => (u.situacao === 'Ativo' && u.expirado ? <span className="badge off" title={`Acesso expirou em ${String(u.data_limite).slice(0, 10).split('-').reverse().join('/')}`}>Expirado</span> : <span className={`badge ${u.situacao === 'Ativo' ? 'ok' : 'off'}`}>{u.situacao}</span>) },
          { header: 'Perfil de acesso', render: (u) => u.grupo_nome },
          { header: 'Último acesso', render: (u) => fmtDataHora(u.ultimo_acesso) },
        ]}
      />
      {modal && (
        <UsuarioModal
          id={modal.id}
          readOnly={!manut}
          souAdmin={me?.nivel === 'Administrador'}
          inicial={modal.inicial}
          onClose={() => (voltar ? nav('/gerencial/cadastros/disciplinas') : fecharModal())}
          onSaved={() => { if (voltar) { nav('/gerencial/cadastros/disciplinas'); return; } fecharModal(); flash.ok('Usuário gravado.'); carregar(); }}
        />
      )}
    </>
  );
}

function UsuarioModal({ id, inicial, readOnly, souAdmin, onClose, onSaved }: { id?: number; inicial?: Record<string, any>; readOnly: boolean; souAdmin: boolean; onClose: () => void; onSaved: () => void }) {
  const [aba, setAba] = useState(0);
  const [form, setForm] = useState<Record<string, any>>({ nivel: 'Usuário', situacao: 'Ativo', outras_informacoes: {}, permissoes_extras: {}, ...inicial });
  const { can } = useAuth();
  const { sujo, marcarSalvo } = useSujo(form);
  const aviso = useAvisoSaida(sujo && !readOnly);
  const fechar = () => void aviso.sair(onClose);
  const [grupos, setGrupos] = useState<{ id: number; nome: string }[]>([]);
  const [erro, setErro] = useState('');
  useLimpaErro(erro, () => setErro(''), form);
  const [salvando, setSalvando] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);
  const conf = useConfirmar();
  const [erroDisc, setErroDisc] = useState('');
  const blocoDisc = useRef<HTMLDivElement>(null);
  useLimpaErro(erroDisc, () => setErroDisc(''), form.disciplinas_ids);
  const irParaDisciplinas = () => window.setTimeout(() => blocoDisc.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);

  useEffect(() => {
    api.get<{ id: number; nome: string }[]>('/grupos').then((l) => {
      setGrupos(l);
      const doProfessor = inicial && l.find((g) => /^professor/i.test(g.nome)); // sem perfil, o professor entraria e não veria nada
      if (doProfessor) setForm((f) => (f.grupo_id ? f : { ...f, grupo_id: doProfessor.id }));
    }).catch(() => {});
    if (id) api.get(`/usuarios/${id}`).then((u) => { const f = { ...u, data_limite: u.data_limite || '', disciplinas_ids: u.disciplinas_ids || [] }; setForm(f); marcarSalvo(f); }).catch((e) => setErro(e.message));
  }, [id]);

  const dados: Section[] = [{
    fields: [
      { name: 'nome_completo', label: 'Nome completo', span: 2, required: true },
      { name: 'nivel', label: 'Nível', type: 'select', options: souAdmin ? NIVEIS : NIVEIS.filter((n) => n !== 'Administrador') },
      { name: 'situacao', label: 'Situação', type: 'select', options: ['Ativo', 'Inativo'], hint: 'Usuários não são excluídos, apenas inativados.' },
      { name: 'email', label: 'E-mail / Login', type: 'email', span: 2, required: true },
      { name: 'senha', label: id ? 'Nova senha (deixe em branco para manter)' : 'Senha', type: 'password', span: 2, required: !id, hint: 'Mínimo de 6 caracteres.' },
      { name: 'cargo', label: 'Cargo', span: 2 },
      { name: 'setor', label: 'Setor', span: 2 },
      { name: 'data_limite', label: 'Data limite para utilização', type: 'date', hint: 'O acesso expira nesta data.' },
      ...(MOSTRAR_NAO_APLICADOS ? [{ name: 'comissao_vendas', label: '% Comissão s/ vendas de cursos', type: 'number' as const }] : []),
    ],
  }];

  async function gravar() {
    setErro('');
    if (form.professor && !(form.disciplinas_ids || []).length) { // validação antes de enviar
      setAba(0); setErroDisc('Marque ao menos uma disciplina para o professor.'); irParaDisciplinas(); return;
    }
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
    if (form.data_limite && String(form.data_limite) < hoje) {
      const ok = await conf.pedir({ titulo: 'Data limite já passou', texto: <>A data limite (<b>{String(form.data_limite).split('-').reverse().join('/')}</b>) já passou. Com ela o usuário <b>não consegue entrar</b> no sistema e fica como “Expirado” na lista. Gravar mesmo assim?</>, confirmar: 'Gravar mesmo assim', cancelar: 'Voltar e corrigir' });
      if (!ok) { setAba(0); return; }
    }
    setSalvando(true);
    try {
      const corpo = { ...form };
      if (!corpo.senha) delete corpo.senha;
      if (id) await api.put(`/usuarios/${id}`, corpo);
      else await api.post('/usuarios', corpo);
      onSaved();
    } catch (e) { setErro(e instanceof Error ? e.message : String(e)); } finally { setSalvando(false); }
  }

  const outras = form.outras_informacoes || {};
  const abas = ['Dados cadastrais', ...(MOSTRAR_NAO_APLICADOS ? ['Outras Informações'] : []), 'Permissões extras'];

  return (
    <Modal title={id ? `Usuário ${id}` : inicial ? 'Novo professor' : 'Novo usuário'} onClose={fechar} wide
      footer={<>
        <button className="btn" onClick={fechar}>Fechar</button>
        {!readOnly && <button className="btn btn-primary" disabled={salvando} onClick={gravar}>{salvando ? 'Gravando…' : 'Gravar'}</button>}
      </>}>
      {conf.dialog}
      {aviso.dialog}
      <Alert>{erro}</Alert>
      <Tabs tabs={abas} active={aba} onChange={setAba} />
      {abas[aba] === 'Dados cadastrais' && (
        <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 300 }}>
            <FormSections sections={dados} form={form} setForm={setForm} readOnly={readOnly} />
            <div className="grid" style={{ marginTop: 12 }}>
              <div className="field span-2">
                <label>Perfil de acesso</label>
                <div className="pick-field">
                  <select className="input" disabled={readOnly} value={form.grupo_id ?? ''} onChange={(e) => setForm({ ...form, grupo_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Selecionar</option>
                    {grupos.map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}
                  </select>
                </div>
              </div>
              <div className="field span-4">
                <label id="lbl-prof">É professor?</label>
                <div className="radio-row" role="radiogroup" aria-labelledby="lbl-prof">
                  {[['Não', false], ['Sim', true]].map(([r, v]) => (
                    <label key={String(r)}><input type="radio" name="professor" disabled={readOnly} checked={!!form.professor === v} onChange={() => { setForm((f) => ({ ...f, professor: v, disciplinas_ids: v ? f.disciplinas_ids || [] : [] })); if (v) irParaDisciplinas(); }} /> {r}</label>
                  ))}
                </div>
              </div>
              {form.professor && (
                <div className="field span-4" ref={blocoDisc}>
                  <label>Disciplinas que leciona</label>
                  <Alert>{erroDisc}</Alert>
                  <DisciplinaSelect multiple value={form.disciplinas_ids || []} onChange={(v) => setForm((f) => ({ ...f, disciplinas_ids: typeof v === 'function' ? v(f.disciplinas_ids || []) : v }))} readOnly={readOnly} podeCriar={can('gerencial.usuarios', ACESSO.manutencao) || can('gerencial.cadastros', ACESSO.manutencao)} />
                  <small className="muted">As turmas de cada um são escolhidas em Estrutura da escola › Disciplinas e professores. É lá que o diário se baseia.</small>
                </div>
              )}
            </div>
          </div>
          <div>
            <div className="photo-box">{form.foto ? <img src={form.foto} alt="" /> : 'Sem foto'}</div>
            {!readOnly && (
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button className="btn btn-sm" onClick={() => arquivo.current?.click()}>Inserir Fotos</button>
                {form.foto && <button className="btn btn-sm" onClick={() => setForm({ ...form, foto: null })}>Excluir</button>}
                <input ref={arquivo} type="file" accept="image/*" hidden onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) try { setForm({ ...form, foto: await lerArquivoComoDataUrl(f, 320) }); } catch (er) { setErro((er as Error).message); }
                  e.target.value = '';
                }} />
              </div>
            )}
          </div>
        </div>
      )}
      {abas[aba] === 'Outras Informações' && (
        <div className="grid">
          {OUTRAS.map(([k, rotulo]) => (
            <div className="field span-2" key={k}>
              <label>{rotulo}</label>
              <select className="input" disabled={readOnly} value={outras[k] || 'Não'} onChange={(e) => setForm({ ...form, outras_informacoes: { ...outras, [k]: e.target.value } })}>
                {SIM_NAO.map((o) => <option key={o}>{o}</option>)}
              </select>
            </div>
          ))}
          <div className="span-4"><Alert kind="info">Estes indicadores são guardados no cadastro; a restrição por IP e a exportação para Excel ainda não são aplicadas pelo sistema.</Alert></div>
        </div>
      )}
      {abas[aba] === 'Permissões extras' && (
        <>
          <Alert kind="info">Permissões extras são somadas às do perfil de acesso (vale a mais permissiva). Em branco = usa só o perfil.</Alert>
          <PermissionEditor valores={form.permissoes_extras || {}} onChange={(v) => setForm({ ...form, permissoes_extras: v })} readOnly={readOnly} vazioLabel="— Usar o grupo —" />
        </>
      )}
    </Modal>
  );
}
