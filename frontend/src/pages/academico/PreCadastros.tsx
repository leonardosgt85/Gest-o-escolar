import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, qs } from '../../api';
import { useAuth } from '../../auth';
import { CamposAluno, CamposEndereco, CamposResponsavel, CamposTurma, type DadosPre, type TurmaPre } from '../../components/PreCadastroCampos';
import type { FichaMedica } from '../../components/FichaMedicaForm';
import Icon from '../../components/Icon';
import { Alert, Crumbs, DataTable, Modal, useConfirmar, useFlash } from '../../components/ui';
import { emAndamento, quando } from '../../lib/matriculas';
import { fmtData } from '../../lib/utils';
import { respostas } from './ConferenciaFinal';
import './historico.css';
import './matriculas.css';
import './calendario.css';

interface CupomOp { id: number; codigo: string; ano: number; percentual: number; motivo: string }
const nomeCupom = (c: CupomOp) => `${c.codigo}: ${c.percentual.toLocaleString('pt-BR')}% (${c.motivo})`;
interface Linha { id: number; ano: number; contato_nome: string; contato_email: string | null; status: string; aluno: string | null; serie: string | null; vencido: boolean; devolvido: boolean; acesso_em: string | null; enviado_em: string | null; created_at: string; aluno_id: number | null; matricula_id: number | null; mat_passo?: number | null; mat_status?: string | null }
interface Detalhe extends Linha {
  dados: DadosPre | null; turmas: TurmaPre[]; opcoes: Record<string, string[]>; devolucao: string | null; email_em: string | null; email_pronto: boolean; cupom: { codigo: string; percentual: number } | null; cupom_id: number | null; aviso?: string | null;
  docs: { chave: string; rotulo: string; id: number | null; enviado_em: string | null }[]; ficha_medica: FichaMedica;
  encontrados: { alunos: { id: number; nome_completo: string; data_nascimento: string }[]; pessoas: { quem: string; id: number; nome: string; diferencas: { rotulo: string; atual: string; novo: string }[] }[] };
}
const chip = (l: Linha): [string, string] => l.status === 'enviado' ? ['Conferir', 'warn'] : l.status === 'validado' ? (l.mat_status && emAndamento(l.mat_status) ? [`Matrícula: passo ${l.mat_passo} de 5`, 'info'] : ['Concluído', 'ok']) : l.status === 'descartado' ? ['Descartado', 'mute'] : l.vencido ? ['Link vencido', 'danger'] : l.devolvido ? ['Em ajuste', 'info'] : l.acesso_em ? ['Preenchendo', 'info'] : ['Link enviado', 'mute'];
async function copiarLink(id: number) { const { url } = await api.get<{ url: string }>(`/pre-cadastros/${id}/link`); try { await navigator.clipboard.writeText(url); return 'Link copiado. Envie à família por WhatsApp ou onde preferir.'; } catch { return `Copie o link: ${url}`; } }
const migalhas = [{ label: 'Secretaria', to: '/secretaria' }, { label: 'Alunos', to: '/academico/alunos' }];

