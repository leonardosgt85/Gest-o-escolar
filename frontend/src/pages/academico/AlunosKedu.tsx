import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { horario } from '../../components/SeloBaixa';
import { Alert, Crumbs, DataTable, Modal, useFlash } from '../../components/ui';
import './matriculas.css';
import './dashboard.css';
import './baixas.css';

interface Aqui { matricula_id: number; aluno: string; serie: string | null; turno: string | null; turma: string | null; registro: string; erro: string | null }
interface Diferente extends Aqui { kedu_id: number; diferencas: { campo: string; aqui: string; la: string; manual?: boolean }[] }
interface SoLa { kedu_id: number; aluno: string; registro: string; serie: string | null; turno: string | null; turma: string | null; responsavel: string | null; encerrada: string | null; sugestao: number | null }
interface Resultado { iguais: number; total_aqui: number; total_la: number; andamento: Aqui[]; so_aqui: Aqui[]; so_la: SoLa[]; diferentes: Diferente[] }
interface Dados { ligada: boolean; ano: number; anos: number[]; feita_em: string | null; resultado: Resultado | null }
type Aba = 'so_aqui' | 'diferentes' | 'so_la' | 'andamento';
const ABAS: [Aba, string, string][] = [
  ['so_aqui', 'Faltam na Kedu', 'Efetivados aqui que não estão na Kedu. Envie para a relação ficar igual.'],
  ['diferentes', 'Com diferença', 'Estão nos dois, com algum dado diferente. Corrigir leva para a Kedu o que está aqui.'],
  ['so_la', 'Só na Kedu', 'Estão na Kedu e não foram achados aqui. Ligue ao aluno certo ou cancele lá.'],
  ['andamento', 'Em andamento', 'Já assinaram e ainda não foram efetivados. Estão na Kedu por causa do contrato: não é divergência.'],
];
const ENCERRADA: Record<string, string> = { cancelada: 'Cancelada aqui', transferida: 'Transferida aqui', nao_renovou: 'Não renovou aqui' };
const local = (x: { serie: string | null; turma: string | null; turno: string | null }) => [[x.serie, x.turma].filter(Boolean).join(' '), x.turno].filter(Boolean).join(' · ');

