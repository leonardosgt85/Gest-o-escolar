import { useEffect, useState } from 'react';
import { api, qs } from '../../api';
import { ACESSO, useAuth } from '../../auth';
import { Alert, Crumbs, DataTable, Modal, useFlash } from '../../components/ui';
import { fmtData } from '../../lib/utils';

interface Cupom { id: number; codigo: string; ano: number; percentual: number; motivo: string; valido_ate: string | null; limite_usos: number | null; ativo: boolean; usos: number; valendo: boolean }
interface Form { id?: number; codigo: string; ano: string; percentual: string; motivo: string; valido_ate: string; limite_usos: string; ativo: boolean }

/** Cupons de desconto da matrícula: a família digita no pré-cadastro, ou a secretaria já deixa no link. */
export default function Cupons() {
  const { can } = useAuth();
  const manut = can('academico.valores', ACESSO.manutencao);
  const flash = useFlash();
  const [ano, setAno] = useState('');
  const [lista, setLista] = useState<Cupom[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [f, setF] = useState<Form | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [anoAberto, setAnoAberto] = useState<number | null>(null); // o cupom novo nasce no ano com matrícula aberta mais recente
  useEffect(() => { api.get<{ ano: number; ativo: boolean }[]>('/matriculas/anos-letivos').then((r) => setAnoAberto(Math.max(0, ...r.filter((x) => x.ativo).map((x) => x.ano)) || null)).catch(() => undefined); }, []);
  const carregar = () => api.get<Cupom[]>(`/cupons${qs({ ano })}`).then(setLista).catch(flash.erro).finally(() => setCarregando(false));
  useEffect(() => { if (!ano || /^20\d{2}$/.test(ano)) void carregar(); }, [ano]); // eslint-disable-line react-hooks/exhaustive-deps
  const abrir = (c?: Cupom) => { setErro(''); setF(c ? { id: c.id, codigo: c.codigo, ano: String(c.ano), percentual: String(c.percentual).replace('.', ','), motivo: c.motivo, valido_ate: c.valido_ate?.slice(0, 10) || '', limite_usos: c.limite_usos ? String(c.limite_usos) : '', ativo: c.ativo } : { codigo: '', ano: ano || String(anoAberto ?? new Date().getFullYear() + 1), percentual: '', motivo: '', valido_ate: '', limite_usos: '', ativo: true }); };
  async function gravar() {
    if (!f || ocupado) return;
    setOcupado(true); setErro('');
    try { if (f.id) await api.put(`/cupons/${f.id}`, f); else await api.post('/cupons', f); setF(null); flash.ok('Cupom gravado.'); await carregar(); } catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }
  const campo = (k: 'codigo' | 'ano' | 'percentual' | 'motivo' | 'valido_ate' | 'limite_usos', rotulo: string, extra: { hint?: string; tipo?: string; fixo?: boolean; max?: number } = {}) => f && (
    <div className="field"><label htmlFor={`cp-${k}`}>{rotulo}</label><input id={`cp-${k}`} className="input" type={extra.tipo || 'text'} maxLength={extra.max} disabled={!!f.id && extra.fixo} value={f[k]} onChange={(e) => { setErro(''); setF({ ...f, [k]: k === 'codigo' ? e.target.value.toUpperCase() : e.target.value }); }} />{extra.hint && <div className="hint">{extra.hint}</div>}</div>
  );
  return (
    <>
      <div className="page-title"><div><Crumbs items={[{ label: 'Estrutura da escola', to: '/estrutura' }, { label: 'Cupons de desconto' }]} /><h1>Cupons de desconto</h1></div></div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      <p className="muted" style={{ marginTop: 0 }}>O desconto vale para todas as parcelas do ano e entra no contrato. A família digita o código no pré-cadastro, ou a secretaria escolhe o cupom ao criar o link.</p>
      <div className="toolbar">
        {manut && <button className="btn btn-green" onClick={() => abrir()}>Novo cupom</button>}
        <label className="switch">Ano letivo <input className="input" style={{ width: 90, marginLeft: 6 }} inputMode="numeric" maxLength={4} placeholder="Todos" value={ano} onChange={(e) => setAno(e.target.value.replace(/\D/g, ''))} /></label>
      </div>
      <DataTable loading={carregando} cartoes clickable={manut} rows={lista} rowKey={(c) => c.id} onSelect={(c) => manut && abrir(c)} empty="Nenhum cupom. Use “Novo cupom”." cols={[
        { header: 'Código', render: (c) => (manut ? <button className="row-link" onClick={(e) => { e.stopPropagation(); abrir(c); }}>{c.codigo}</button> : <b>{c.codigo}</b>) },
        { header: 'Desconto', render: (c) => `${c.percentual.toLocaleString('pt-BR')}%` }, { header: 'Motivo', render: (c) => c.motivo }, { header: 'Ano', render: (c) => c.ano },
        { header: 'Vale até', render: (c) => (c.valido_ate ? fmtData(c.valido_ate) : 'Sem data') }, { header: 'Usos', render: (c) => (c.limite_usos ? `${c.usos} de ${c.limite_usos}` : c.usos) },
        { header: 'Situação', render: (c) => <span className={`chip ${c.valendo ? 'ok' : 'mute'}`}>{c.valendo ? 'Valendo' : !c.ativo ? 'Desligado' : c.limite_usos && c.usos >= c.limite_usos ? 'Esgotado' : 'Vencido'}</span> },
      ]} />
      {f && (
        <Modal title={f.id ? `Cupom ${f.codigo}` : 'Novo cupom'} onClose={() => !ocupado && setF(null)} footer={<><button className="btn" disabled={ocupado} onClick={() => setF(null)}>Cancelar</button><button className="btn btn-primary" form="form-cupom" type="submit" disabled={ocupado}>{ocupado ? 'Gravando…' : 'Gravar'}</button></>}>
          <form id="form-cupom" noValidate onSubmit={(e) => { e.preventDefault(); void gravar(); }} style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
            {erro && <div style={{ gridColumn: '1 / -1' }}><Alert>{erro}</Alert></div>}
            {campo('codigo', 'Código', { fixo: true, max: 20, hint: f.id ? 'Não muda depois de criado' : 'Letras e números, ex.: IRMAOS10' })}
            {campo('percentual', 'Desconto (%)', { fixo: true, max: 5, hint: f.id ? 'Não muda. Para outro valor, crie outro cupom' : undefined })}
            {campo('ano', 'Ano letivo', { fixo: true, max: 4 })}
            {campo('motivo', 'Motivo', { max: 100, hint: 'Ex.: irmãos, indicação, campanha' })}
            {campo('valido_ate', 'Vale até (opcional)', { tipo: 'date' })}
            {campo('limite_usos', 'Limite de usos (opcional)', { max: 6, hint: 'Use 1 para um cupom de uma família só' })}
            {f.id && <label className="switch" style={{ gridColumn: '1 / -1' }}><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Cupom ligado</label>}
          </form>
        </Modal>
      )}
    </>
  );
}