/** Links de cadastro enviados às famílias de alunos novos e os que voltaram para conferir. */
export default function PreCadastros() {
  const nav = useNavigate(); const flash = useFlash();
  const [aba, setAba] = useState(''); const [itens, setItens] = useState<Linha[]>([]); const [carregando, setCarregando] = useState(true);
  const [novo, setNovo] = useState<{ nome: string; email: string; cupom: string; erro: string } | null>(null); const [cupons, setCupons] = useState<CupomOp[]>([]); const [ano, setAno] = useState<number | null>(null); const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(() => api.get<Linha[]>(`/pre-cadastros${qs({ situacao: aba })}`).then(setItens).catch(flash.erro).finally(() => setCarregando(false)), [aba]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCarregando(true); void carregar(); }, [carregar]);
  async function criar(modo: 'email' | 'link') {
    if (!novo || ocupado) return;
    setOcupado(true);
    try {
      const p = await api.post<Detalhe>('/pre-cadastros', { nome: novo.nome, email: novo.email, cupom_id: novo.cupom || null });
      setNovo(null);
      try { if (modo === 'email') { await api.post(`/pre-cadastros/${p.id}/email`); flash.ok(`Link enviado para ${p.contato_email}.`); } else flash.ok(await copiarLink(p.id)); } catch (e) { flash.erro(new Error(`O link foi criado, mas não foi enviado. ${(e as Error).message}`)); }
      await carregar();
    } catch (e) { setNovo({ ...novo, erro: (e as Error).message }); } finally { setOcupado(false); }
  }
  return (
    <>
      <div className="page-title"><div><Crumbs items={[...migalhas, { label: 'Pré-cadastros' }]} /><h1>Pré-cadastros</h1></div></div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <p className="muted" style={{ marginTop: 0 }}>A família do aluno novo preenche o cadastro pelo link e já segue para assinar e pagar. Você verifica tudo na conferência final. Só ficam em “Conferir” os casos que o sistema não pode decidir sozinho, como um aluno que parece já existir.</p>
      <div className="toolbar">
        <button className="btn btn-green" onClick={() => { setNovo({ nome: '', email: '', cupom: '', erro: '' }); setCupons([]); api.get<{ ano: number; ativo: boolean }[]>('/matriculas/anos-letivos').then((l) => { const ano = Math.max(0, ...l.filter((x) => x.ativo).map((x) => x.ano)); setAno(ano || null); return ano ? api.get<CupomOp[]>(`/cupons/valendo${qs({ ano })}`).then(setCupons) : undefined; }).catch(() => undefined); }}>Novo link</button>
        <div className="seg-group" role="group" aria-label="Situação">{[['', 'Em andamento'], ['encerrados', 'Encerrados']].map(([k, r]) => <button key={k} className={`seg${aba === k ? ' on' : ''}`} aria-pressed={aba === k} onClick={() => setAba(k)}>{r}</button>)}</div>
      </div>
      <DataTable loading={carregando} clickable rows={itens} rowKey={(l) => l.id} empty="Nenhum pré-cadastro aqui." onSelect={(l) => nav(l.matricula_id ? `/academico/matriculas/${l.matricula_id}` : `/academico/pre-cadastros/${l.id}`)} cols={[
        { header: 'Responsável', render: (l) => <button className="row-link" onClick={(e) => { e.stopPropagation(); nav(l.matricula_id ? `/academico/matriculas/${l.matricula_id}` : `/academico/pre-cadastros/${l.id}`); }}>{l.contato_nome}</button> },
        { header: 'Aluno', render: (l) => l.aluno || '—' }, { header: 'Série', render: (l) => l.serie || '—' }, { header: 'Ano', render: (l) => l.ano },
        { header: 'Situação', render: (l) => { const [r, k] = chip(l); return <span className={`chip ${k}`}>{r}</span>; } },
        { header: 'Desde', render: (l) => quando(l.enviado_em || l.created_at) },
      ]} />
      {novo && (
        <Modal title={`Link de pré-cadastro${ano ? ` ${ano}` : ''}`} onClose={() => !ocupado && setNovo(null)} footer={<><button className="btn" disabled={ocupado || novo.nome.trim().length < 2} onClick={() => void criar('link')}><Icon name="link" size={15} /> Criar e copiar link</button><button className="btn btn-accent" disabled={ocupado || novo.nome.trim().length < 2 || !novo.email.trim()} onClick={() => void criar('email')}><Icon name="send" size={15} /> {ocupado ? 'Enviando…' : 'Enviar por e-mail'}</button></>}>
          {novo.erro && <Alert>{novo.erro}</Alert>}
          <div className="field"><label htmlFor="pc-nome">Nome do responsável</label><input id="pc-nome" className="input" autoFocus maxLength={150} value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value, erro: '' })} /></div>
          <div className="field" style={{ marginTop: 12 }}><label htmlFor="pc-email">E-mail</label><input id="pc-email" className="input" type="email" maxLength={150} value={novo.email} onChange={(e) => setNovo({ ...novo, email: e.target.value, erro: '' })} /><div className="hint">Sem e-mail, copie o link e mande pelo WhatsApp. O link é de uma família só e vale 30 dias.</div></div>
          {cupons.length > 0 && <div className="field" style={{ marginTop: 12 }}><label htmlFor="pc-cupom">Desconto (opcional)</label><select id="pc-cupom" className="input" value={novo.cupom} onChange={(e) => setNovo({ ...novo, cupom: e.target.value, erro: '' })}><option value="">Sem cupom</option>{cupons.map((c) => <option key={c.id} value={c.id}>{nomeCupom(c)}</option>)}</select><div className="hint">A família já vê o valor com desconto. Ela também pode digitar um cupom no cadastro.</div></div>}
        </Modal>
      )}
    </>
  );
}

