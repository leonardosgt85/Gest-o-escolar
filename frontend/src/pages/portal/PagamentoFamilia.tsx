import { useState } from 'react';
import QrCode from '../../components/QrCode';

export interface Pagamento {
  teste: boolean; cartao: boolean;
  parcela: { valor: number; vencimento: string; aberta: boolean; registrando: boolean; pix: string | null; linha_digitavel: string | null } | null;
}
type Forma = 'pix' | 'boleto' | 'cartao';
const NOMES: Record<Forma, string> = { pix: 'Pix', boleto: 'Boleto', cartao: 'Cartão de crédito' };
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dia = (v: string) => v.slice(0, 10).split('-').reverse().join('/');

/** Pagamento da 1ª parcela no link da família: Pix, boleto ou cartão. */
export default function PagamentoFamilia({ dados, ocupado, gerar, abrir }: { dados: Pagamento; ocupado: boolean; gerar: () => void; abrir: (forma: 'boleto' | 'cartao') => Promise<string> }) {
  const p = dados.parcela;
  const formas = (['pix', 'boleto', 'cartao'] as Forma[]).filter((f) => (f === 'pix' ? !!p?.pix : f === 'cartao' ? dados.cartao : true));
  const [escolhida, setEscolhida] = useState<Forma | null>(null);
  const forma = escolhida && formas.includes(escolhida) ? escolhida : formas[0];
  const [abrindo, setAbrindo] = useState(false);
  const [erro, setErro] = useState('');
  const [copiado, setCopiado] = useState('');

  const aviso = dados.teste && <div className="pt-alert err"><b>Ambiente de testes.</b> Não pague: este Pix, boleto ou link não vale.</div>;
  if (!p) return (
    <>
      {aviso}
      <p className="pt-muted">Contrato assinado. Falta só a 1ª parcela, que você paga aqui mesmo.</p>
      <button className="pt-btn" disabled={ocupado} onClick={gerar}>{ocupado ? 'Gerando… pode levar alguns segundos' : 'Gerar pagamento'}</button>
    </>
  );
  if (!p.aberta) return <p className="pt-muted">A situação desta parcela mudou. Fale com a secretaria.</p>;

  async function ir(f: 'boleto' | 'cartao') {
    setErro(''); setAbrindo(true);
    const aba = window.open('', '_blank'); // abre já no toque, senão o celular bloqueia
    try {
      const url = await abrir(f);
      if (aba) { aba.opener = null; aba.location.href = url; } else window.location.href = url;
    } catch (e) { aba?.close(); setErro(e instanceof Error ? e.message : 'Não foi possível abrir. Tente de novo.'); } finally { setAbrindo(false); }
  }
  async function copiar(texto: string, qual: string, campo: string) {
    try { await navigator.clipboard.writeText(texto); setCopiado(qual); } catch { document.querySelector<HTMLTextAreaElement>(`#${campo}`)?.select(); }
  }
  const codigo = (texto: string, qual: string, rotulo: string) => (
    <>
      <textarea id={`pt-${qual}`} className="pt-codigo" readOnly rows={qual === 'pix' ? 4 : 2} aria-label={rotulo} value={texto} onFocus={(e) => e.target.select()} />
      <button className={`pt-btn ${qual === 'pix' ? '' : 'ghost'}`} onClick={() => void copiar(texto, qual, `pt-${qual}`)}>{copiado === qual ? 'Copiado' : `Copiar ${rotulo[0].toLowerCase()}${rotulo.slice(1)}`}</button>
    </>
  );

  return (
    <>
      {aviso}
      <p className="pt-valor">1ª parcela: <b>{brl(p.valor)}</b> · vence em <b>{dia(p.vencimento)}</b></p>
      {formas.length > 1 && (
        <div className="pt-formas" role="group" aria-label="Forma de pagamento">
          {formas.map((f) => <button key={f} aria-pressed={forma === f} className={forma === f ? 'on' : ''} onClick={() => { setEscolhida(f); setErro(''); }}>{NOMES[f]}</button>)}
        </div>
      )}
      {forma === 'pix' && p.pix && (
        <div className="pt-pix">
          <QrCode texto={p.pix} rotulo="QR Code Pix da 1ª parcela" lado={200} />
          <div><p className="pt-muted">No aplicativo do banco, escaneie o QR Code ou use o Pix copia e cola.</p>{codigo(p.pix, 'pix', 'Código Pix')}</div>
        </div>
      )}
      {forma === 'boleto' && (
        <div>
          <p className="pt-muted">Senha para abrir o PDF: os 5 primeiros números do seu CPF.{p.registrando ? ' O boleto acabou de ser criado e pode levar algumas horas para o banco aceitar o pagamento.' : ''}</p>
          <button className="pt-btn" disabled={abrindo} onClick={() => void ir('boleto')}>{abrindo ? 'Abrindo…' : 'Abrir boleto'}</button>
          {p.linha_digitavel && <div style={{ marginTop: 14 }}><p className="pt-muted">Ou copie a linha digitável:</p>{codigo(p.linha_digitavel, 'linha', 'Linha digitável')}</div>}
        </div>
      )}
      {forma === 'cartao' && (
        <div>
          <p className="pt-muted">Você vai para a página segura de pagamento. Os dados do cartão são digitados lá, e a escola não tem acesso a eles.</p>
          <button className="pt-btn" disabled={abrindo} onClick={() => void ir('cartao')}>{abrindo ? 'Abrindo…' : 'Pagar com cartão'}</button>
        </div>
      )}
      {erro && <div className="pt-alert err" role="alert">{erro}</div>}
      <p className="pt-muted" style={{ marginTop: 14 }}>Pague por uma forma só. Depois do pagamento, esta página confirma sozinha; o boleto pode levar até 3 dias úteis.</p>
    </>
  );
}
