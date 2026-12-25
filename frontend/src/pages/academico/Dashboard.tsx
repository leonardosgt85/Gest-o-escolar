import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import Icon from '../../components/Icon';
import { Alert, Crumbs } from '../../components/ui';
import { brl } from '../../lib/matriculas';
import './dashboard.css';

interface Numero { qtd: number; valor: number }
interface Dados {
  ano: number; matriculas: Record<'link' | 'secretaria' | 'pagamento' | 'familia' | 'suspensas', number>;
  baixas: { alerta: Numero; no_prazo: Numero; validadas: Numero }; inadimplentes: { alunos: number; parcelas: number; total: number; confirmados: number; divergencias: number };
  pre_cadastros: number | null; historico: number; relacao_kedu: number; relacao_kedu_anos: { ano: number; n: number }[]; material: { alunos: number; valor: number } | null;
  informativo: { matriculados: number; andamento: number; sem_turma: number };
}
const pl = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Card: vira link só quando há uma lista para abrir. */
function Card({ n, titulo, texto, to, tom = 'info' }: { n: number; titulo: string; texto?: string; to?: string; tom?: 'grave' | 'atencao' | 'info' }) {
  const abre = !!to && n > 0;
  const corpo = <><b className="db-n">{n}</b><span className="db-t">{titulo}</span>{texto && <small>{texto}</small>}{abre && <span className="db-ver">Ver lista <Icon name="chevron" size={14} /></span>}</>;
  const classe = `db-card ${n > 0 ? tom : 'zero'}`;
  return abre ? <Link className={`${classe} abre`} to={to}>{corpo}</Link> : <div className={classe}>{corpo}</div>;
}

export default function Dashboard() {
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    const buscar = () => { if (!document.hidden) api.get<Dados>('/dashboard').then((r) => { setD(r); setErro(''); }).catch((e) => setErro((e as Error).message)); };
    buscar();
    const t = window.setInterval(buscar, 60000);
    return () => window.clearInterval(t);
  }, []);
  const m = d?.matriculas;
  return (
    <>
      <div className="page-title"><div><Crumbs items={[{ label: 'Secretaria', to: '/secretaria' }, { label: 'Dashboard' }]} /><h1>Dashboard</h1></div></div>
      {erro && <Alert>{erro}</Alert>}
      {!d && !erro && <p className="muted" role="status">Carregando…</p>}
      {d && m && (
        <>
          <h2 className="db-h">Precisa de ação</h2>
          <div className="db-grade">
            <Card n={m.link} tom="atencao" titulo="Matrículas por link a validar" texto="A família terminou. Falta a escola conferir e efetivar." to="/academico/dashboard/matriculas?grupo=link" />
            <Card n={m.secretaria} tom="atencao" titulo="Matrículas da secretaria a efetivar" texto="Feitas na escola, com a 1ª parcela paga." to="/academico/dashboard/matriculas?grupo=secretaria" />
            <Card n={d.baixas.alerta.qtd + d.baixas.no_prazo.qtd} tom={d.baixas.alerta.qtd ? 'grave' : 'atencao'} titulo="Pagamentos sem validação da Kedu" texto={d.baixas.alerta.qtd ? `${pl(d.baixas.alerta.qtd, 'precisa', 'precisam')} de verificação · ${brl(d.baixas.alerta.valor)}` : d.baixas.no_prazo.qtd ? 'Todos dentro do prazo.' : 'Tudo validado.'} to="/academico/baixas-kedu" />
            <Card n={d.inadimplentes.alunos} tom="grave" titulo="Alunos inadimplentes" texto={d.inadimplentes.alunos ? `${pl(d.inadimplentes.parcelas, 'parcela', 'parcelas')} · ${brl(d.inadimplentes.total)} sem juros · ${d.inadimplentes.confirmados ? pl(d.inadimplentes.confirmados, 'confirmado', 'confirmados') : 'nenhum confirmado'} na Kedu` : 'Nenhuma parcela em atraso.'} to="/academico/dashboard/inadimplentes" />
            {d.inadimplentes.divergencias > 0 && <Card n={d.inadimplentes.divergencias} tom="grave" titulo="Divergências com a Kedu" texto="Parcelas vencidas que a Kedu mostra de outro jeito." to="/academico/dashboard/inadimplentes?aba=divergencias" />}
            {d.relacao_kedu > 0 && <Card n={d.relacao_kedu} tom="atencao" titulo="Alunos diferentes na Kedu" texto={`Faltam lá, sobram lá ou têm dados diferentes. ${d.relacao_kedu_anos.map((x) => `${x.ano}: ${x.n}`).join(' · ')}`} to={`/academico/alunos-kedu?ano=${d.relacao_kedu_anos[0].ano}`} />}
            {d.pre_cadastros !== null && <Card n={d.pre_cadastros} tom="atencao" titulo="Pré-cadastros para conferir" texto="Alunos novos que a família cadastrou pelo link." to="/academico/pre-cadastros" />}
            <Card n={m.suspensas} tom="atencao" titulo="Matrículas suspensas" texto="Esperando a família resolver." to="/academico/dashboard/matriculas?grupo=suspensas" />
          </div>
          <h2 className="db-h">Acompanhar</h2>
          <div className="db-grade">
            <Card n={m.pagamento} titulo="Aguardando a 1ª parcela" texto="Contrato assinado, falta pagar." to="/academico/dashboard/matriculas?grupo=pagamento" />
            <Card n={m.familia} titulo="Links com a família" texto="Dados, documentos ou assinatura em andamento." to="/academico/dashboard/matriculas?grupo=familia" />
          </div>
          <h2 className="db-h">Números de {d.ano}</h2>
          <div className="db-grade menor">
            <Card n={d.informativo.matriculados} titulo="Alunos matriculados" />
            <Card n={d.informativo.andamento} titulo="Matrículas em andamento" />
            <Card n={d.informativo.sem_turma} titulo="Matriculados sem turma" />
            <Card n={d.historico} titulo="Históricos escolares pendentes" texto={d.historico ? 'Resolva pelo aviso no topo da tela.' : undefined} />
            {d.material && <Card n={d.material.alunos} titulo="Alunos com material ou uniforme a pagar" texto={d.material.alunos ? brl(d.material.valor) : undefined} />}
          </div>
        </>
      )}
    </>
  );
}
