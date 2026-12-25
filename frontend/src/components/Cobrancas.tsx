import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { brl } from '../lib/matriculas';
import { EnviarComprovante, VerComprovante, type Comprovante } from './ComprovanteBoleto';
import Icon from './Icon';
import QrCode from './QrCode';
import SeloBaixa, { horario, type Validacao } from './SeloBaixa';
import { Alert, Modal, useFlash } from './ui';
import './cobrancas.css';

interface Recebimento extends Validacao { id: number; situacao: 'aguardando' | 'concluida' | 'verificar'; valor: number; data: string; forma: string; comprovante: string | null; observacao: string | null; erro: string | null; por: string | null; em: string }
interface Parcela { recebimento: Recebimento | null; comprovante: Comprovante | null; id: number; numero: number; vencimento: string; segunda_via: string | null; valor: number; integral: number; desconto: number; garantida: boolean | null; status: string; linha_digitavel: string | null; pix: string | null; valor_pago: number | null; pago_em: string | null; forma: string | null }
interface NaKedu { situacao: 'pendente' | 'enviada' | 'concluida' | 'verificar' | 'cancelando' | null; registro: string | null; erro: string | null; tenta_sozinho: boolean; documento: 'PENDING_VALIDATION' | 'VALIDATED' | 'DENIED' | null; documento_motivo: string | null; garantia_possivel: boolean; garantia_motivo: string | null; pelo_contrato: boolean }
export interface DadosCobranca { kedu: NaKedu | null; ligada: boolean; ambiente: 'sandbox' | 'producao'; cartao: boolean; situacao: 'criando' | 'ativo' | null; sincronizado_em: string | null; parcelas: Parcela[] }

const STATUS: Record<string, [string, string]> = {
  PAID: ['Paga', 'ok'], PENDING: ['Em aberto', 'info'], AWAITING_REGISTRATION: ['Registrando', 'mute'], AWAITING_GENERATION: ['Gerando', 'mute'], OVERDUE: ['Vencida', 'danger'], EXPIRED: ['Vencida', 'danger'],
  PARTIALLY_PAID: ['Paga em parte', 'warn'], REFUNDED: ['Estornada', 'warn'], CANCELED: ['Cancelada', 'mute'], AWAITING_CANCELLATION: ['Cancelando', 'mute'], UNDER_NEGOTIATION: ['Em negociação', 'warn'], NEGOTIATION_COMPLETED: ['Renegociada', 'warn'],
};
const ABERTAS = ['PENDING', 'OVERDUE', 'EXPIRED', 'AWAITING_REGISTRATION'];
const FORMA: Record<string, string> = { dinheiro: 'Dinheiro', maquineta_escola: 'Maquininha da escola', pix_escola: 'Pix da escola' };
const hojeCuiaba = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const dia = (v: string | null) => (v ? v.slice(0, 10).split('-').reverse().join('/') : '');

