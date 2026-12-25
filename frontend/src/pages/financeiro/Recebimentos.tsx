import { useState } from 'react';
import { Link } from 'react-router-dom';
import { qs } from '../../api';
import { useAuth } from '../../auth';
import { Alert, DataTable, Pagination } from '../../components/ui';
import { brl } from '../../lib/matriculas';
import { fmtData } from '../../lib/utils';
import { Cabecalho, Cartao, MESES, Vazio, plural, useBusca, useImportacao } from './comum';

type Situacao = 'recebido' | 'a_receber' | 'vencido' | 'cancelado' | 'estornado';
interface Totais { recebido: number; a_receber: number; vencido: number; total: number; parcelas: number }
interface Resumo extends Totais { ano: number; anos: number[]; meses: (Totais & { mes: number })[]; ja_vencia: number; descontos: number; series: (Totais & { serie: string })[]; formas: { forma: string; parcelas: number; valor: number }[]; fora: { cancelados: number; estornados: number } }
interface Titulo { id: number; situacao: Situacao; nota: string | null; valor: number; recebido: number; aberto: number; corrigido: number | null; vencimento: string; pago_em: string | null; descricao: string | null; numero: number | null; aluno: string | null; serie: string | null; responsavel: string | null; matricula_id: number | null }
interface Pagina { total: number; porPagina: number; pagina: number; recebido: number; aberto: number; itens: Titulo[] }

