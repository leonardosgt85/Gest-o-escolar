import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api';
import './alertaHistorico.css';

const TELA = '/academico/baixas-kedu';

/** Pagamentos recebidos na escola ou por comprovante que a Kedu não validou no prazo. Aparece para todos os usuários. */
export default function AlertaRecebimentos() {
  const { pathname } = useLocation();
  const [a, setA] = useState<{ horas: number; qtd: number } | null>(null);
  useEffect(() => {
    const buscar = () => { if (!document.hidden) api.get<{ horas: number; qtd: number }>('/recebimentos/alerta').then(setA).catch(() => undefined); };
    buscar();
    const t = window.setInterval(buscar, 60000);
    window.addEventListener('recebimento-mudou', buscar);
    return () => { window.clearInterval(t); window.removeEventListener('recebimento-mudou', buscar); };
  }, [pathname]);
  if (!a?.qtd || pathname === TELA) return null; // a própria tela já mostra
  return (
    <div className="alerta-hist grave" role="status">
      <div className="alerta-hist-linha">
        <span><b>{a.qtd === 1 ? '1 pagamento sem validação da Kedu' : `${a.qtd} pagamentos sem validação da Kedu`}</b>: com problema ou fora do prazo.</span>
        <Link className="btn btn-sm" to={TELA}>Verificar</Link>
      </div>
    </div>
  );
}