/** Cobranças da matrícula na Kedu: gerar, acompanhar e entregar boleto ou Pix à família. */
export default function Cobrancas({ matriculaId, podeGerar, efetivada, onMudou }: { matriculaId: number; podeGerar: boolean; efetivada: boolean; onMudou: () => void }) {
  const { can } = useAuth();
  const podeGravar = can('academico.alunos', 2);
  const podeReceber = can('academico.recebimentos', 1);
  const flash = useFlash();
  const [d, setD] = useState<DadosCobranca | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [cancelando, setCancelando] = useState<string | null>(null);
  const [escola, setEscola] = useState<{ p: Parcela; forma: string; data: string; comprovante: string; observacao: string; opcao: 'original' | 'desconto' | 'encargos'; original: number; comDesconto: number | null; atualizado: number | null; aviso: string } | null>(null);
  const [rec, setRec] = useState<{ p: Parcela; motivo: string | null; tentou?: boolean } | null>(null);
  const [pix, setPix] = useState<{ p: Parcela; copiado: boolean } | null>(null);
  const [cartao, setCartao] = useState<{ p: Parcela; url: string; copiado: boolean } | null>(null);
  const [enviando, setEnviando] = useState<Parcela | null>(null);
  const [vendo, setVendo] = useState<number | null>(null);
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
  const aguardando = !!primeira && podeGravar && ((ABERTAS.includes(primeira.status) && !efetivada) || !!d?.parcelas.some((p) => (p.recebimento && !p.recebimento.validada_em && p.recebimento.situacao !== 'verificar') || (p.comprovante && !p.comprovante.validada_em)));
  const ritmo = primeira && ABERTAS.includes(primeira.status) && !primeira.recebimento && !primeira.comprovante ? 20000 : 60000; // só esperando a baixa: consulta mais devagar
  useEffect(() => {
    if (!aguardando) return;
    const t = setInterval(() => { if (!document.hidden) api.post<DadosCobranca>(`${url}/atualizar`).then(aplicar).catch(() => undefined); }, ritmo);
    return () => clearInterval(t);
  }, [aguardando, ritmo, url, aplicar]);

  // parcela vencida na data do pagamento: busca o valor com juros e multa
  const alvo = escola?.p.id; const dataPg = escola?.data || ''; const vencida = !!escola && !!dataPg && dataPg > escola.p.vencimento.slice(0, 10) && dataPg <= hojeCuiaba();
  useEffect(() => {
    if (!alvo) return undefined;
    setEscola((x) => (x ? { ...x, original: x.p.valor, comDesconto: null, atualizado: null, opcao: 'original', aviso: vencida ? 'Buscando o valor com juros e multa…' : '' } : x));
    if (!vencida) return undefined;
    let vale = true;
    api.get<{ original: number; com_desconto: number | null; atualizado: number | null }>(`${url}/${alvo}/valor?data=${dataPg}`).then((r) => { if (vale) setEscola((x) => (x ? { ...x, original: r.original, comDesconto: r.com_desconto, atualizado: r.atualizado, aviso: '' } : x)); }).catch(() => { if (vale) setEscola((x) => (x ? { ...x, original: x.p.integral, comDesconto: x.p.desconto > 0 ? x.p.integral - x.p.desconto : null, aviso: 'A Kedu não informou os juros e a multa agora. Registre sem eles ou tente mais tarde.' } : x)); });
    return () => { vale = false; };
  }, [alvo, dataPg, vencida, url]);

  async function exec(fn: () => Promise<DadosCobranca>, ok: string, modal = false) {
    flash.clear(); setErroModal(''); setOcupado(true);
    try { aplicar(await fn()); setCancelando(null); setEscola(null); flash.ok(ok); mudou.current(); } catch (e) { if (modal) setErroModal((e as Error).message); else flash.erro(e); } finally { setOcupado(false); }
  }
  async function tentarKedu() {
    flash.clear(); setOcupado(true);
    try {
      const n = await api.post<DadosCobranca>(`${url}/matricula-kedu`); aplicar(n);
      if (!n.kedu?.erro) flash.ok('Matrícula acertada na Kedu.');
    } catch (e) { flash.erro(e); } finally { setOcupado(false); }
  }
  async function registrar() {
    if (!escola || ocupado) return;
    flash.clear(); setErroModal(''); setOcupado(true);
    try {
      const n = await api.post<DadosCobranca>(`${url}/${escola.p.id}/recebido-na-escola`, { forma: escola.forma, data: escola.data, comprovante: escola.forma === 'dinheiro' ? '' : escola.comprovante, observacao: escola.observacao, com_encargos: escola.opcao === 'encargos', manter_desconto: escola.opcao === 'desconto', valor_visto: escola.atualizado });
      aplicar(n); setEscola(null); mudou.current(); window.dispatchEvent(new Event('recebimento-mudou'));
      const r = n.parcelas.find((x) => x.id === escola.p.id); const s = r?.recebimento;
      if (s?.validada_em) flash.ok('Pagamento registrado e baixa validada na Kedu.');
      else if (s?.situacao === 'verificar') flash.info(`Recebimento salvo, mas a baixa precisa de verificação: ${s.erro}`);
      else flash.info(`Recebimento salvo, mas a Kedu ainda não validou. ${s?.motivo} O sistema tenta de novo sozinho.`);
    } catch (e) { setErroModal((e as Error).message); } finally { setOcupado(false); }
  }
  async function noRecebimento(acao: 'reenviar' | 'cancelar') {
    const r = rec?.p.recebimento;
    if (!r || ocupado) return;
    flash.clear(); setErroModal(''); setOcupado(true);
    try {
      const n = await api.post<DadosCobranca>(`${url}/recebimentos/${r.id}/${acao}`, { motivo: rec?.motivo });
      aplicar(n); mudou.current(); window.dispatchEvent(new Event('recebimento-mudou'));
      const novo = n.parcelas.find((x) => x.id === rec!.p.id);
      if (acao === 'cancelar') { setRec(null); flash.ok('Recebimento cancelado. A parcela voltou a ficar em aberto.'); } else if (novo) { setRec({ p: novo, motivo: null, tentou: acao === 'reenviar' && !novo.recebimento?.validada_em }); }
    } catch (e) { setErroModal((e as Error).message); } finally { setOcupado(false); }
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
  const k0 = d.kedu; const semGarantia = !!k0 && !k0.garantia_possivel && !d.parcelas.length;
  const problema = k0?.erro || (k0?.documento === 'DENIED' ? `A Kedu negou o contrato${k0.documento_motivo ? `: ${k0.documento_motivo}` : '.'}` : '');
  const pagas = d.parcelas.filter((p) => p.status === 'PAID' || p.recebimento).length;
  return (
    <section className="cob" aria-label="Cobranças">
      <div className="cob-top">
        <h3>Cobranças</h3>
        {d.ambiente !== 'producao' && <span className="chip warn">Ambiente de testes da Kedu: nada é cobrado</span>}
        {k0?.registro && !problema && <span className="chip ok" title={`Matrícula ${k0.registro}`}>Matrícula na Kedu</span>}
        {k0 && d.parcelas.length > 0 && (d.parcelas.every((p) => p.garantida) ? <span className="chip ok">Com garantia</span> : k0.pelo_contrato && d.parcelas.every((p) => p.garantida !== false) ? <span className="chip ok" title="A Kedu não informa a garantia de cada parcela neste ambiente">Geradas pelo contrato</span> : <span className="chip mute">Sem garantia</span>)}
        {k0?.documento === 'PENDING_VALIDATION' && !problema && <span className="chip info">Contrato enviado</span>}
        <span style={{ flex: 1 }} />
        {d.parcelas.length > 0 && podeGravar && <button className="btn btn-sm" disabled={ocupado} onClick={() => void exec(() => api.post(`${url}/atualizar`), 'Situação atualizada.')}><Icon name="refresh" size={14} /> Atualizar</button>}
        {d.parcelas.length > 0 && pagas === 0 && !d.parcelas.some((p) => p.comprovante) && !efetivada && podeGravar && <button className="btn btn-sm btn-danger" disabled={ocupado} onClick={() => { setErroModal(''); setCancelando(''); }}>Cancelar cobranças</button>}
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}
      {problema && (
        <div className="cob-kedu" role="status">
          <p><b>Matrícula na Kedu:</b> {problema}{k0?.tenta_sozinho && ' O sistema tenta de novo sozinho.'}</p>
          {podeGravar && <button className="btn btn-sm" disabled={ocupado} onClick={() => void tentarKedu()}>{ocupado ? 'Tentando…' : 'Tentar de novo'}</button>}
        </div>
      )}
      {!d.parcelas.length ? (
        <div className="cob-vazio">
          <p>{d.situacao === 'criando' ? 'A geração anterior não terminou. Tente de novo: o que já foi criado é aproveitado e nada é cobrado em dobro.' : podeGerar && semGarantia ? k0?.garantia_motivo ? `${k0.garantia_motivo} Se gerar agora, as parcelas saem sem a garantia da Kedu.` : 'Há parcelas de meses que já venceram, e o contrato da Kedu só aceita uma por mês. Por isso, estas parcelas saem sem a garantia da Kedu.' : podeGerar ? 'O contrato está assinado. Gere as parcelas para entregar o boleto ou o Pix à família.' : 'As parcelas são geradas depois da assinatura do contrato.'}</p>
          <button className="btn btn-accent" disabled={ocupado || !podeGerar || !podeGravar} onClick={() => void exec(() => api.post(url, { sem_garantia: semGarantia }), 'Cobranças geradas.')}>{ocupado ? 'Gerando…' : d.situacao === 'criando' ? 'Tentar de novo' : semGarantia ? 'Gerar sem garantia' : 'Gerar cobranças'}</button>
          {d.situacao === 'criando' && podeGravar && <button className="lk" style={{ marginLeft: 12 }} disabled={ocupado} onClick={() => { setErroModal(''); setCancelando(''); }}>Desistir desta geração</button>}
        </div>
      ) : (
        <ul className="cob-lista">
          {(todas ? d.parcelas : d.parcelas.slice(0, 3)).map((p) => {
            const r = p.recebimento; const k = p.comprovante; const [rotulo, kind] = STATUS[p.status] || [p.status, 'mute']; const aberta = !r && !k && ABERTAS.includes(p.status);
            return (
              <li key={p.id} className={p.numero === 1 ? 'prim' : ''}>
                <span className="n">{p.numero}/{d.parcelas.length}</span>
                <span className="v"><b>{brl(r?.valor ?? p.valor)}</b><small>{r ? `recebida em ${dia(r.data)}` : p.status === 'PAID' ? `paga em ${dia(p.pago_em)}` : k ? `boleto pago em ${dia(k.data)}` : p.segunda_via ? `2ª via vence em ${dia(p.segunda_via)}` : `vence em ${dia(p.vencimento)}`}</small></span>
                {r ? <SeloBaixa v={r} desde={r.em} /> : k ? <SeloBaixa v={k} desde={k.em} /> : <span className={`chip ${kind}`}>{rotulo}</span>}
                <span className="acoes">
                  {aberta && p.pix && <button className="btn btn-sm" aria-label={`Ver Pix da parcela ${p.numero}`} onClick={() => setPix({ p, copiado: false })}>Pix</button>}
                  {aberta && <button className="btn btn-sm" aria-label={`Abrir boleto da parcela ${p.numero}`} onClick={() => void abrirBoleto(p)}>Boleto</button>}
                  {aberta && d.cartao && podeGravar && <button className="btn btn-sm" aria-label={`Cartão da parcela ${p.numero}`} disabled={ocupado} onClick={() => void abrirCartao(p)}>Cartão</button>}
                  {(aberta || (!r && !k && p.status === 'AWAITING_GENERATION')) && podeReceber && <button className="lk" aria-label={`Parcela ${p.numero} recebida na escola`} disabled={ocupado} onClick={() => { setErroModal(''); setEscola({ p, forma: '', data: hojeCuiaba(), comprovante: '', observacao: '', opcao: 'original', original: p.valor, comDesconto: null, atualizado: null, aviso: '' }); }}>Recebido na escola</button>}
                  {aberta && podeReceber && <button className="lk" aria-label={`Comprovante da parcela ${p.numero}`} disabled={ocupado} onClick={() => setEnviando(p)}>Tem comprovante</button>}
                  {k && <button className="btn btn-sm" aria-label={`Ver comprovante da parcela ${p.numero}`} onClick={() => setVendo(p.id)}>{k.validacao === 'problema' || k.validacao === 'atrasada' ? 'Verificar' : 'Comprovante'}</button>}
                  {r && <button className="btn btn-sm" aria-label={`Recebimento da parcela ${p.numero}`} onClick={() => { setErroModal(''); setRec({ p, motivo: null }); }}>{r.validacao === 'problema' || r.validacao === 'atrasada' ? 'Verificar' : 'Detalhes'}</button>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {d.parcelas.some((p) => ABERTAS.includes(p.status) && !p.recebimento && !p.comprovante) && <p className="cob-dica">Senha do boleto: os 5 primeiros números do CPF do responsável.{d.parcelas.some((p) => ABERTAS.includes(p.status) && !p.pix && !p.recebimento && !p.comprovante) && (d.parcelas.some((p) => ABERTAS.includes(p.status) && p.pix) ? ' Algumas parcelas estão sem Pix: a Kedu não enviou o código delas.' : ' O Pix ainda não foi enviado pela Kedu; quando chegar, o botão "Pix" aparece em cada parcela.')}</p>}
      {(() => { const p = d.parcelas.find((x) => x.desconto > 0 && ABERTAS.includes(x.status)); return p && <p className="cob-dica">O desconto de {brl(p.desconto)} vale até o vencimento. Depois, a parcela volta a {brl(p.integral)}, com multa e juros.</p>; })()}
      {d.parcelas.length > 3 && <button className="lk" aria-expanded={todas} onClick={() => setTodas(!todas)}>{todas ? 'Mostrar só as primeiras' : `Ver as ${d.parcelas.length} parcelas (${pagas} paga${pagas === 1 ? '' : 's'})`}</button>}
      {enviando && <EnviarComprovante<DadosCobranca> matriculaId={matriculaId} cobrancaId={enviando.id} numero={enviando.numero} onFechar={() => setEnviando(null)} onFeito={(n) => { const k = n.parcelas.find((x) => x.id === enviando.id)?.comprovante; aplicar(n); setEnviando(null); mudou.current(); if (k?.validacao === 'atrasada') flash.info('Comprovante guardado, mas o prazo do banco já passou: verifique presencialmente antes de considerar pago.'); else flash.ok(`Baixa provisória registrada. A Kedu tem até ${dia(k?.prazo || null)} para confirmar.`); }} />}
      {(() => { const p = d.parcelas.find((x) => x.id === vendo); return p?.comprovante && <VerComprovante<DadosCobranca> key={`${p.comprovante.id}-${p.comprovante.validacao}`} matriculaId={matriculaId} numero={p.numero} c={p.comprovante} podeConferir={podeReceber} onFechar={() => setVendo(null)} onFeito={(n, confere) => { aplicar(n); setVendo(null); mudou.current(); flash.ok(confere ? 'Verificação registrada. A Kedu ganhou mais 2 dias úteis.' : 'Comprovante recusado. A parcela voltou a ficar em aberto.'); }} />; })()}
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
              <p><b>{brl(pix.p.valor)}</b><br />vence em {dia(pix.p.segunda_via || pix.p.vencimento)}</p>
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
          {(d.parcelas.some((p) => p.garantida) || k0?.pelo_contrato) && <p><b>Estas parcelas saíram do contrato, com a garantia da Kedu.</b> Se você não gerar outras no lugar, ela pode descontar o valor do repasse da escola.</p>}
          <div className="field"><label htmlFor="cob-c1">Motivo</label><input className="input" id="cob-c1" value={cancelando} maxLength={200} onChange={(e) => setCancelando(e.target.value)} /></div>
        </Modal>
      )}
      {escola && (() => {
        const total = escola.opcao === 'encargos' && escola.atualizado ? escola.atualizado : escola.opcao === 'desconto' && escola.comDesconto ? escola.comDesconto : escola.original;
        const opcoes = ([['original', escola.original, escola.comDesconto ? 'integral, sem juros e multa' : 'valor original'], ['encargos', escola.atualizado, 'com juros e multa'], ['desconto', escola.comDesconto, 'com o desconto mantido']] as const).filter(([, v]) => !!v);
        const dataRuim = !escola.data || escola.data > hojeCuiaba();
        return (
          <Modal title={`Parcela ${escola.p.numero} recebida na escola`} onClose={() => !ocupado && setEscola(null)} footer={<><button className="btn" disabled={ocupado} onClick={() => setEscola(null)}>Voltar</button><button className="btn btn-primary" disabled={ocupado || !escola.forma || dataRuim || escola.aviso.startsWith('Buscando')} onClick={() => void registrar()}>{ocupado ? 'Registrando…' : `Registrar ${brl(total)}`}</button></>}>
            {erroModal && <Alert kind="error">{erroModal}</Alert>}
            <p style={{ marginTop: 0 }}>Use só quando a família pagou diretamente na escola. A baixa também é feita na Kedu; se o boleto ainda estiver sendo registrado, ela vai depois, sozinha.</p>
            <div className="cob-form">
              <div className="field"><label htmlFor="cob-c2">Forma</label><select className="input" id="cob-c2" value={escola.forma} onChange={(e) => setEscola({ ...escola, forma: e.target.value })}><option value="">Selecione…</option>{Object.entries(FORMA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div className="field"><label htmlFor="cob-c4">Data do pagamento</label><input className="input" id="cob-c4" type="date" max={hojeCuiaba()} value={escola.data} onChange={(e) => setEscola({ ...escola, data: e.target.value })} /></div>
            </div>
            {opcoes.length > 1 && (
              <fieldset className="cob-encargos"><legend>Venceu em {dia(escola.p.vencimento)}. Quanto a família pagou?</legend>
                {opcoes.map(([k, v, t]) => <label key={k}><input type="radio" name="cob-enc" checked={escola.opcao === k} onChange={() => setEscola({ ...escola, opcao: k })} /> {brl(v)}, {t}</label>)}
              </fieldset>
            )}
            {escola.aviso && <p className="cob-dica" role="status">{escola.aviso}</p>}
            {escola.forma && escola.forma !== 'dinheiro' && <div className="field" style={{ marginTop: 10 }}><label htmlFor="cob-c5">Comprovante (NSU ou identificador)</label><input className="input" id="cob-c5" value={escola.comprovante} maxLength={100} autoComplete="off" onChange={(e) => setEscola({ ...escola, comprovante: e.target.value })} /><div className="hint">Opcional. Nunca escreva o número do cartão.</div></div>}
            <div className="field" style={{ marginTop: 10 }}><label htmlFor="cob-c3">Observação (opcional)</label><input className="input" id="cob-c3" value={escola.observacao} maxLength={200} onChange={(e) => setEscola({ ...escola, observacao: e.target.value })} /></div>
            <p className="cob-dica">Oriente a família a não pagar o boleto desta parcela, mesmo que já o tenha baixado.</p>
          </Modal>
        );
      })()}
      {rec?.p.recebimento && (() => {
        const r = rec.p.recebimento;
        return (
          <Modal title={`Recebimento da parcela ${rec.p.numero}`} onClose={() => !ocupado && setRec(null)} footer={rec.motivo === null ? <>
            {podeReceber && <button className="btn btn-danger" disabled={ocupado} onClick={() => { setErroModal(''); setRec({ ...rec, motivo: '' }); }}>Cancelar recebimento</button>}
            {podeReceber && !r.validada_em && <button className="btn" disabled={ocupado} onClick={() => void noRecebimento('reenviar')}>{ocupado ? 'Tentando…' : 'Tentar de novo'}</button>}
            <button className="btn btn-primary" disabled={ocupado} onClick={() => setRec(null)}>Fechar</button></>
            : <><button className="btn" disabled={ocupado} onClick={() => { setErroModal(''); setRec({ ...rec, motivo: null }); }}>Voltar</button><button className="btn btn-danger" disabled={ocupado || rec.motivo.trim().length < 5} onClick={() => void noRecebimento('cancelar')}>{ocupado ? 'Cancelando…' : 'Cancelar recebimento'}</button></>}>
            {erroModal && <Alert kind="error">{erroModal}</Alert>}
            {rec.motivo === null ? <>
              {rec.tentou && <Alert kind="info">Tentamos agora, e a Kedu ainda não aceitou. Não precisa clicar de novo.</Alert>}
              <SeloBaixa v={r} desde={r.em} />
              {!r.validada_em && <p style={{ margin: '10px 0 0' }}>{r.motivo} {r.proxima_em ? 'O recebimento está salvo e o sistema tenta de novo sozinho.' : 'O recebimento está salvo, mas o sistema parou de tentar.'}{r.ultima_em && ` Última tentativa em ${horario(r.ultima_em)}.`}</p>}
              <dl className="cob-det"><dt>Valor</dt><dd>{brl(r.valor)}</dd><dt>Pago em</dt><dd>{dia(r.data)}</dd><dt>Forma</dt><dd>{FORMA[r.forma]}</dd>{r.comprovante && <><dt>Comprovante</dt><dd>{r.comprovante}</dd></>}{r.observacao && <><dt>Observação</dt><dd>{r.observacao}</dd></>}<dt>Registrado por</dt><dd>{r.por || '—'}</dd></dl>
            </> : <>
              <p style={{ marginTop: 0 }}>Use para corrigir um registro errado. {r.situacao === 'concluida' ? 'A baixa também é desfeita na Kedu. ' : ''}A parcela volta a ficar em aberto. <b>Isto não devolve dinheiro à família.</b></p>
              <div className="field"><label htmlFor="cob-c6">Motivo</label><input className="input" id="cob-c6" autoFocus value={rec.motivo} maxLength={200} onChange={(e) => setRec({ ...rec, motivo: e.target.value })} /></div>
            </>}
          </Modal>
        );
      })()}
    </section>
  );
}
