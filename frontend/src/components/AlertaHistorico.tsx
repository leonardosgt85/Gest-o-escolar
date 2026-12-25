import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import './alertaHistorico.css';

interface Item { matricula_id: number; aluno_id: number; aluno: string; ano: number; pelo_link: boolean; motivo: string }

/** Alerta para todos os usuários: matrículas com o histórico escolar pendente. Só some quando a pendência é resolvida. */
export default function AlertaHistorico() {
  const { can } = useAuth();
  const { pathname } = useLocation();
  const [itens, setItens] = useState<Item[]>([]);
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    const buscar = () => { if (!document.hidden) api.get<{ itens: Item[] }>('/historico/pendencias').then((r) => setItens(r.itens)).catch(() => undefined); };
    buscar();
    const t = window.setInterval(buscar, 60000);
    window.addEventListener('historico-mudou', buscar);
    return () => { window.clearInterval(t); window.removeEventListener('historico-mudou', buscar); };
  }, [pathname]);
  useEffect(() => { setAberto(false); }, [pathname]);
  if (!itens.length) return null;
  const pode = can('academico.alunos', 1);
  const n = itens.length;
  return (
    <div className="alerta-hist" role="status">
      <div className="alerta-hist-linha">
        <span><b>{n === 1 ? '1 matrícula' : `${n} matrículas`} com histórico escolar pendente</b>{n === 1 ? `: ${itens[0].aluno}` : ''}</span>
        <button className="lk" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>{aberto ? 'Fechar' : 'Ver'}</button>
      </div>
      {aberto && (
        <ul>
          {itens.map((i) => (
            <li key={i.matricula_id}>
              <span><b>{i.aluno}</b> · {i.ano}<small>{i.motivo}{i.pelo_link ? ' · enviado pelo link da família' : ''}</small></span>
              {pode && <Link className="btn btn-sm" to={`/academico/alunos/${i.aluno_id}/historico?matricula=${i.matricula_id}`}>Resolver</Link>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
