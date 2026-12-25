import { useRef, useState } from 'react';
import { api } from '../api';
import { enviarArquivo } from '../lib/matriculas';
import { fmtData } from '../lib/utils';
import SeloBaixa, { horario, type Validacao } from './SeloBaixa';
import { Alert, Modal } from './ui';

export interface Comprovante extends Validacao { id: number; data: string; prazo: string; origem: string; arquivo: string; conferido_em: string | null; observacao: string | null; em: string; por: string | null }
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const avisar = () => window.dispatchEvent(new Event('recebimento-mudou'));

/** Anexa o comprovante que a família mandou para a escola: baixa provisória. */
export function EnviarComprovante<T>({ matriculaId, cobrancaId, numero, onFechar, onFeito }: { matriculaId: number; cobrancaId: number; numero: number; onFechar: () => void; onFeito: (d: T) => void }) {
  const [data, setData] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  async function enviar() {
    if (!arquivo || ocupado) return;
    setErro(''); setOcupado(true);
    try { onFeito(await enviarArquivo(`/api/matriculas/${matriculaId}/cobrancas/${cobrancaId}/comprovante?data=${data}&arquivo=${encodeURIComponent(arquivo.name)}`, arquivo) as T); avisar(); } catch (e) { setErro((e as Error).message); setOcupado(false); }
  }
  return (
    <Modal title={`Comprovante da parcela ${numero}`} onClose={() => !ocupado && onFechar()} footer={<><button className="btn" disabled={ocupado} onClick={onFechar}>Voltar</button><button className="btn btn-primary" disabled={ocupado || !arquivo || !data || data > hoje()} onClick={() => void enviar()}>{ocupado ? 'Enviando…' : 'Registrar baixa provisória'}</button></>}>
      {erro && <Alert>{erro}</Alert>}
      <p style={{ marginTop: 0 }}>Use quando a família já pagou o boleto e mandou o comprovante. A parcela vale como paga por 2 dias úteis, enquanto a Kedu confirma. Se ela não confirmar, a escola precisa verificar presencialmente.</p>
      <div className="field"><label htmlFor="cp-data">Data em que o boleto foi pago</label><input className="input" id="cp-data" type="date" max={hoje()} value={data} onChange={(e) => setData(e.target.value)} /></div>
      <div className="field" style={{ marginTop: 10 }}>
        <label htmlFor="cp-arq">Arquivo do comprovante</label>
        <input ref={campo} id="cp-arq" type="file" accept="application/pdf,image/*" hidden onChange={(e) => setArquivo(e.target.files?.[0] || null)} />
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><button type="button" className="btn" onClick={() => campo.current?.click()}>{arquivo ? 'Trocar arquivo' : 'Escolher arquivo'}</button><span style={{ overflowWrap: 'anywhere' }}>{arquivo?.name || 'PDF ou foto, até 10 MB'}</span></div>
      </div>
    </Modal>
  );
}

/** Situação do comprovante e resultado da verificação presencial. */
export function VerComprovante<T>({ matriculaId, numero, c, podeConferir, onFechar, onFeito }: { matriculaId: number; numero: number; c: Comprovante; podeConferir: boolean; onFechar: () => void; onFeito: (d: T, confere: boolean) => void }) {
  const [obs, setObs] = useState<string | null>(c.validacao === 'atrasada' || c.validacao === 'problema' ? '' : null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const url = `/matriculas/${matriculaId}/cobrancas/comprovantes/${c.id}`;
  async function conferir(confere: boolean) {
    if (ocupado) return;
    setErro(''); setOcupado(true);
    try { onFeito(await api.post<T>(`${url}/conferir`, { confere, observacao: obs }), confere); avisar(); } catch (e) { setErro((e as Error).message); setOcupado(false); }
  }
  const curto = (obs || '').trim().length < 5;
  const conferindo = podeConferir && obs !== null && c.validacao !== 'validada';
  return (
    <Modal title={`Comprovante da parcela ${numero}`} onClose={() => !ocupado && onFechar()} footer={<>
      <button className="btn" disabled={ocupado} onClick={onFechar}>Fechar</button>
      {podeConferir && obs === null && c.validacao !== 'validada' && <button className="btn" onClick={() => setObs('')}>Verificar agora</button>}
      {conferindo && <button className="btn btn-danger" disabled={ocupado || curto} onClick={() => void conferir(false)}>Não foi pago</button>}
      {conferindo && c.validacao !== 'problema' && <button className="btn btn-primary" disabled={ocupado || curto} onClick={() => void conferir(true)}>Pagamento confere</button>}
    </>}>
      {erro && <Alert>{erro}</Alert>}
      <SeloBaixa v={c} desde={c.em} />
      {c.motivo && <p style={{ margin: '10px 0 0' }}>{c.motivo}{c.ultima_em && ` Última consulta em ${horario(c.ultima_em)}.`}</p>}
      <dl className="cob-det">
        <dt>Pago em</dt><dd>{fmtData(c.data)}</dd>
        <dt>Enviado</dt><dd>{c.origem === 'familia' ? 'pela família, no link' : `pela secretaria${c.por ? ` (${c.por})` : ''}`}, {horario(c.em)}</dd>
        {c.conferido_em && <><dt>Verificado</dt><dd>{horario(c.conferido_em)}: {c.observacao}</dd></>}
        <dt>Arquivo</dt><dd><a href={`/api${url}/arquivo`} target="_blank" rel="noreferrer">Abrir comprovante</a></dd>
      </dl>
      {conferindo && (
        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="cp-obs">O que foi verificado</label>
          <input className="input" id="cp-obs" maxLength={200} value={obs || ''} onChange={(e) => setObs(e.target.value)} />
          <div className="hint">{c.validacao === 'problema' ? '' : '“Pagamento confere” dá mais 2 dias úteis para a Kedu. '}“Não foi pago” reabre a parcela.</div>
        </div>
      )}
    </Modal>
  );
}
