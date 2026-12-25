import { useState } from 'react';
import { Link } from 'react-router-dom';
import { qs } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Modal } from '../../components/ui';
import { brl } from '../../lib/matriculas';
import { fmtData } from '../../lib/utils';
import { Cabecalho, Cartao, Vazio, plural, useBusca, useImportacao } from './comum';

interface Parcela { id: number; aluno: string | null; numero: number | null; descricao: string | null; vencimento: string; dias: number; aberto: number; corrigido: number | null; matricula_id: number | null }
interface Familia { chave: string; responsavel: string; fone: string | null; alunos: string[]; series: string[]; parcelas: Parcela[]; total: number; corrigido: number | null; dias: number; desde: string }
interface Dados { familias: number; parcelas: number; total: number; corrigido: number | null; faixas: { faixa: string; familias: number; total: number }[]; itens: Familia[]; fora: { id: number; aluno: string | null; responsavel: string | null; vencimento: string; aberto: number; nota: string; matricula_id: number | null }[]; compensando: number }
const FAIXA: Record<string, string> = { ate30: 'Até 30 dias', de31a60: '31 a 60 dias', de61a90: '61 a 90 dias', mais90: 'Mais de 90 dias' };

export default function Inadimplencia() {
  const imp = useImportacao();
  const { can } = useAuth();
  const [busca, setBusca] = useState('');
  const [faixa, setFaixa] = useState('');
  const [aberta, setAberta] = useState<Familia | null>(null);
  const { d, erro } = useBusca<Dados>(`/financeiro/inadimplencia${qs({ busca, faixa })}`, imp.versao);
  const maior = Math.max(1, ...(d?.faixas.map((x) => x.total) || []));
  return (
    <>
      <Cabecalho titulo="Inadimplência" imp={imp}><span className="muted">Todos os anos, por família</span></Cabecalho>
      {erro && <Alert>{erro}</Alert>}
      {imp.e && !imp.e.em ? <Vazio e={imp.e} /> : d && (
        <>
          <div className="fin-cartoes">
            <Cartao cor="vencido" rotulo="Vencido, sem juros" valor={brl(d.total)} texto={d.corrigido !== null ? `${brl(d.corrigido)} com juros e multa` : undefined} />
            <Cartao rotulo="Famílias" valor={d.familias.toLocaleString('pt-BR')} />
            <Cartao rotulo="Parcelas vencidas" valor={d.parcelas.toLocaleString('pt-BR')} />
          </div>
          {d.familias > 0 && (
            <section className="card">
              <h2 className="fin-h">Há quanto tempo</h2>
              <p className="muted fin-sub">Conta a parcela mais antiga de cada família. Clique para filtrar a lista.</p>
              <div className="fin-faixas">
                {d.faixas.map((x) => (
                  <button key={x.faixa} type="button" className={faixa && faixa !== x.faixa ? 'apagada' : ''} aria-pressed={faixa === x.faixa} disabled={!x.familias} onClick={() => setFaixa(faixa === x.faixa ? '' : x.faixa)}>
                    <span>{FAIXA[x.faixa]}</span><span className="fin-trilho"><i style={{ width: `${(x.total / maior) * 100}%` }} /></span><b>{brl(x.total)}</b><small>{plural(x.familias, 'família', 'famílias')}</small>
                  </button>
                ))}
              </div>
            </section>
          )}
          <div className="fin-aviso"><Alert kind="info" fixo>Este relatório é da última atualização. Antes de falar com uma família, confirme se ela já pagou{can('academico.alunos') ? <> em <Link to="/academico/dashboard/inadimplentes">Alunos inadimplentes</Link></> : ' com a secretaria'}.</Alert></div>
          <div className="toolbar fin-filtros">
            <input className="input" style={{ maxWidth: 300 }} type="search" aria-label="Buscar responsável ou aluno" placeholder="Responsável ou aluno" value={busca} onChange={(e) => setBusca(e.target.value)} />
            {faixa && <button className="btn" onClick={() => setFaixa('')}>{FAIXA[faixa]} ×</button>}
            <a className="btn" href={`/api/financeiro/inadimplencia.csv${qs({ busca, faixa })}`}>Baixar planilha</a>
            <button className="btn" onClick={() => window.print()}>Imprimir</button>
          </div>
          <div className="table-wrap">
            <table className="data cartoes">
              <thead><tr><th>Responsável</th><th>Alunos</th><th>Atraso</th><th>Total</th><th /></tr></thead>
              <tbody>
                {!d.itens.length && <tr><td colSpan={5} className="empty">{busca || faixa ? 'Nenhuma família com esses filtros.' : 'Nenhuma parcela vencida.'}</td></tr>}
                {d.itens.map((x) => (
                    <tr key={x.chave}>
                      <td data-label="Responsável"><span className="db-dois"><b>{x.responsavel}</b>{x.fone && <small>{x.fone}</small>}</span></td>
                      <td data-label="Alunos"><span className="db-dois">{x.alunos.join(', ') || '—'}{x.series.length > 0 && <small>{x.series.join(', ')}</small>}</span></td>
                      <td data-label="Atraso"><span className="db-dois">{plural(x.dias, 'dia', 'dias')}<small>desde {fmtData(x.desde)}</small></span></td>
                      <td data-label="Total"><span className="db-dois"><b>{brl(x.total)}</b><small>{x.corrigido !== null ? `${brl(x.corrigido)} com juros e multa` : 'sem juros'}</small></span></td>
                      <td data-label="Parcelas"><button className="btn btn-sm" aria-label={`Ver as parcelas de ${x.responsavel}`} onClick={() => setAberta(x)}>{plural(x.parcelas.length, 'parcela', 'parcelas')}</button></td>
                    </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.fora.length > 0 && (
            <section className="card" style={{ marginTop: 16 }}>
              <h2 className="fin-h">Vencidas que não são cobradas</h2>
              <p className="muted fin-sub">Fora do total acima, porque o pagamento ou um acordo está em andamento.</p>
              <div className="rd-scroll"><table className="fin-tab esq">
                <thead><tr><th>Aluno</th><th>Vencimento</th><th>Valor</th><th>Motivo</th></tr></thead>
                <tbody>{d.fora.map((x) => <tr key={x.id}><td>{x.aluno || x.responsavel || '—'}</td><td>{fmtData(x.vencimento)}</td><td>{brl(x.aberto)}</td><td>{x.nota}</td></tr>)}</tbody>
              </table></div>
            </section>
          )}
          {d.compensando > 0 && <p className="muted">{plural(d.compensando, 'parcela venceu', 'parcelas venceram')} há até 2 dias úteis e ainda não {d.compensando === 1 ? 'conta' : 'contam'} como atraso: é o prazo do banco para avisar o pagamento.</p>}
        </>
      )}
      {aberta && (
        <Modal wide title={aberta.responsavel} onClose={() => setAberta(null)} footer={<button className="btn" onClick={() => setAberta(null)}>Fechar</button>}>
          <p style={{ marginTop: 0 }}><b>{brl(aberta.total)}</b> em {plural(aberta.parcelas.length, 'parcela', 'parcelas')}{aberta.corrigido !== null && `, ${brl(aberta.corrigido)} com juros e multa`}.{aberta.fone && ` Telefone: ${aberta.fone}.`}</p>
          <div className="rd-scroll"><table className="fin-tab">
            <thead><tr><th>Aluno</th><th>Parcela</th><th>Vencimento</th><th>Dias</th><th>Sem juros</th><th>Com juros e multa</th></tr></thead>
            <tbody>{aberta.parcelas.map((p) => <tr key={p.id}><td>{p.matricula_id && can('academico.alunos') ? <Link to={`/academico/matriculas/${p.matricula_id}`}>{p.aluno || '—'}</Link> : p.aluno || '—'}</td><td>{p.numero ? `${p.numero}ª` : p.descricao || '—'}</td><td>{fmtData(p.vencimento)}</td><td>{p.dias}</td><td>{brl(p.aberto)}</td><td>{p.corrigido !== null ? brl(p.corrigido) : '—'}</td></tr>)}</tbody>
          </table></div>
        </Modal>
      )}
    </>
  );
}
