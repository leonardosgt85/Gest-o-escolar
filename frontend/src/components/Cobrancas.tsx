import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { brl } from '../lib/matriculas';
import Icon from './Icon';
import QrCode from './QrCode';
import { Alert, Modal, useFlash } from './ui';
import './cobrancas.css';

interface Parcela { id: number; numero: number; vencimento: string; valor: number; status: string; linha_digitavel: string | null; pix: string | null; valor_pago: number | null; pago_em: string | null; forma: string | null }
export interface DadosCobranca { ligada: boolean; ambiente: 'sandbox' | 'producao'; cartao: boolean; situacao: 'criando' | 'ativo' | null; sincronizado_em: string | null; parcelas: Parcela[] }

const STATUS: Record<string, [string, string]> = {
  PAID: ['Paga', 'ok'], PENDING: ['Em aberto', 'info'], AWAITING_REGISTRATION: ['Registrando', 'mute'], AWAITING_GENERATION: ['Gerando', 'mute'], OVERDUE: ['Vencida', 'danger'], EXPIRED: ['Vencida', 'danger'],
  PARTIALLY_PAID: ['Paga em parte', 'warn'], REFUNDED: ['Estornada', 'warn'], CANCELED: ['Cancelada', 'mute'], AWAITING_CANCELLATION: ['Cancelando', 'mute'], UNDER_NEGOTIATION: ['Em negociação', 'warn'], NEGOTIATION_COMPLETED: ['Renegociada', 'warn'],
};
const ABERTAS = ['PENDING', 'OVERDUE', 'EXPIRED', 'AWAITING_REGISTRATION'];
const dia = (v: string | null) => (v ? v.slice(0, 10).split('-').reverse().join('/') : '');

