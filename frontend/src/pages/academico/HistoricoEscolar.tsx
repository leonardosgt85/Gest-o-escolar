import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth';
import Icon from '../../components/Icon';
import { Alert, Crumbs, Modal, useAvisoSaida, useFlash } from '../../components/ui';
import { enviarArquivo, type Estado as Matricula } from '../../lib/matriculas';
import './historico.css';
import './calendario.css';

interface Disc { nome: string; disciplina_id: number | null; nota: string; ch: string; duvida?: boolean; disciplina_csm?: string | null }
interface Ano { id?: number; serie_papel?: string; serie: string; ano: number | string; escola: string; cidade: string | null; uf: string | null; resultado: string | null; ch_total: string | null; frequencia: string | null; disciplinas: Disc[]; conferido_nome?: string | null; conferido_em?: string }
interface Estado {
  aluno: { id: number; nome: string; nascimento: string };
  ia_ligada: boolean;
  anexo: { id: number; arquivo: string; mime: string; ano: number } | null;
  leitura: { id: number; arquivo: string; mime: string; status: 'lendo' | 'rascunho' | 'falhou'; erro: string | null; avisos?: string[]; dados: { duvidas: string[]; anos: Ano[] } | null } | null;
  anos: Ano[];
  disciplinas: { id: number; nome: string }[];
  eventos: { id: number; titulo: string; detalhe: string | null; ocorrido_em: string; usuario: string | null }[];
}