/** Conferência: tudo que a família enviou, editável, e os três caminhos: validar, devolver ou descartar. */
export function PreCadastroConferir() {
  const { id = '' } = useParams(); const nav = useNavigate(); const flash = useFlash(); const conf = useConfirmar(); const { can } = useAuth();
  const [p, setP] = useState<Detalhe | null>(null); const [d, setD] = useState<DadosPre | null>(null);
  const [ocupado, setOcupado] = useState(false); const [atualizar, setAtualizar] = useState(false);
  const [devolucao, setDevolucao] = useState<string | null>(null); const [cupons, setCupons] = useState<CupomOp[]>([]);
  const url = `/pre-cadastros/${id}`;
  const receber = (r: Detalhe) => { setP(r); setD(r.dados); };
  useEffect(() => { api.get<Detalhe>(url).then(receber).catch(flash.erro); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (p?.ano) api.get<CupomOp[]>(`/cupons/valendo${qs({ ano: p.ano })}`).then(setCupons).catch(() => undefined); }, [p?.ano]);
  async function exec(fn: () => Promise<void>) { flash.clear(); setOcupado(true); try { await fn(); } catch (e) { flash.erro(e); window.scrollTo({ top: 0 }); } finally { setOcupado(false); } }
  if (!p) return flash.msg ? <Alert>{flash.msg.text}</Alert> : <div className="empty">Carregando…</div>;
  const conferir = p.status === 'enviado'; const mudou = !!d && JSON.stringify(d) !== JSON.stringify(p.dados);
  const podeValidar = can('academico.alunos', 2) && can('academico.pessoas', 2);
  async function validar(repetido = false): Promise<void> {
    try {
      const r = await api.post<{ matricula_id: number; email: string | null; aviso: string | null }>(`${url}/validar`, { dados: d, atualizar, repetido });
      nav(`/academico/matriculas/${r.matricula_id}`, { state: r.email ? { ok: `Cadastro validado. O link para assinar foi enviado para ${r.email}.` } : { info: `Cadastro validado, mas a família não foi avisada. ${r.aviso} Envie o link pelo passo Documentos.` } });
    } catch (e) {
      const pedeConfirmar = e instanceof ApiError && !!e.data.confirmar;
      if (pedeConfirmar && await conf.pedir({ titulo: 'Aluno repetido?', texto: <>{(e as Error).message} Se for outra criança, continue. Se for a mesma, volte e use a rematrícula.</>, confirmar: 'É outra criança' })) return validar(true);
      if (!pedeConfirmar) throw e;
    }
  }
  const props = d && { d, onChange: setD, opcoes: p.opcoes, travado: ocupado || !conferir };
  const [rotulo, kind] = chip(p);
  const faltam = p.docs.filter((x) => !x.id);
  return (
    <>
      {conf.dialog}
      <div className="page-title"><div><Crumbs items={[...migalhas, { label: 'Pré-cadastros', to: '/academico/pre-cadastros' }, { label: p.contato_nome }]} /><h1>{d?.aluno.nome_completo || p.contato_nome} <span className={`chip ${kind}`} style={{ verticalAlign: 'middle' }}>{rotulo}</span></h1></div></div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {p.status === 'aberto' && (
        <div className="card" style={{ marginBottom: 14 }}>
          <b>{p.vencido ? 'O link venceu.' : p.devolucao ? 'Devolvido à família para ajuste.' : 'Com a família.'}</b> <span className="muted">{p.vencido ? 'Copiar ou reenviar dá mais 30 dias.' : p.acesso_em ? `Abriu o link em ${quando(p.acesso_em)}.` : 'Ainda não abriu o link.'}{p.email_em ? ` E-mail enviado em ${quando(p.email_em)}.` : ''}</span>
          {p.devolucao && <p style={{ whiteSpace: 'pre-line' }}>{p.devolucao}</p>}
          <div className="rd-acoes" style={{ justifyContent: 'flex-start' }}>
            {p.contato_email && <button className="btn" disabled={ocupado} onClick={() => void exec(async () => { receber(await api.post<Detalhe>(`${url}/email`)); flash.ok(`Link enviado para ${p.contato_email}.`); })}><Icon name="send" size={15} /> Enviar por e-mail</button>}
            <button className="btn" disabled={ocupado} onClick={() => void exec(async () => { const t = await copiarLink(p.id); receber(await api.get<Detalhe>(url)); flash.ok(t); })}><Icon name="link" size={15} /> Copiar link</button>
          </div>
        </div>
      )}
      {['validado', 'descartado'].includes(p.status) && <Alert kind="info">{p.status === 'validado' ? 'Cadastro já validado.' : 'Pré-cadastro descartado. Os dados foram apagados.'}</Alert>}
      {conferir && p.encontrados.alunos.map((a) => <Alert key={a.id} kind="info"><b>Este aluno pode já estar cadastrado:</b> {a.nome_completo}, {fmtData(a.data_nascimento)} (código {a.id}). Se for a mesma criança, descarte e use a rematrícula.</Alert>)}
      {conferir && p.encontrados.pessoas.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          {p.encontrados.pessoas.map((x) => <div key={x.id}><b>{x.nome} já está no sistema.</b> <span className="muted">{x.diferencas.length ? 'O que a família escreveu diferente:' : 'Os dados são os mesmos.'}</span>{x.diferencas.length > 0 && <ul className="imp-lista">{x.diferencas.map((y) => <li key={y.rotulo}>{y.rotulo}: {y.atual} → <b>{y.novo}</b></li>)}</ul>}</div>)}
          {p.encontrados.pessoas.some((x) => x.diferencas.length) && <label className="hist-ciente"><input type="checkbox" checked={atualizar} onChange={(e) => setAtualizar(e.target.checked)} /> Atualizar o cadastro com o que a família escreveu</label>}
        </div>
      )}
      {props && <>
        <section className="card pre-bloco"><h2 className="rd-h">Aluno</h2><CamposAluno {...props} /></section>
        <section className="card pre-bloco"><h2 className="rd-h">Responsável que assina</h2><CamposResponsavel quem="resp" escola {...props} /></section>
        {(d!.outro.nome || conferir) && <section className="card pre-bloco"><h2 className="rd-h">Segundo responsável <small className="muted">(opcional)</small></h2><CamposResponsavel quem="outro" escola {...props} /></section>}
        <section className="card pre-bloco"><h2 className="rd-h">Endereço</h2><CamposEndereco {...props} /></section>
        <section className="card pre-bloco"><h2 className="rd-h">Série e turno em {p.ano}</h2><CamposTurma d={d!} onChange={setD} turmas={p.turmas} cupom={p.cupom} travado={ocupado || !conferir} />
          {(cupons.length > 0 || p.cupom) && <div className="field" style={{ maxWidth: 420, marginTop: 10 }}><label htmlFor="pc-cup">Cupom de desconto</label><select id="pc-cup" className="input" disabled={ocupado} value={p.cupom_id ?? ''} onChange={(e) => { const v = e.target.value; void exec(async () => { const r = await api.put<Detalhe>(`${url}/cupom`, { cupom_id: v || null }); setP(r); }); }}><option value="">Sem cupom</option>{p.cupom && !cupons.some((c) => c.id === p.cupom_id) && <option value={p.cupom_id!}>{p.cupom.codigo} (não vale mais)</option>}{cupons.map((c) => <option key={c.id} value={c.id}>{nomeCupom(c)}</option>)}</select></div>}</section>
        <section className="card pre-bloco"><h2 className="rd-h">Documentos</h2>
          {p.docs.map((x) => <div key={x.chave} className="cf-doc"><span><b>{x.rotulo}</b><small>{x.id ? `Enviado em ${quando(x.enviado_em)}` : 'Não enviado'}</small></span>{x.id && <a className="btn btn-sm" href={`/api${url}/documentos/${x.id}`} target="_blank" rel="noreferrer">Ver</a>}</div>)}
          {conferir && faltam.length > 0 && <p className="muted" style={{ marginBottom: 0 }}>O que falta pode ser enviado ou dispensado depois, na matrícula.</p>}
        </section>
        <section className="card pre-bloco"><h2 className="rd-h">Ficha médica</h2>{p.ficha_medica.dados ? <details><summary>Ver respostas</summary><div className="cf-linhas" style={{ marginTop: 8 }}>{respostas(p.ficha_medica).map(([k, v]) => <div key={k}><span>{k}</span><b>{v || '—'}</b></div>)}</div></details> : <p className="muted">Não preenchida.</p>}</section>
      </>}
      {['aberto', 'enviado'].includes(p.status) && (
        <div className="rd-acoes" style={{ marginTop: 14 }}>
          <button className="btn btn-danger" disabled={ocupado} onClick={() => void exec(async () => { if (!(await conf.pedir({ titulo: 'Descartar pré-cadastro?', texto: 'O link deixa de funcionar e tudo que a família enviou é apagado.', confirmar: 'Descartar', perigo: true }))) return; await api.del(url); nav('/academico/pre-cadastros'); })}>Descartar</button>
          {conferir && <>
            <button className="btn" disabled={ocupado} onClick={() => setDevolucao('')}>Devolver para ajuste</button>
            {mudou && <button className="btn" disabled={ocupado} onClick={() => void exec(async () => { receber(await api.put<Detalhe>(url, { dados: d })); flash.ok('Correções salvas.'); })}>Salvar correções</button>}
            <button className="btn btn-primary" disabled={ocupado || !podeValidar} title={podeValidar ? undefined : 'Precisa de permissão para alterar alunos e responsáveis'} onClick={() => void exec(() => validar())}><Icon name="check" size={15} /> {ocupado ? 'Validando…' : 'Validar e iniciar matrícula'}</button>
          </>}
        </div>
      )}
      {devolucao !== null && (
        <Modal title="Devolver para ajuste" onClose={() => !ocupado && setDevolucao(null)} footer={<><button className="btn" disabled={ocupado} onClick={() => setDevolucao(null)}>Cancelar</button><button className="btn btn-primary" disabled={ocupado || devolucao.trim().length < 10} onClick={() => void exec(async () => { const r = await api.post<Detalhe>(`${url}/devolver`, { motivo: devolucao }); setDevolucao(null); receber(r); if (r.aviso) flash.erro(new Error(`Devolvido, mas o e-mail não foi enviado. ${r.aviso}`)); else flash.ok('Devolvido. A família foi avisada por e-mail.'); })}>Devolver</button></>}>
          <div className="field"><label htmlFor="pc-dev">O que a família precisa corrigir</label><textarea id="pc-dev" className="input" rows={4} autoFocus maxLength={1000} value={devolucao} onChange={(e) => setDevolucao(e.target.value)} /><div className="hint">A família vai ler este texto. O que ela já preencheu continua no link.</div></div>
        </Modal>
      )}
    </>
  );
}