const SERIES = [['recebido', 'Recebido'], ['a_receber', 'A receber'], ['vencido', 'Vencido']] as const;
const SITUACAO: Record<Situacao, [string, string]> = { recebido: ['Recebida', 'ok'], a_receber: ['A receber', 'mute'], vencido: ['Vencida', 'danger'], cancelado: ['Cancelada', 'mute'], estornado: ['Estornada', 'warn'] };
const FORMA: Record<string, string> = { PIX: 'Pix', PIX_QR_CODE: 'Pix', PIX_ESCOLA: 'Pix na escola', COBRANCA_BANCARIA: 'Boleto', DINHEIRO: 'Dinheiro na escola', MAQUINETA_ESCOLA: 'Maquininha da escola', MAQUINETA_KEDU: 'Maquininha da Kedu', CARTAO_CREDITO: 'Cartão de crédito', CARTAO_DEBITO: 'Cartão de débito', LINK_PAGAMENTO: 'Link de pagamento', TESOURARIA: 'Tesouraria da escola', TRANSFERENCIA: 'Transferência', DEPOSITO_BANCARIO: 'Depósito', CHEQUE: 'Cheque', TED: 'TED', REPASSE: 'Repasse' };
const nomeForma = (f: string) => FORMA[f] || (f ? f.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Não informada');

export default function Recebimentos() {
  const imp = useImportacao();
  const { can } = useAuth();
  const [ano, setAno] = useState(new Date().getFullYear());
  const [f, setF] = useState<{ mes: string; situacao: string; serie: string; busca: string }>({ mes: '', situacao: '', serie: '', busca: '' });
  const [pagina, setPagina] = useState(1);
  const filtrar = (x: Partial<typeof f>) => { setF({ ...f, ...x }); setPagina(1); };
  const { d, erro } = useBusca<Resumo>(`/financeiro/resumo${qs({ ano })}`, imp.versao);
  const lista = useBusca<Pagina>(`/financeiro/titulos${qs({ ano, ...f, pagina })}`, imp.versao);
  const pct = d && d.ja_vencia > 0 ? (d.vencido / d.ja_vencia) * 100 : null;
  const pronto = d && d.ano === ano ? d : null;
  const l = lista.d;
  return (
    <>
      <Cabecalho titulo="Recebimentos" imp={imp} ano={ano}>
        <label className="switch">Ano <select className="input" style={{ marginLeft: 6 }} value={ano} onChange={(e) => { setAno(Number(e.target.value)); filtrar({ mes: '', serie: '' }); }}>{[...new Set([ano, ...(d?.anos || [])])].sort((a, b) => b - a).map((a) => <option key={a}>{a}</option>)}</select></label>
      </Cabecalho>
      {(erro || lista.erro) && <Alert>{erro || lista.erro}</Alert>}
      {imp.e && !imp.e.em ? <Vazio e={imp.e} /> : pronto && !pronto.parcelas ? <div className="card empty">Nenhuma parcela com vencimento em {ano} na Kedu.</div> : pronto && (
        <>
          <div className="fin-cartoes">
            <Cartao rotulo={`Total de ${ano}`} valor={brl(pronto.total)} texto={plural(pronto.parcelas, 'parcela', 'parcelas')} />
            <Cartao cor="recebido" rotulo="Recebido" valor={brl(pronto.recebido)} texto={pronto.descontos > 0 ? `${brl(pronto.descontos)} de desconto dado` : undefined} />
            <Cartao cor="a_receber" rotulo="A receber" valor={brl(pronto.a_receber)} texto="já com o desconto de pontualidade" />
            <Cartao cor="vencido" rotulo="Vencido" valor={brl(pronto.vencido)} texto={pct !== null ? `${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do que já venceu, sem juros` : 'sem juros'} />
          </div>
          <section className="card">
            <h2 className="fin-h">Mês a mês</h2>
            <p className="muted fin-sub">Pela data de vencimento da parcela, não pela data em que o dinheiro entrou. Clique em um mês para ver as parcelas dele.</p>
            <Barras meses={pronto.meses} mes={f.mes} onMes={(m) => filtrar({ mes: f.mes === m ? '' : m })} />
            <div className="rd-scroll">
              <table className="fin-tab">
                <thead><tr><th>Mês</th><th>Parcelas</th><th>Recebido</th><th>A receber</th><th>Vencido</th><th>Total</th></tr></thead>
                <tbody>{pronto.meses.filter((m) => m.parcelas).map((m) => <tr key={m.mes}><td>{MESES[m.mes - 1]}</td><td>{m.parcelas}</td><td>{brl(m.recebido)}</td><td>{brl(m.a_receber)}</td><td className={m.vencido ? 'ruim' : ''}>{brl(m.vencido)}</td><td><b>{brl(m.total)}</b></td></tr>)}</tbody>
              </table>
            </div>
          </section>
          <div className="fin-duas">
            <section className="card">
              <h2 className="fin-h">Por série</h2>
              <div className="rd-scroll"><table className="fin-tab">
                <thead><tr><th>Série</th><th>Recebido</th><th>A receber</th><th>Vencido</th></tr></thead>
                <tbody>{pronto.series.map((s) => <tr key={s.serie}><td>{s.serie}</td><td>{brl(s.recebido)}</td><td>{brl(s.a_receber)}</td><td className={s.vencido ? 'ruim' : ''}>{brl(s.vencido)}</td></tr>)}</tbody>
              </table></div>
            </section>
            <section className="card">
              <h2 className="fin-h">Como as famílias pagaram</h2>
              {pronto.formas.length ? <div className="rd-scroll"><table className="fin-tab">
                <thead><tr><th>Forma</th><th>Parcelas</th><th>Valor</th></tr></thead>
                <tbody>{pronto.formas.map((x) => <tr key={x.forma}><td>{nomeForma(x.forma)}</td><td>{x.parcelas}</td><td>{brl(x.valor)}</td></tr>)}</tbody>
              </table></div> : <p className="muted">Nenhuma parcela paga ainda.</p>}
            </section>
          </div>
          <section>
            <h2 className="fin-h">Parcelas</h2>
            <div className="toolbar fin-filtros">
              <input className="input" style={{ maxWidth: 260 }} type="search" aria-label="Buscar aluno ou responsável" placeholder="Aluno ou responsável" value={f.busca} onChange={(e) => filtrar({ busca: e.target.value })} />
              <select className="input" aria-label="Mês" value={f.mes} onChange={(e) => filtrar({ mes: e.target.value })}><option value="">Todos os meses</option>{MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
              <select className="input" aria-label="Situação" value={f.situacao} onChange={(e) => filtrar({ situacao: e.target.value })}><option value="">Todas as situações</option><option value="recebido">Recebidas</option><option value="a_receber">A receber</option><option value="vencido">Vencidas</option>{pronto.fora.cancelados > 0 && <option value="cancelado">Canceladas ({pronto.fora.cancelados})</option>}{pronto.fora.estornados > 0 && <option value="estornado">Estornadas ({pronto.fora.estornados})</option>}</select>
              <select className="input" aria-label="Série" value={f.serie} onChange={(e) => filtrar({ serie: e.target.value })}><option value="">Todas as séries</option>{pronto.series.map((s) => <option key={s.serie}>{s.serie}</option>)}</select>
              <a className="btn" href={`/api/financeiro/titulos.csv${qs({ ano, ...f })}`}>Baixar planilha</a>
              <button className="btn" onClick={() => window.print()}>Imprimir</button>
            </div>
            <DataTable loading={!l} cartoes rows={l?.itens || []} rowKey={(t) => t.id} empty="Nenhuma parcela com esses filtros." cols={[
              { header: 'Aluno', render: (t) => <span className="db-dois"><b>{t.matricula_id && can('academico.alunos') ? <Link to={`/academico/matriculas/${t.matricula_id}`}>{t.aluno || '—'}</Link> : t.aluno || '—'}</b><small>{[t.serie, t.responsavel].filter(Boolean).join(' · ')}</small></span> },
              { header: 'Parcela', render: (t) => <span className="db-dois">{t.numero ? `${t.numero}ª` : t.descricao || '—'}<small>vence em {fmtData(t.vencimento)}</small></span> },
              { header: 'Situação', render: (t) => <div className="db-sit"><span className={`chip ${SITUACAO[t.situacao][1]}`}>{SITUACAO[t.situacao][0]}</span>{t.pago_em && t.situacao === 'recebido' && <small>em {fmtData(t.pago_em)}</small>}{t.nota && <small>{t.nota}</small>}</div> },
              { header: 'Valor', render: (t) => brl(t.valor) },
              { header: 'Recebido', render: (t) => (t.recebido ? brl(t.recebido) : '—') },
              { header: 'Em aberto', render: (t) => (t.aberto ? brl(t.aberto) : '—') },
            ]} />
            {l && l.total > 0 && <p className="muted">{plural(l.total, 'parcela', 'parcelas')}: {brl(l.recebido)} recebidos e {brl(l.aberto)} em aberto.</p>}
            {l && l.total > l.porPagina && <Pagination pagina={l.pagina} porPagina={l.porPagina} total={l.total} onChange={setPagina} />}
          </section>
        </>
      )}
    </>
  );
}

const passo = (max: number) => { const p = 10 ** Math.floor(Math.log10(max || 1)); return [1, 2, 2.5, 5, 10].map((k) => (k * p) / 2).find((s) => s * 4 >= max) || p * 5; };
const curto = (v: number) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : v.toLocaleString('pt-BR'));
/** Barras empilhadas por mês. A tabela abaixo traz os mesmos números. */
function Barras({ meses, mes, onMes }: { meses: Resumo['meses']; mes: string; onMes: (m: string) => void }) {
  const [sobre, setSobre] = useState<number | null>(null);
  const s = passo(Math.max(...meses.map((m) => m.total))); const topo = s * 4;
  return (
    <>
      <ul className="fin-leg">{SERIES.map(([k, r]) => <li key={k}><i className={k} />{r}</li>)}</ul>
      <div className="fin-graf" onMouseLeave={() => setSobre(null)}>
        <div className="fin-eixo" aria-hidden="true">{[4, 3, 2, 1, 0].map((i) => <span key={i} style={{ bottom: `${i * 25}%` }}>{curto(s * i)}</span>)}</div>
        <div className="fin-area">
          {[1, 2, 3, 4].map((i) => <hr key={i} />)}
          {meses.map((m, i) => (
            <button key={m.mes} type="button" className={`fin-col${mes && mes !== String(m.mes) ? ' apagada' : ''}`} disabled={!m.parcelas} aria-pressed={mes === String(m.mes)}
              aria-label={`${MESES[i]}: ${brl(m.recebido)} recebidos, ${brl(m.a_receber)} a receber, ${brl(m.vencido)} vencidos`}
              onMouseEnter={() => setSobre(i)} onFocus={() => setSobre(i)} onBlur={() => setSobre(null)} onClick={() => onMes(String(m.mes))}>
              <span className="fin-pilha">{SERIES.map(([k]) => (m[k] > 0 ? <i key={k} className={k} style={{ height: `${(m[k] / topo) * 100}%` }} /> : null))}</span>
              <span className="fin-mes">{MESES[i]}</span>
            </button>
          ))}
          {sobre !== null && meses[sobre].parcelas > 0 && (
            <div className={`fin-dica${sobre > 7 ? ' esq' : ''}`} style={{ left: `${((sobre + 0.5) / 12) * 100}%` }}>
              <b>{MESES[sobre]}</b>{SERIES.map(([k, r]) => <span key={k}><i className={k} />{r}<em>{brl(meses[sobre][k])}</em></span>)}<span>Total<em>{brl(meses[sobre].total)}</em></span>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
