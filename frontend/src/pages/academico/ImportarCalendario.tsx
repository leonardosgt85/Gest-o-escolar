import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { Alert, useConfirmar } from '../../components/ui';
import { enviarArquivo } from '../../lib/matriculas';
import type { Legenda } from './CalendarioEscolar';
import './historico.css';

interface Evento { legenda: string; inicio: string; fim: string; descricao: string }
interface Bim { numero: number; inicio: string; fim: string }
interface Dados { titulo: string; inicio: string; fim: string; total_informado: number | null; meses_informados: { mes: number; dias: number }[]; bimestres: Bim[]; eventos: Evento[]; duvidas: string[] }
export interface Importacao {
  ia_ligada: boolean;
  leitura: { id: number; ano: number; arquivo: string; mime: string; status: 'lendo' | 'rascunho' | 'falhou'; dados: Dados | null; erro: string | null } | null;
  documentos: { id: number; arquivo: string; status: string; em: string; por: string | null }[];
  origem: { id: number; calendario_id: number; arquivo: string; em: string; por: string | null } | null;
}
interface Previa { total: number; informado: number | null; meses: { mes: number; dias: number; informado: number | null }[]; avisos: string[]; mantidos: number; atual: { id: number; descricao: string; mudam: number; mudancas: { data: string; de: string; para: string }[] } | null }

export const ACEITA = 'application/pdf,image/jpeg,image/png,image/webp';
export const enviarCalendario = (ano: string | number, f: File): Promise<Importacao> => enviarArquivo(`/api/calendario/importacao?ano=${ano}&arquivo=${encodeURIComponent(f.name)}`, f);
const SITUACAO: Record<string, string> = { lendo: 'lendo', rascunho: 'aguardando conferência', falhou: 'não foi lido', confirmada: 'versão anterior', descartada: 'não usado' };
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Calendário da SEDUC: envia o documento, acompanha a leitura e abre a conferência. Nada muda no calendário antes de confirmar. */
export default function ImportarCalendario({ ano, legendas, manut, onGravado }: { ano: string; legendas: Legenda[]; manut: boolean; onGravado: (id: number) => void }) {
  const [s, setS] = useState<Importacao | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);
  const valido = /^20\d{2}$/.test(ano);
  useEffect(() => {
    setS(null); setErro('');
    if (!valido) return undefined;
    let vale = true;
    api.get<Importacao>(`/calendario/importacao?ano=${ano}`).then((r) => { if (vale) setS(r); }).catch((e) => { if (vale) setErro((e as Error).message); });
    return () => { vale = false; };
  }, [ano, valido]);
  const lendo = s?.leitura?.status === 'lendo';
  useEffect(() => {
    if (!lendo) return undefined;
    const t = window.setInterval(() => { api.get<Importacao>(`/calendario/importacao?ano=${ano}`).then(setS).catch(() => undefined); }, 3000);
    return () => window.clearInterval(t);
  }, [lendo, ano]);

  async function exec(fn: () => Promise<Importacao>) {
    setErro(''); setOcupado(true);
    try { setS(await fn()); } catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }
  if (!s) return erro ? <Alert>{erro}</Alert> : null;
  const l = s.leitura;
  if (l?.status === 'rascunho' && l.dados && manut) return <Conferencia key={l.id} leitura={{ ...l, dados: l.dados }} legendas={legendas} onDescartar={() => exec(() => api.del<Importacao>(`/calendario/importacao/${l.id}`))} onGravado={async (id) => { onGravado(id); await exec(() => api.get<Importacao>(`/calendario/importacao?ano=${ano}`)); }} />;
  if (!manut && !s.documentos.length) return null;
  return (
    <div className="card cal-noprint" style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ flex: '1 1 320px' }}>
          <b>Calendário da SEDUC {ano}</b>
          <div className="muted" style={{ fontSize: 13 }} role={lendo ? 'status' : undefined}>
            {lendo ? 'Lendo o documento. Costuma levar até 2 minutos; você pode sair desta tela.'
              : s.origem ? <>Importado de <a href={`/api/calendario/importacao/${s.origem.id}/arquivo`} target="_blank" rel="noreferrer">{s.origem.arquivo}</a>{s.origem.por ? `, conferido por ${s.origem.por}` : ''}.</>
                : 'Envie o PDF ou a foto: a IA organiza as datas e você confere antes de gravar.'}
          </div>
        </div>
        {manut && !lendo && s.ia_ligada && <button className={`btn ${s.origem ? '' : 'btn-primary'}`} disabled={ocupado || !valido} onClick={() => arquivo.current?.click()}>{ocupado ? 'Enviando…' : s.origem ? 'Enviar versão atualizada' : 'Enviar calendário'}</button>}
      </div>
      {manut && !s.ia_ligada && <p className="muted" style={{ marginBottom: 0 }}>A leitura automática não está configurada (KEY_GPT_API no servidor). Crie o calendário à mão em “Novo”.</p>}
      {s.documentos.length > 0 && (
        <details style={{ marginTop: 10, fontSize: 13 }}><summary>Arquivos guardados ({s.documentos.length})</summary>
          <ul className="imp-lista">{s.documentos.map((d) => <li key={d.id}><a href={`/api/calendario/importacao/${d.id}/arquivo`} target="_blank" rel="noreferrer">{d.arquivo}</a> <span className="muted">enviado em {new Date(d.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}{d.por ? ` por ${d.por}` : ''} · {d.id === s.origem?.id ? 'em uso' : SITUACAO[d.status] || d.status}</span></li>)}</ul>
        </details>
      )}
      {l?.status === 'falhou' && <Alert>{l.erro}</Alert>}
      {erro && <Alert>{erro}</Alert>}
      <input ref={arquivo} type="file" hidden accept={ACEITA} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void exec(() => enviarCalendario(ano, f)); }} />
    </div>
  );
}