const SERIES = [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}º ANO`), ...[1, 2, 3].map((n) => `${n}ª SÉRIE`)];
const quando = (s?: string) => (s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
const discVazia = (): Disc => ({ nome: '', disciplina_id: null, nota: '', ch: '' });
const anoVazio = (): Ano => ({ serie: '', ano: '', escola: '', cidade: '', uf: '', resultado: '', ch_total: '', frequencia: '', disciplinas: [discVazia()] });

function EditorAno({ v, disciplinas, onChange, travado }: { v: Ano; disciplinas: Estado['disciplinas']; onChange: (a: Ano) => void; travado?: boolean }) {
  const set = (k: keyof Ano, x: unknown) => onChange({ ...v, [k]: x });
  const setD = (i: number, x: Partial<Disc>) => onChange({ ...v, disciplinas: v.disciplinas.map((d, j) => (j === i ? { ...d, ...x } : d)) });
  const campo = (rot: string, k: keyof Ano, cls = '') => (
    <label className={`hist-campo ${cls}`}><span>{rot}</span><input className="input" disabled={travado} value={(v[k] as string | number | null) ?? ''} onChange={(e) => set(k, e.target.value)} /></label>
  );
  return (
    <div>
      {!v.serie && v.serie_papel && <Alert kind="info">No documento está escrito “{v.serie_papel}”. Escolha a série correspondente no sistema de 9 anos.</Alert>}
      <div className="hist-campos">
        <label className="hist-campo"><span>Série</span>
          <select className="input" disabled={travado} value={v.serie} onChange={(e) => set('serie', e.target.value)}>
            <option value="">Escolha</option>
            {SERIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        {campo('Ano letivo', 'ano')}
        {campo('Escola', 'escola', 'largo')}
        {campo('Cidade', 'cidade')}
        {campo('UF', 'uf')}
        {campo('Resultado', 'resultado')}
        {campo('Carga horária total', 'ch_total')}
        {campo('Frequência', 'frequencia')}
      </div>
      <div className="hist-rolagem">
        <table className="hist-tab">
          <thead><tr><th>Disciplina no documento</th><th className="csm">Na CSM</th><th>Nota</th><th>CH</th><th aria-label="Remover" /></tr></thead>
          <tbody>
            {v.disciplinas.map((d, i) => (
              <tr key={i} className={d.duvida ? 'duvida' : ''}>
                <td><input className="input" aria-label={`Disciplina ${i + 1}`} disabled={travado} value={d.nome} onChange={(e) => setD(i, { nome: e.target.value })} />{d.duvida && <small>Confira no documento</small>}</td>
                <td>
                  <select className="input" aria-label={`${d.nome || `Disciplina ${i + 1}`} na CSM`} disabled={travado} value={d.disciplina_id ?? ''} onChange={(e) => setD(i, { disciplina_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Não há na CSM</option>
                    {disciplinas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                  </select>
                </td>
                <td><input className="input curto" aria-label={`Nota de ${d.nome}`} disabled={travado} value={d.nota} onChange={(e) => setD(i, { nota: e.target.value, duvida: false })} /></td>
                <td><input className="input curto" aria-label={`Carga horária de ${d.nome}`} disabled={travado} value={d.ch} onChange={(e) => setD(i, { ch: e.target.value })} /></td>
                <td><button type="button" className="btn btn-sm" aria-label={`Remover ${d.nome || 'disciplina'}`} disabled={travado} onClick={() => onChange({ ...v, disciplinas: v.disciplinas.filter((_, j) => j !== i) })}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="btn btn-sm" disabled={travado} onClick={() => onChange({ ...v, disciplinas: [...v.disciplinas, discVazia()] })}>+ Disciplina</button>
    </div>
  );
}

// Histórico das escolas anteriores: a IA lê o documento, a secretaria confere ao lado do original e só então grava.
export default function HistoricoEscolar() {
  const { id } = useParams();
  const url = `/historico/aluno/${Number(id)}`;
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const matriculaId = Number(sp.get('matricula')) || null; // veio da matrícula: volta para ela no fim
  const { can } = useAuth();
  const flash = useFlash();
  const podeGravar = can('academico.alunos', 2);
  const [e, setE] = useState<Estado | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [rascunho, setRascunho] = useState<Ano[] | null>(null); // anos em conferência
  const [leituraId, setLeituraId] = useState<number | null>(null); // null = preenchimento à mão
  const [aba, setAba] = useState(0);
  const [ciente, setCiente] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [envio, setEnvio] = useState<File | 'anexo' | null>(null);
  const [descartar, setDescartar] = useState(false);
  const [mudanca, setMudanca] = useState<{ tipo: 'corrigir' | 'excluir'; ano: Ano; motivo: string; senha: string; erro: string } | null>(null);
  const [mat, setMat] = useState<Matricula | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  useAvisoSaida(sujo);

  const receber = useCallback((x: Estado) => {
    setE(x);
    if (x.leitura?.status === 'rascunho') {
      const l = x.leitura;
      setLeituraId((atual) => {
        if (atual !== l.id) { setRascunho(l.dados?.anos || []); setAba(0); setCiente(false); setSujo(false); }
        return l.id;
      });
    }
  }, []);
  useEffect(() => {
    api.get<Estado>(url).then((x) => {
      receber(x);
      // acabou de subir o histórico na matrícula: já abre a conferência
      if (sp.get('conferir') && podeGravar && x.anexo && !['lendo', 'rascunho'].includes(x.leitura?.status || '')) {
        if (x.ia_ligada) setEnvio('anexo'); else { setLeituraId(null); setRascunho([anoVazio()]); }
      }
    }).catch(flash.erro);
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  const carregarMat = useCallback(() => { if (matriculaId) api.get<Matricula>(`/matriculas/${matriculaId}`).then(setMat).catch(() => setMat(null)); }, [matriculaId]);
  useEffect(() => { if (e) window.dispatchEvent(new Event('historico-mudou')); }, [e, mat]); // o alerta do topo se atualiza na hora
  useEffect(carregarMat, [carregarMat, e]); // qualquer mudança no histórico pode exigir nova reconferência

  // enquanto a IA lê, acompanha sem precisar atualizar a página
  const lendo = e?.leitura?.status === 'lendo';
  useEffect(() => {
    if (!lendo) return undefined;
    const t = window.setInterval(() => { api.get<Estado>(url).then(receber).catch(() => {}); }, 3000);
    return () => window.clearInterval(t);
  }, [lendo, url, receber]);

  const limpar = () => { setRascunho(null); setLeituraId(null); setSujo(false); setCiente(false); setAba(0); };
  async function exec(fn: () => Promise<Estado>, ok?: string) {
    setOcupado(true);
    try { receber(await fn()); if (ok) flash.ok(ok); return true; } catch (er) { flash.erro(er); window.scrollTo({ top: 0, behavior: 'smooth' }); return false; } finally { setOcupado(false); }
  }
  async function enviar() {
    const o = envio;
    setEnvio(null);
    if (!o || !e) return;
    await exec(() => (o === 'anexo' ? api.post<Estado>(`${url}/leitura`, { documento_id: e.anexo?.id }) : enviarArquivo(`/api${url}/leitura?arquivo=${encodeURIComponent(o.name)}`, o)));
  }
  async function confirmar() {
    if (!rascunho) return;
    if (await exec(() => api.post<Estado>(`${url}/anos`, { leitura_id: leituraId, anos: rascunho, ciente }), 'Histórico conferido e gravado.')) { limpar(); window.scrollTo({ top: 0 }); if (matriculaId) nav(`/academico/matriculas/${matriculaId}`); }
  }
  async function reconferir() {
    setOcupado(true);
    try { setMat(await api.post<Matricula>(`/matriculas/${matriculaId}/historico/reconferir`)); flash.ok('Histórico reconferido.'); } catch (er) { flash.erro(er); } finally { setOcupado(false); window.scrollTo({ top: 0 }); }
  }
  async function descartarLeitura() {
    setDescartar(false);
    if (!leituraId && rascunho) { limpar(); return; }
    if (e?.leitura && await exec(() => api.del<Estado>(`${url}/leitura/${e.leitura?.id}`))) limpar();
  }
  async function gravarMudanca() {
    if (!mudanca || ocupado) return;
    setOcupado(true);
    const { tipo, ano, motivo, senha } = mudanca;
    try {
      receber(tipo === 'corrigir' ? await api.put<Estado>(`${url}/anos/${ano.id}`, { motivo, senha, ano }) : await api.post<Estado>(`${url}/anos/${ano.id}/excluir`, { motivo, senha }));
      setMudanca(null);
      flash.ok(tipo === 'corrigir' ? 'Correção gravada.' : 'Ano excluído do histórico.');
    } catch (er) { setMudanca({ ...mudanca, senha: '', erro: er instanceof Error ? er.message : 'Não foi possível gravar.' }); } finally { setOcupado(false); }
  }

  if (!e) return flash.msg ? <Alert kind="error">{flash.msg.text}</Alert> : <div className="empty">Carregando…</div>;
  const l = e.leitura;
  const conferindo = rascunho !== null && (leituraId === null || l?.status === 'rascunho');
  const avisos = leituraId ? l?.avisos || [] : [];
  const duvidas = leituraId ? l?.dados?.duvidas || [] : [];
  const nDuvidas = rascunho?.reduce((s, a) => s + a.disciplinas.filter((d) => d.duvida).length, 0) || 0;
  // ao lado dos dados fica o arquivo lido; sem leitura (à mão ou na reconferência), o anexo da matrícula
  const original = conferindo && leituraId && l ? { src: `/api${url}/leitura/${l.id}/arquivo`, mime: l.mime } : e.anexo && (conferindo || matriculaId) ? { src: `/api${url}/anexo/${e.anexo.id}`, mime: e.anexo.mime } : null;
  const daMatricula = mat && mat.aluno.id === e.aluno.id ? mat : null;
  const reconferindo = !conferindo && !lendo && !!daMatricula?.historico.exige && !daMatricula.historico.reconferencia;
  const painel = original && (
    <div className="card hist-doc">
      <div className="hist-doc-topo"><b>Documento original</b><a href={original.src} target="_blank" rel="noreferrer">Abrir em outra aba</a></div>
      {original.mime === 'application/pdf' ? <iframe title="Documento original" src={original.src} /> : <div className="hist-img"><img src={original.src} alt="Documento original" /></div>}
    </div>
  );
  const mudarAno = (i: number, a: Ano) => {
    setSujo(true);
    setRascunho((r) => {
      if (!r) return r;
      // ligou uma disciplina à da CSM: vale para os outros anos em que ela aparece sem ligação
      const antes = new Map(r[i].disciplinas.map((d) => [d.nome, d.disciplina_id]));
      const nova = a.disciplinas.find((d) => d.nome && d.disciplina_id && antes.has(d.nome) && antes.get(d.nome) !== d.disciplina_id);
      return r.map((x, j) => {
        if (j === i) return a;
        if (!nova || x.disciplinas.some((d) => d.disciplina_id === nova.disciplina_id)) return x;
        return { ...x, disciplinas: x.disciplinas.map((d) => (d.nome === nova.nome && !d.disciplina_id ? { ...d, disciplina_id: nova.disciplina_id } : d)) };
      });
    });
  };

  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Secretaria', to: '/secretaria' }, { label: 'Alunos', to: '/academico/alunos' }, { label: e.aluno.nome, to: `/academico/alunos/${e.aluno.id}/matriculas` }, { label: 'Histórico escolar' }]} />
          <h1>Histórico escolar</h1>
        </div>
        {!conferindo && e.anos.length > 0 && <button className="btn" onClick={() => nav(`/academico/relatorios/documentos?aluno=${e.aluno.id}`)}><Icon name="fileDown" size={15} /> Gerar histórico da CSM</button>}
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}

      {!conferindo && daMatricula && (daMatricula.historico.exige || daMatricula.historico.reconferencia) && !lendo && (
        <div className="card hist-reconferir">
          {daMatricula.historico.reconferencia
            ? <><h2 className="rd-h">Histórico reconferido</h2><p className="muted">Por {daMatricula.historico.reconferencia.por} em {quando(daMatricula.historico.reconferencia.em)}.</p></>
            : <><h2 className="rd-h">Reconferência</h2><p className="muted">{e.anos.length ? 'Quem valida a matrícula compara os anos abaixo com o documento e confirma.' : 'Nenhum ano foi registrado. Se o documento tem notas, importe ou preencha antes. Se é só uma declaração, confirme assim.'}</p></>}
          <div className="hist-acoes">
            {!daMatricula.historico.reconferencia && podeGravar && <button className="btn btn-primary" disabled={ocupado} onClick={() => void reconferir()}><Icon name="check" size={15} /> {e.anos.length ? 'Reconferi, está correto' : 'Documento sem notas'}</button>}
            <button className="btn" onClick={() => nav(`/academico/matriculas/${matriculaId}`)}><Icon name="back" size={15} /> Voltar para a matrícula</button>
          </div>
        </div>
      )}

      {!conferindo && podeGravar && (
        <div className="card">
          {lendo ? (
            <div role="status"><h2 className="rd-h">Lendo o documento…</h2><p className="muted" style={{ margin: 0 }}>Costuma levar de alguns segundos a 2 minutos. Você pode sair desta tela: a leitura continua.</p></div>
          ) : (
            <>
              <h2 className="rd-h">{e.anos.length ? 'Acrescentar anos' : 'Importar histórico da escola anterior'}</h2>
              {l?.status === 'falhou' && <Alert>{l.erro}</Alert>}
              {!e.ia_ligada && <Alert kind="info">A leitura automática não está configurada (KEY_GPT_API no servidor). Você pode preencher à mão.</Alert>}
              <div className="hist-acoes">
                {e.ia_ligada && e.anexo && <button className={`btn ${e.anos.length ? '' : 'btn-primary'}`} disabled={ocupado} onClick={() => setEnvio('anexo')}><Icon name="fileDown" size={15} /> Ler o anexo da matrícula {e.anexo.ano}</button>}
                {e.ia_ligada && <button className={`btn ${e.anexo || e.anos.length ? '' : 'btn-primary'}`} disabled={ocupado} onClick={() => arquivo.current?.click()}><Icon name="upload" size={15} /> Enviar arquivo</button>}
                <button className="btn" disabled={ocupado} onClick={() => { setLeituraId(null); setRascunho([anoVazio()]); setAba(0); }}><Icon name="edit" size={15} /> Preencher à mão</button>
              </div>
              <input ref={arquivo} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) setEnvio(f); }} />
            </>
          )}
        </div>
      )}

      {conferindo && rascunho && (
        <div className={painel ? 'hist-conferir' : ''}>
          {painel}
          <div className="card">
            <h2 className="rd-h">{leituraId ? 'Confira o que foi lido' : 'Preencher à mão'}</h2>
            {leituraId && <p className="muted" style={{ marginTop: 0 }}>A IA pode errar. Compare cada ano com o documento; nada foi gravado ainda.</p>}
            {avisos.length > 0 && (
              <Alert>
                <b>Este documento é mesmo de {e.aluno.nome}?</b>
                <ul className="imp-lista">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>
                <label className="hist-ciente"><input type="checkbox" checked={ciente} onChange={(ev) => setCiente(ev.target.checked)} /> Conferi: o documento é deste aluno</label>
              </Alert>
            )}
            {duvidas.length > 0 && <Alert kind="info"><b>A IA ficou em dúvida:</b><ul className="imp-lista">{duvidas.map((d, i) => <li key={i}>{d}</li>)}</ul></Alert>}
            <div className="hist-abas" role="tablist" aria-label="Anos">
              {rascunho.map((a, i) => (
                <button key={i} role="tab" aria-selected={aba === i} className={aba === i ? 'on' : ''} onClick={() => setAba(i)}>
                  {a.serie || a.serie_papel || 'Série?'}{a.ano ? ` · ${a.ano}` : ''}{(!a.serie || a.disciplinas.some((d) => d.duvida)) && leituraId ? <span className="hist-ponto" aria-label="conferir" /> : null}
                </button>
              ))}
              <button onClick={() => { setRascunho([...rascunho, anoVazio()]); setAba(rascunho.length); setSujo(true); }}>+ Ano</button>
            </div>
            {rascunho[aba] && <EditorAno v={rascunho[aba]} disciplinas={e.disciplinas} travado={ocupado || !podeGravar} onChange={(a) => mudarAno(aba, a)} />}
            {rascunho.length > 1 && <button type="button" className="lk hist-tirar" disabled={ocupado} onClick={() => { setRascunho(rascunho.filter((_, j) => j !== aba)); setAba(0); setSujo(true); }}>Tirar este ano da lista</button>}
            <div className="rd-acoes">
              <button className="btn" disabled={ocupado} onClick={() => (leituraId || sujo ? setDescartar(true) : limpar())}>{leituraId ? 'Descartar leitura' : 'Cancelar'}</button>
              <button className="btn btn-primary" disabled={ocupado || !podeGravar || (avisos.length > 0 && !ciente)} onClick={() => void confirmar()}><Icon name="check" size={15} /> {ocupado ? 'Gravando…' : `Confirmar ${rascunho.length === 1 ? '1 ano' : `${rascunho.length} anos`}`}</button>
            </div>
            {nDuvidas > 0 && <p className="muted" style={{ marginBottom: 0 }}>{nDuvidas === 1 ? '1 nota marcada' : `${nDuvidas} notas marcadas`} para conferir no documento.</p>}
          </div>
        </div>
      )}

      {!conferindo && (
        <div className={reconferindo && painel ? 'hist-conferir hist-topo' : ''}>
          {reconferindo && painel}
          <div>
          <h2 className="hist-titulo">Anos conferidos</h2>
          {!e.anos.length && <div className="card empty">Nenhum ano no histórico ainda.</div>}
          {e.anos.map((a) => (
            <details key={`${a.id}-${reconferindo}`} className="card hist-ano" open={reconferindo}>
              <summary><b>{a.serie} · {a.ano}</b><span>{a.escola}{a.cidade ? `, ${a.cidade}${a.uf ? `/${a.uf}` : ''}` : ''}</span>{a.resultado && <span className="chip info">{a.resultado}</span>}</summary>
              <div className="hist-rolagem">
                <table className="hist-tab leitura">
                  <thead><tr><th>Disciplina</th><th>Na CSM</th><th>Nota</th><th>CH</th></tr></thead>
                  <tbody>{a.disciplinas.map((d, i) => <tr key={i}><td>{d.nome}</td><td>{d.disciplina_csm || '—'}</td><td>{d.nota || '—'}</td><td>{d.ch || '—'}</td></tr>)}</tbody>
                </table>
              </div>
              <p className="muted">{[a.ch_total && `Carga horária total: ${a.ch_total}`, a.frequencia && `Frequência: ${a.frequencia}`, `Conferido por ${a.conferido_nome || 'usuário excluído'} em ${quando(a.conferido_em)}`].filter(Boolean).join(' · ')}</p>
              {podeGravar && <div className="hist-acoes">
                <button className="btn btn-sm" onClick={() => setMudanca({ tipo: 'corrigir', ano: structuredClone(a), motivo: '', senha: '', erro: '' })}><Icon name="edit" size={14} /> Corrigir</button>
                <button className="btn btn-sm" onClick={() => setMudanca({ tipo: 'excluir', ano: a, motivo: '', senha: '', erro: '' })}><Icon name="trash" size={14} /> Excluir</button>
              </div>}
            </details>
          ))}
          {e.eventos.length > 0 && (
            <details className="card hist-ano">
              <summary><b>Registro de alterações</b></summary>
              <ul className="hist-eventos">{e.eventos.map((x) => <li key={x.id}><b>{x.titulo}</b> <small>{quando(x.ocorrido_em)}{x.usuario ? ` · ${x.usuario}` : ''}</small>{x.detalhe && <div>{x.detalhe}</div>}</li>)}</ul>
            </details>
          )}
          </div>
        </div>
      )}

      {envio && (
        <Modal title="Enviar para leitura" onClose={() => setEnvio(null)} footer={<><button className="btn" onClick={() => setEnvio(null)}>Cancelar</button><button className="btn btn-primary" autoFocus onClick={() => void enviar()}>Enviar e ler</button></>}>
          <p style={{ marginTop: 0 }}><b>{envio === 'anexo' ? e.anexo?.arquivo : envio.name}</b> será enviado à OpenAI, empresa que fica fora do Brasil, só para ser lido.</p>
          <p>O documento tem dados pessoais do aluno. Enquanto a escola não aprovar esse envio, use apenas documentos fictícios.</p>
        </Modal>
      )}
      {descartar && (
        <Modal title={leituraId ? 'Descartar leitura?' : 'Descartar o que foi preenchido?'} onClose={() => setDescartar(false)} footer={<><button className="btn" onClick={() => setDescartar(false)}>Continuar conferindo</button><button className="btn btn-red" onClick={() => void descartarLeitura()}>Descartar</button></>}>
          <p style={{ margin: 0 }}>As correções feitas aqui serão perdidas.{leituraId ? ' Para importar de novo, será preciso outra leitura.' : ''}</p>
        </Modal>
      )}
      {mudanca && (
        <Modal wide={mudanca.tipo === 'corrigir'} title={`${mudanca.tipo === 'corrigir' ? 'Corrigir' : 'Excluir'} ${mudanca.ano.serie} · ${mudanca.ano.ano}`} onClose={() => !ocupado && setMudanca(null)}
          footer={<><button className="btn" disabled={ocupado} onClick={() => setMudanca(null)}>Cancelar</button><button className={`btn ${mudanca.tipo === 'corrigir' ? 'btn-primary' : 'btn-red'}`} form="form-mudanca" type="submit" disabled={ocupado || mudanca.motivo.trim().length < 10 || !mudanca.senha}>{ocupado ? 'Gravando…' : mudanca.tipo === 'corrigir' ? 'Gravar correção' : 'Excluir ano'}</button></>}>
          <form id="form-mudanca" onSubmit={(ev) => { ev.preventDefault(); void gravarMudanca(); }}>
            {mudanca.erro && <Alert>{mudanca.erro}</Alert>}
            {mudanca.tipo === 'corrigir' && <EditorAno v={mudanca.ano} disciplinas={e.disciplinas} travado={ocupado} onChange={(ano) => setMudanca({ ...mudanca, ano })} />}
            <label className="hist-campo" style={{ marginTop: 14 }}><span>Motivo</span><textarea className="input" rows={2} maxLength={500} value={mudanca.motivo} onChange={(ev) => setMudanca({ ...mudanca, motivo: ev.target.value })} /></label>
            <label className="hist-campo" style={{ marginTop: 10 }}><span>Sua senha</span><input className="input" type="password" autoComplete="current-password" value={mudanca.senha} onChange={(ev) => setMudanca({ ...mudanca, senha: ev.target.value })} /></label>
          </form>
        </Modal>
      )}
    </>
  );
}