/** Relação de alunos: a da escola e a da Kedu, lado a lado. */
export default function AlunosKedu() {
  const { can } = useAuth();
  const podeGravar = can('academico.alunos', 2);
  const flash = useFlash();
  const [sp, setSp] = useSearchParams();
  const [d, setD] = useState<Dados | null>(null);
  const [ocupado, setOcupado] = useState<{ texto: string; id: number | null; lote?: boolean } | null>(null);
  const [ligando, setLigando] = useState<{ k: SoLa; escolha: string } | null>(null);
  const [cancelando, setCancelando] = useState<{ k: SoLa; motivo: string } | null>(null);
  const [erroModal, setErroModal] = useState('');
  const parar = useRef(false);
  const ano = sp.get('ano') || '';
  const carregar = useCallback(() => api.get<Dados>(`/relacao-kedu${qs({ ano })}`).then(setD), [ano]);
  useEffect(() => { setD(null); carregar().catch(flash.erro); return () => { parar.current = true; }; }, [carregar]); // eslint-disable-line react-hooks/exhaustive-deps
  const r = d?.resultado;
  const aba = (ABAS.find(([k]) => k === sp.get('aba')) || ABAS.find(([k]) => r && r[k].length > 0) || ABAS[0])[0];
  const ir = (k: Aba) => setSp({ ...(ano ? { ano } : {}), aba: k }, { replace: true });

  const comparar = async () => { setD(await api.post<Dados>('/relacao-kedu/comparar', { ano: d!.ano })); };
  async function pedirComparacao() {
    flash.clear(); setOcupado({ texto: 'Comparando com a Kedu…', id: null });
    try { await comparar(); flash.ok('Comparação feita.'); } catch (e) { flash.erro(e); } finally { setOcupado(null); }
  }
  /** Um aluno por vez; no fim, compara de novo para mostrar o que restou. */
  async function resolver(acao: 'enviar' | 'corrigir', ids: number[]) {
    flash.clear(); parar.current = false; let feitos = 0; const erros: string[] = [];
    const lista = [...(r?.so_aqui || []), ...(r?.diferentes || [])];
    for (const [i, id] of ids.entries()) {
      if (parar.current) break;
      setOcupado({ texto: ids.length > 1 ? `${acao === 'enviar' ? 'Enviando' : 'Corrigindo'} ${i + 1} de ${ids.length}…` : 'Aguarde…', id, lote: ids.length > 1 });
      try { await api.post(`/relacao-kedu/${id}/${acao}`); feitos += 1; } catch (e) { erros.push(`${lista.find((x) => x.matricula_id === id)?.aluno}: ${(e as Error).message}`); if (erros.length >= 3 && !feitos) break; }
    }
    setOcupado({ texto: 'Conferindo o resultado…', id: null });
    try { await comparar(); } catch (e) { erros.push((e as Error).message); }
    setOcupado(null);
    const ok = `${feitos} ${feitos === 1 ? 'aluno' : 'alunos'} ${acao === 'enviar' ? (feitos === 1 ? 'enviado' : 'enviados') : (feitos === 1 ? 'corrigido' : 'corrigidos')}.`;
    if (erros.length) flash.erro(new Error(`${feitos ? `${ok} ` : ''}${erros.slice(0, 3).join(' · ')}${erros.length > 3 ? ` · e mais ${erros.length - 3}` : ''}`)); else flash.ok(ok);
  }
  async function naKedu(acao: 'ligar' | 'cancelar', k: SoLa, corpo: object, ok: string) {
    setErroModal(''); setOcupado({ texto: 'Aguarde…', id: null });
    try { await api.post(`/relacao-kedu/na-kedu/${k.kedu_id}/${acao}`, { ano: d!.ano, ...corpo }); setLigando(null); setCancelando(null); await comparar(); flash.ok(ok); } catch (e) { setErroModal((e as Error).message); } finally { setOcupado(null); }
  }
  const aluno = { header: 'Aluno', render: (x: Aqui | SoLa) => <span className="db-dois"><b>{x.aluno}</b><small>Matrícula {x.registro}{local(x) && ` · ${local(x)}`}</small></span> };
  const abrir = (x: Aqui) => <Link className="btn btn-sm" to={`/academico/matriculas/${x.matricula_id}`} aria-label={`Abrir a matrícula de ${x.aluno}`}>Matrícula</Link>;
  const emLote = !podeGravar || !r ? null : aba === 'so_aqui' && r.so_aqui.length > 1 ? { acao: 'enviar' as const, ids: r.so_aqui.map((x) => x.matricula_id), nome: 'Enviar todos' }
    : aba === 'diferentes' && r.diferentes.filter((x) => !x.diferencas.some((y) => y.manual)).length > 1 ? { acao: 'corrigir' as const, ids: r.diferentes.filter((x) => !x.diferencas.some((y) => y.manual)).map((x) => x.matricula_id), nome: 'Corrigir todos' } : null;
  return (
    <>
      <div className="page-title"><div><Crumbs items={[{ label: 'Secretaria', to: '/secretaria' }, { label: 'Alunos na Kedu' }]} /><h1>Alunos na Kedu</h1></div></div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {!d && !flash.msg && <p className="muted" role="status">Carregando…</p>}
      {d && (
        <>
          <div className="bx-conf">
            <div>
              <b>{r ? `${r.total_aqui} ${r.total_aqui === 1 ? 'efetivado' : 'efetivados'} aqui, ${r.total_la} ${r.total_la === 1 ? 'matrícula' : 'matrículas'} na Kedu` : `Ainda não comparado em ${d.ano}`}</b>
              <p>{r ? `${r.iguais} ${r.iguais === 1 ? 'igual' : 'iguais'}${r.andamento.length ? `, ${r.andamento.length} em andamento` : ''}. Comparado em ${horario(d.feita_em!)}. ` : ''}O sistema compara sozinho toda madrugada, nos anos abertos.</p>
            </div>
            <select className="input" style={{ width: 'auto' }} aria-label="Ano letivo" disabled={!!ocupado} value={d.ano} onChange={(e) => setSp({ ano: e.target.value }, { replace: true })}>{d.anos.map((a) => <option key={a}>{a}</option>)}</select>
            {podeGravar && d.ligada && <button className="btn btn-primary" disabled={!!ocupado} onClick={() => void pedirComparacao()}>{ocupado && !ocupado.id && !ligando && !cancelando ? ocupado.texto : 'Comparar agora'}</button>}
          </div>
          {!d.ligada && <Alert kind="info">A Kedu não está configurada neste servidor.</Alert>}
          {r && (
            <>
              <div className="seg-group" role="group" aria-label="Situação" style={{ marginBottom: 12 }}>
                {ABAS.map(([k, nome]) => <button key={k} className={`seg${aba === k ? ' on' : ''}`} aria-pressed={aba === k} onClick={() => ir(k)}>{nome}<small>{r[k].length}</small></button>)}
              </div>
              <p className="muted" style={{ marginTop: 0 }}>{ABAS.find(([k]) => k === aba)![2]}</p>
              {(emLote || ocupado?.lote) && <div className="toolbar">{ocupado?.lote ? <><span role="status">{ocupado.texto}</span><button className="btn" onClick={() => { parar.current = true; }}>Parar</button></> : <button className="btn btn-primary" disabled={!!ocupado} onClick={() => void resolver(emLote!.acao, emLote!.ids)}>{emLote!.nome} ({emLote!.ids.length})</button>}</div>}
              {(aba === 'so_aqui' || aba === 'andamento') && <DataTable cartoes rows={r[aba]} rowKey={(x) => x.matricula_id} empty={aba === 'so_aqui' ? 'Nenhum aluno falta na Kedu.' : 'Nenhuma matrícula em andamento na Kedu.'} cols={[
                aluno,
                { header: 'Situação', render: (x) => (x.erro ? <div className="bx-motivo">{x.erro}</div> : aba === 'so_aqui' ? 'Não enviado' : 'Aguardando a efetivação') },
                { header: 'Ações', render: (x) => <span className="db-acoes">{podeGravar && aba === 'so_aqui' && <button className="btn btn-sm btn-primary" disabled={!!ocupado} aria-label={`Enviar ${x.aluno} para a Kedu`} onClick={() => void resolver('enviar', [x.matricula_id])}>{ocupado?.id === x.matricula_id ? 'Enviando…' : 'Enviar'}</button>}{abrir(x)}</span> },
              ]} />}
              {aba === 'diferentes' && <DataTable cartoes rows={r.diferentes} rowKey={(x) => x.matricula_id} empty="Nenhuma diferença." cols={[
                aluno,
                { header: 'Diferenças', render: (x) => <ul className="ak-dif">{x.diferencas.map((y) => <li key={y.campo}><b>{y.campo}</b><span>Aqui: {y.aqui}</span><span>Kedu: {y.la}</span>{y.manual && <em>Muda quem paga as parcelas: resolva direto com a Kedu.</em>}</li>)}</ul> },
                { header: 'Ações', render: (x) => <span className="db-acoes">{podeGravar && !x.diferencas.some((y) => y.manual) && <button className="btn btn-sm btn-primary" disabled={!!ocupado} aria-label={`Corrigir ${x.aluno} na Kedu`} onClick={() => void resolver('corrigir', [x.matricula_id])}>{ocupado?.id === x.matricula_id ? 'Corrigindo…' : 'Corrigir na Kedu'}</button>}{abrir(x)}</span> },
              ]} />}
              {aba === 'so_la' && <DataTable cartoes rows={r.so_la} rowKey={(x) => x.kedu_id} empty="Nenhum aluno sobra na Kedu." cols={[
                aluno,
                { header: 'Responsável', render: (x) => x.responsavel || '—' },
                { header: 'Aqui', render: (x) => (x.encerrada ? ENCERRADA[x.encerrada] : x.sugestao ? 'Há um aluno com o mesmo nome' : 'Não encontrado') },
                { header: 'Ações', render: (x) => podeGravar && <span className="db-acoes">{!x.encerrada && r.so_aqui.length > 0 && <button className="btn btn-sm" disabled={!!ocupado} aria-label={`Ligar ${x.aluno} a um aluno daqui`} onClick={() => { setErroModal(''); setLigando({ k: x, escolha: x.sugestao ? String(x.sugestao) : '' }); }}>É aluno daqui</button>}<button className="btn btn-sm btn-danger" disabled={!!ocupado} aria-label={`Cancelar ${x.aluno} na Kedu`} onClick={() => { setErroModal(''); setCancelando({ k: x, motivo: '' }); }}>Cancelar na Kedu</button></span> },
              ]} />}
            </>
          )}
        </>
      )}
      {ligando && r && (
        <Modal title="Ligar ao aluno daqui" onClose={() => !ocupado && setLigando(null)} footer={<><button className="btn" disabled={!!ocupado} onClick={() => setLigando(null)}>Voltar</button><button className="btn btn-primary" disabled={!!ocupado || !ligando.escolha} onClick={() => void naKedu('ligar', ligando.k, { matricula_id: Number(ligando.escolha) }, 'Aluno ligado. Se houver diferença de dados, ela aparece em "Com diferença".')}>{ocupado ? 'Ligando…' : 'Ligar'}</button></>}>
          {erroModal && <Alert kind="error">{erroModal}</Alert>}
          <p style={{ marginTop: 0 }}>Na Kedu: <b>{ligando.k.aluno}</b>, matrícula {ligando.k.registro}{local(ligando.k) && `, ${local(ligando.k)}`}{ligando.k.responsavel && `, responsável ${ligando.k.responsavel}`}.</p>
          <div className="field"><label htmlFor="ak-l">Aluno daqui</label><select className="input" id="ak-l" value={ligando.escolha} onChange={(e) => setLigando({ ...ligando, escolha: e.target.value })}><option value="">Selecione…</option>{r.so_aqui.map((x) => <option key={x.matricula_id} value={x.matricula_id}>{x.aluno} · {local(x)}</option>)}</select></div>
        </Modal>
      )}
      {cancelando && (
        <Modal title="Cancelar na Kedu" onClose={() => !ocupado && setCancelando(null)} footer={<><button className="btn" disabled={!!ocupado} onClick={() => setCancelando(null)}>Voltar</button><button className="btn btn-danger" disabled={!!ocupado || cancelando.motivo.trim().length < 5} onClick={() => void naKedu('cancelar', cancelando.k, { motivo: cancelando.motivo }, 'Matrícula cancelada na Kedu.')}>{ocupado ? 'Cancelando…' : 'Cancelar na Kedu'}</button></>}>
          {erroModal && <Alert kind="error">{erroModal}</Alert>}
          <p style={{ marginTop: 0 }}>A matrícula de <b>{cancelando.k.aluno}</b> ({cancelando.k.registro}) deixa de valer na Kedu. Isto não é desfeito por aqui. Confira antes se há parcelas em aberto dela no portal da Kedu.</p>
          <div className="field"><label htmlFor="ak-c">Motivo</label><input className="input" id="ak-c" autoFocus value={cancelando.motivo} maxLength={200} onChange={(e) => setCancelando({ ...cancelando, motivo: e.target.value })} /></div>
        </Modal>
      )}
    </>
  );
}
