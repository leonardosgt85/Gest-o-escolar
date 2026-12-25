import { useState } from 'react';
import { qs } from '../../api';
import { Alert } from '../../components/ui';
import { Cabecalho, MESES, Vazio, useBusca, useImportacao } from './comum';

interface Dados { ano: number; anos: number[]; linhas: { tipo: string; meses: number[]; total: number }[]; erro: string | null; importado: boolean }
const reais = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nome = (t: string) => (/^[A-Z_]+$/.test(t) ? t.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : t);

export default function Repasse() {
  const imp = useImportacao();
  const [ano, setAno] = useState(new Date().getFullYear());
  const { d, erro } = useBusca<Dados>(`/financeiro/repasse${qs({ ano })}`, imp.versao);
  const vazio = d && !d.linhas.some((l) => l.total || l.meses.some(Boolean));
  return (
    <>
      <Cabecalho titulo="Repasse da Kedu" imp={imp} ano={ano}>
        <label className="switch">Ano <select className="input" style={{ marginLeft: 6 }} value={ano} onChange={(e) => setAno(Number(e.target.value))}>{[...new Set([ano, ...(d?.anos || [])])].sort((a, b) => b - a).map((a) => <option key={a}>{a}</option>)}</select></label>
        <button className="btn fin-nao-imprime" disabled={!!vazio} onClick={() => window.print()}>Imprimir</button>
      </Cabecalho>
      {erro && <Alert>{erro}</Alert>}
      {imp.e && !imp.e.em ? <Vazio e={imp.e} /> : d && (
        <>
          {d.erro && <Alert kind="info" fixo>A Kedu não entregou o repasse de {d.ano}. Peça a ela para liberar este relatório ao usuário da integração. Resposta: {d.erro}</Alert>}
          {vazio ? !d.erro && <div className="card empty">{d.importado ? `A Kedu não tem repasse registrado em ${d.ano}.` : `O repasse de ${d.ano} ainda não foi buscado. Clique em Atualizar.`}</div> : (
            <section className="card">
              <p className="muted fin-sub">Em reais, por mês de competência, com os nomes que a Kedu usa.</p>
              <div className="rd-scroll"><table className="fin-tab larga">
                <thead><tr><th>Tipo</th>{MESES.map((m) => <th key={m}>{m}</th>)}<th>Total</th></tr></thead>
                <tbody>{d.linhas.map((l) => <tr key={l.tipo}><td>{nome(l.tipo)}</td>{l.meses.map((v, i) => <td key={MESES[i]}>{v ? reais(v) : '—'}</td>)}<td><b>{reais(l.total)}</b></td></tr>)}</tbody>
              </table></div>
            </section>
          )}
        </>
      )}
    </>
  );
}