function Conferencia({ leitura, legendas, onDescartar, onGravado }: { leitura: { id: number; ano: number; mime: string; dados: Dados }; legendas: Legenda[]; onDescartar: () => Promise<void>; onGravado: (id: number) => Promise<void> }) {
  const [d, setD] = useState<Dados>(leitura.dados);
  const [manter, setManter] = useState(true);
  const [p, setP] = useState<Previa | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const conf = useConfirmar();
  // a conta de dias letivos é refeita a cada correção
  useEffect(() => {
    let vale = true;
    const t = window.setTimeout(() => {
      api.post<Previa>('/calendario/importacao/previa', { ano: leitura.ano, dados: d, manter }).then((r) => { if (vale) { setP(r); setErro(''); } }).catch((e) => { if (vale) { setP(null); setErro((e as Error).message); } });
    }, 400);
    return () => { vale = false; window.clearTimeout(t); };
  }, [d, manter, leitura.ano]);
  const ev = (i: number, x: Partial<Evento>) => setD({ ...d, eventos: d.eventos.map((e, j) => (j === i ? { ...e, ...x } : e)) });
  const bim = (n: number, x: Partial<Bim>) => { const atual = d.bimestres.find((b) => b.numero === n) || { numero: n, inicio: '', fim: '' }; setD({ ...d, bimestres: [...d.bimestres.filter((b) => b.numero !== n), { ...atual, ...x }].sort((a, b) => a.numero - b.numero) }); };
  const src = `/api/calendario/importacao/${leitura.id}/arquivo`;
  const opcoes = legendas.filter((l) => l.ativo && !['S', 'D', 'IB', 'TB'].includes(l.sigla));

  async function gravar() {
    if (p?.atual && p.atual.mudam > 0 && !(await conf.pedir({ titulo: `Atualizar o calendário de ${leitura.ano}?`, texto: <>{p.atual.mudam} dia(s) de <b>{p.atual.descricao}</b> vão mudar, e os bimestres serão trocados pelos do documento. As aulas previstas de todas as turmas acompanham.</>, confirmar: 'Atualizar' }))) return;
    setOcupado(true);
    try { const c = await api.post<{ id: number }>(`/calendario/importacao/${leitura.id}/confirmar`, { dados: d, manter }); await onGravado(c.id); } catch (e) { setErro((e as Error).message); setOcupado(false); }
  }
  async function descartar() {
    if (!(await conf.pedir({ titulo: 'Descartar a leitura?', texto: 'As correções feitas aqui serão perdidas. O calendário atual não muda.', confirmar: 'Descartar', perigo: true }))) return;
    setOcupado(true); await onDescartar(); setOcupado(false);
  }
  return (
    <div className="hist-conferir cal-noprint" style={{ marginBottom: 14 }}>
      {conf.dialog}
      <div className="card hist-doc">
        <div className="hist-doc-topo"><b>Documento original</b><a href={src} target="_blank" rel="noreferrer">Abrir em outra aba</a></div>
        {leitura.mime === 'application/pdf' ? <iframe title="Documento original" src={src} /> : <div className="hist-img"><img src={src} alt="Documento original" /></div>}
      </div>
      <div className="card">
        <h2 className="rd-h">Confira o calendário de {leitura.ano}</h2>
        <p className="muted" style={{ marginTop: 0 }}>A IA pode errar. Nada foi gravado ainda.</p>
        {erro && <Alert>{erro}</Alert>}
        {p && (
          <div className={`imp-conta${p.avisos.length ? ' atencao' : ''}`}>
            <b>{p.total} dias letivos</b>{p.informado ? (p.informado === p.total ? ', igual ao documento' : ` (o documento informa ${p.informado})`) : ''}
            <div className="imp-meses">{p.meses.map((m) => <span key={m.mes} className={m.informado !== null && m.informado !== m.dias ? 'dif' : ''}>{MES[m.mes - 1]} <b>{m.dias}</b>{m.informado !== null && m.informado !== m.dias ? ` ≠ ${m.informado}` : ''}</span>)}</div>
            {p.avisos.length > 0 && <ul className="imp-lista">{p.avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
          </div>
        )}
        {d.duvidas.length > 0 && <Alert kind="info"><b>A IA ficou em dúvida:</b><ul className="imp-lista">{d.duvidas.map((x, i) => <li key={i}>{x}</li>)}</ul></Alert>}

        <div className="hist-campos">
          <label className="hist-campo largo"><span>Descrição</span><input className="input" maxLength={100} value={d.titulo} onChange={(e) => setD({ ...d, titulo: e.target.value })} /></label>
          <label className="hist-campo"><span>Início das aulas</span><input className="input" type="date" value={d.inicio} onChange={(e) => setD({ ...d, inicio: e.target.value })} /></label>
          <label className="hist-campo"><span>Fim das aulas</span><input className="input" type="date" value={d.fim} onChange={(e) => setD({ ...d, fim: e.target.value })} /></label>
        </div>

        <h3 className="imp-h">Bimestres</h3>
        <div className="imp-bims">
          {[1, 2, 3, 4].map((n) => { const b = d.bimestres.find((x) => x.numero === n); return (
            <div key={n}><b>{n}º</b><input className="input" type="date" aria-label={`Início do ${n}º bimestre`} value={b?.inicio || ''} onChange={(e) => bim(n, { inicio: e.target.value })} /><span>a</span><input className="input" type="date" aria-label={`Fim do ${n}º bimestre`} value={b?.fim || ''} onChange={(e) => bim(n, { fim: e.target.value })} /></div>
          ); })}
        </div>

        <h3 className="imp-h">Feriados, recessos e outros dias ({d.eventos.length})</h3>
        <div className="hist-rolagem">
          <table className="hist-tab imp-tab">
            <thead><tr><th>Descrição</th><th>Tipo</th><th>De</th><th>Até</th><th aria-label="Remover" /></tr></thead>
            <tbody>
              {d.eventos.map((e, i) => (
                <tr key={i}>
                  <td><input className="input" aria-label={`Descrição ${i + 1}`} maxLength={200} value={e.descricao} onChange={(x) => ev(i, { descricao: x.target.value })} /></td>
                  <td><select className="input" aria-label={`Tipo de ${e.descricao || i + 1}`} value={e.legenda} onChange={(x) => ev(i, { legenda: x.target.value })}>{opcoes.map((l) => <option key={l.sigla} value={l.sigla}>{l.descricao}</option>)}</select></td>
                  <td><input className="input" type="date" aria-label={`Início de ${e.descricao || i + 1}`} value={e.inicio} onChange={(x) => ev(i, { inicio: x.target.value, ...(e.fim === e.inicio || e.fim < x.target.value ? { fim: x.target.value } : {}) })} /></td>
                  <td><input className="input" type="date" aria-label={`Fim de ${e.descricao || i + 1}`} value={e.fim} onChange={(x) => ev(i, { fim: x.target.value })} /></td>
                  <td><button type="button" className="btn btn-sm" aria-label={`Remover ${e.descricao || i + 1}`} onClick={() => setD({ ...d, eventos: d.eventos.filter((_, j) => j !== i) })}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setD({ ...d, eventos: [...d.eventos, { legenda: 'F', inicio: d.inicio, fim: d.inicio, descricao: '' }] })}>+ Dia ou período</button>

        {p?.atual && (
          <label className="hist-ciente" style={{ marginTop: 14 }}><input type="checkbox" checked={manter} onChange={(e) => setManter(e.target.checked)} /> Manter o que a escola já marcou à mão e não está no documento{manter && p.mantidos ? ` (${p.mantidos} dia${p.mantidos > 1 ? 's' : ''})` : ''}</label>
        )}
        {p?.atual && p.atual.mudam > 0 && (
          <details style={{ marginTop: 10, fontSize: 13 }}><summary>{p.atual.mudam} dia(s) mudam em relação ao calendário atual</summary>
            <ul className="imp-lista">{p.atual.mudancas.map((m) => <li key={m.data}>{m.data.split('-').reverse().join('/')}: {m.de} → <b>{m.para}</b></li>)}</ul>
            {p.atual.mudam > p.atual.mudancas.length && <span className="muted">e mais {p.atual.mudam - p.atual.mudancas.length}.</span>}
          </details>
        )}
        <div className="rd-acoes">
          <button className="btn" disabled={ocupado} onClick={() => void descartar()}>Descartar</button>
          <button className="btn btn-primary" disabled={ocupado || !p || !!erro} onClick={() => void gravar()}>{ocupado ? 'Gravando…' : p?.atual ? 'Atualizar calendário' : 'Gravar calendário'}</button>
        </div>
      </div>
    </div>
  );
}