/** Cobranças da matrícula na Kedu: gerar, acompanhar e entregar boleto ou Pix à família. */
export default function Cobrancas({ matriculaId, podeGerar, efetivada, onMudou }: { matriculaId: number; podeGerar: boolean; efetivada: boolean; onMudou: () => void }) {
  const { can } = useAuth();
  const podeGravar = can('academico.alunos', 2);
  const flash = useFlash();
  const [d, setD] = useState<DadosCobranca | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [cancelando, setCancelando] = useState<string | null>(null);
  const [escola, setEscola] = useState<{ p: Parcela; forma: string; motivo: string } | null>(null);
  const [pix, setPix] = useState<{ p: Parcela; copiado: boolean } | null>(null);
  const [cartao, setCartao] = useState<{ p: Parcela; url: string; copiado: boolean } | null>(null);
  const [todas, setTodas] = useState(false);
  const [erroModal, setErroModal] = useState('');
  const url = `/matriculas/${matriculaId}/cobrancas`;
  const primeira = d?.parcelas[0];
  const mudou = useRef(onMudou); mudou.current = onMudou;
  const antes = useRef<string | undefined>(undefined);

  const aplicar = useCallback((n: DadosCobranca) => {
    setD(n);
    const s = n.parcelas[0]?.status;
    if (antes.current !== undefined && antes.current !== (s || '')) mudou.current();
    antes.current = s || '';
  }, []);
  useEffect(() => { api.get<DadosCobranca>(url).then(aplicar).catch(flash.erro); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  // enquanto a 1ª parcela está em aberto, confere sozinho (no computador local o aviso da Kedu não chega)
  const aguardando = !!primeira && ABERTAS.includes(primeira.status) && !efetivada && podeGravar;
  useEffect(() => {
    if (!aguardando) return;
    const t = setInterval(() => { if (!document.hidden) api.post<DadosCobranca>(`${url}/atualizar`).then(aplicar).catch(() => undefined); }, 20000);
    return () => clearInterval(t);
  }, [aguardando, url, aplicar]);

  async function exec(fn: () => Promise<DadosCobranca>, ok: string, modal = false) {
    flash.clear(); setErroModal(''); setOcupado(true);
    try { aplicar(await fn()); setCancelando(null); setEscola(null); flash.ok(ok); mudou.current(); } catch (e) { if (modal) setErroModal((e as Error).message); else flash.erro(e); } finally { setOcupado(false); }
  }
  async function abrirCartao(p: Parcela) {
    flash.clear(); setOcupado(true);
    try { const r = await api.post<{ url: string }>(`${url}/${p.id}/cartao`); setCartao({ p, url: r.url, copiado: false }); } catch (e) { flash.erro(e); } finally { setOcupado(false); }
  }
  async function copiarCartao() {
    if (!cartao) return;
    try { await navigator.clipboard.writeText(cartao.url); setCartao({ ...cartao, copiado: true }); } catch { document.querySelector<HTMLInputElement>('#cob-cartao')?.select(); }
  }
  async function copiarPix() {
    if (!pix?.p.pix) return;
    try { await navigator.clipboard.writeText(pix.p.pix); setPix({ ...pix, copiado: true }); } catch { document.querySelector<HTMLTextAreaElement>('#cob-pix')?.select(); } // sem permissão: deixa selecionado para copiar à mão
  }
  async function abrirBoleto(p: Parcela) {
    const aba = window.open('', '_blank'); // abre já no clique, senão o navegador bloqueia
    try { const r = await api.get<{ url: string }>(`${url}/${p.id}/boleto`); if (aba) { aba.opener = null; aba.location.href = r.url; } } catch (e) { aba?.close(); flash.erro(e); }
  }

  if (!d || (!d.ligada && !d.parcelas.length) || (efetivada && !d.parcelas.length)) return null;
  const pagas = d.parcelas.filter((p) => p.status === 'PAID').length;
  return (
    <section className="cob" aria-label="Cobranças">
      <div className="cob-top">
        <h3>Cobranças</h3>
        {d.ambiente !== 'producao' && <span className="chip warn">Ambiente de testes da Kedu: nada é cobrado</span>}
        <span style={{ flex: 1 }} />
        {d.parcelas.length > 0 && podeGravar && <button className="btn btn-sm" disabled={ocupado} onClick={() => void exec(() => api.post(`${url}/atualizar`), 'Situação atualizada.')}><Icon name="refresh" size={14} /> Atualizar</button>}
        {d.parcelas.length > 0 && pagas === 0 && !efetivada && podeGravar && <button className="btn btn-sm btn-danger" disabled={ocupado} onClick={() => { setErroModal(''); setCancelando(''); }}>Cancelar cobranças</button>}
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {!d.parcelas.length ? (
        <div className="cob-vazio">
          <p>{d.situacao === 'criando' ? 'A geração anterior não terminou. Tente de novo: o que já foi criado é aproveitado e nada é cobrado em dobro.' : podeGerar ? 'O contrato está assinado. Gere as parcelas para entregar o boleto ou o Pix à família.' : 'As parcelas são geradas depois da assinatura do contrato.'}</p>
          <button className="btn btn-accent" disabled={ocupado || !podeGerar || !podeGravar} onClick={() => void exec(() => api.post(url), 'Cobranças geradas.')}>{ocupado ? 'Gerando…' : d.situacao === 'criando' ? 'Tentar de novo' : 'Gerar cobranças'}</button>
          {d.situacao === 'criando' && podeGravar && <button className="lk" style={{ marginLeft: 12 }} disabled={ocupado} onClick={() => { setErroModal(''); setCancelando(''); }}>Desistir desta geração</button>}
        </div>
      ) : (
        <ul className="cob-lista">
          {(todas ? d.parcelas : d.parcelas.slice(0, 3)).map((p) => {
            const [rotulo, kind] = STATUS[p.status] || [p.status, 'mute']; const aberta = ABERTAS.includes(p.status);
            return (
              <li key={p.id} className={p.numero === 1 ? 'prim' : ''}>
                <span className="n">{p.numero}/{d.parcelas.length}</span>
                <span className="v"><b>{brl(p.valor)}</b><small>{p.status === 'PAID' ? `paga em ${dia(p.pago_em)}` : `vence em ${dia(p.vencimento)}`}</small></span>
                <span className={`chip ${kind}`}>{rotulo}</span>
                <span className="acoes">
                  {aberta && p.pix && <button className="btn btn-sm" aria-label={`Ver Pix da parcela ${p.numero}`} onClick={() => setPix({ p, copiado: false })}>Pix</button>}
                  {aberta && <button className="btn btn-sm" aria-label={`Abrir boleto da parcela ${p.numero}`} onClick={() => void abrirBoleto(p)}>Boleto</button>}
                  {aberta && d.cartao && podeGravar && <button className="btn btn-sm" aria-label={`Cartão da parcela ${p.numero}`} disabled={ocupado} onClick={() => void abrirCartao(p)}>Cartão</button>}
                  {aberta && podeGravar && <button className="lk" aria-label={`Parcela ${p.numero} recebida na escola`} disabled={ocupado} onClick={() => { setErroModal(''); setEscola({ p, forma: '', motivo: '' }); }}>Recebido na escola</button>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {d.parcelas.some((p) => ABERTAS.includes(p.status)) && <p className="cob-dica">Senha do boleto: os 5 primeiros números do CPF do responsável.{d.parcelas.some((p) => ABERTAS.includes(p.status) && !p.pix) && (d.parcelas.some((p) => ABERTAS.includes(p.status) && p.pix) ? ' Algumas parcelas estão sem Pix: a Kedu não enviou o código delas.' : ' O Pix ainda não foi enviado pela Kedu; quando chegar, o botão "Pix" aparece em cada parcela.')}</p>}
      {d.parcelas.length > 3 && <button className="lk" aria-expanded={todas} onClick={() => setTodas(!todas)}>{todas ? 'Mostrar só as primeiras' : `Ver as ${d.parcelas.length} parcelas (${pagas} paga${pagas === 1 ? '' : 's'})`}</button>}
      {cartao && (
        <Modal title={`Cartão: parcela ${cartao.p.numero}/${d.parcelas.length}`} onClose={() => setCartao(null)} footer={<><button className="btn" onClick={() => setCartao(null)}>Fechar</button><a className="btn" href={cartao.url} target="_blank" rel="noreferrer">Abrir</a><button className="btn btn-primary" autoFocus onClick={() => void copiarCartao()}>{cartao.copiado ? 'Link copiado' : 'Copiar link'}</button></>}>
          <p style={{ marginTop: 0 }}><b>{brl(cartao.p.valor)}</b>, à vista. Envie este link à família para pagar com cartão de crédito:</p>
          <input id="cob-cartao" className="input" style={{ width: '100%' }} readOnly aria-label="Link do cartão" value={cartao.url} onFocus={(e) => e.target.select()} />
        </Modal>
      )}
      {pix?.p.pix && (
        <Modal title={`Pix da parcela ${pix.p.numero}/${d.parcelas.length}`} onClose={() => setPix(null)} footer={<><button className="btn" onClick={() => setPix(null)}>Fechar</button><button className="btn btn-primary" autoFocus onClick={() => void copiarPix()}>{pix.copiado ? 'Código copiado' : 'Copiar código'}</button></>}>
          <div className="cob-pix">
            <QrCode texto={pix.p.pix} rotulo={`QR Code Pix da parcela ${pix.p.numero}`} />
            <div>
              <p><b>{brl(pix.p.valor)}</b><br />vence em {dia(pix.p.vencimento)}</p>
              <p>No aplicativo do banco, escaneie o QR Code ou use o Pix copia e cola:</p>
              <textarea id="cob-pix" className="input" rows={4} readOnly aria-label="Código Pix copia e cola" value={pix.p.pix} onFocus={(e) => e.target.select()} />
              <p className="cob-dica" role="status">{pix.copiado ? 'Copiado. É só colar no aplicativo do banco.' : 'O pagamento é confirmado sozinho aqui.'}</p>
            </div>
          </div>
        </Modal>
      )}
      {cancelando !== null && (
        <Modal title="Cancelar cobranças" onClose={() => !ocupado && setCancelando(null)} footer={<><button className="btn" disabled={ocupado} onClick={() => setCancelando(null)}>Voltar</button><button className="btn btn-danger" disabled={ocupado || cancelando.trim().length < 5} onClick={() => void exec(() => api.post(`${url}/cancelar`, { motivo: cancelando }), 'Cobranças canceladas.', true)}>{d.parcelas.length ? `Cancelar ${d.parcelas.length} parcelas` : 'Desistir da geração'}</button></>}>
          {erroModal && <Alert kind="error">{erroModal}</Alert>}
          <p>{d.parcelas.length ? 'Os boletos e o Pix já entregues à família deixam de valer. Depois você pode gerar outros.' : 'O que a Kedu já tiver criado é cancelado. Depois você pode gerar de novo.'}</p>
          <div className="field"><label htmlFor="cob-c1">Motivo</label><input className="input" id="cob-c1" value={cancelando} maxLength={200} onChange={(e) => setCancelando(e.target.value)} /></div>
        </Modal>
      )}
      {escola && (
        <Modal title={`Parcela ${escola.p.numero} recebida na escola`} onClose={() => !ocupado && setEscola(null)} footer={<><button className="btn" disabled={ocupado} onClick={() => setEscola(null)}>Voltar</button><button className="btn btn-primary" disabled={ocupado || !escola.forma || escola.motivo.trim().length < 5} onClick={() => void exec(() => api.post(`${url}/${escola.p.id}/recebido-na-escola`, { forma: escola.forma, motivo: escola.motivo }), 'Recebimento registrado na Kedu.', true)}>Registrar {brl(escola.p.valor)}</button></>}>
          {erroModal && <Alert kind="error">{erroModal}</Alert>}
          <p>Use só quando a família pagou diretamente na escola. A baixa também é feita na Kedu.</p>
          <div className="field"><label htmlFor="cob-c2">Forma</label><select className="input" id="cob-c2" value={escola.forma} onChange={(e) => setEscola({ ...escola, forma: e.target.value })}><option value="">Selecione…</option><option value="dinheiro">Dinheiro</option><option value="pix_escola">Pix da escola</option><option value="maquineta_escola">Maquininha da escola</option></select></div>
          <div className="field" style={{ marginTop: 10 }}><label htmlFor="cob-c3">Motivo</label><input className="input" id="cob-c3" value={escola.motivo} maxLength={200} onChange={(e) => setEscola({ ...escola, motivo: e.target.value })} /></div>
        </Modal>
      )}
    </section>
  );
}
