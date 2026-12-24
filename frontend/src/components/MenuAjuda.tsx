import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Icon from './Icon';
import './menuAjuda.css';

// Ícone "?" ao lado do perfil: abre as opções de ajuda.
const OPCOES = [
  { to: '/historias', icone: 'diario', titulo: 'Aprenda com histórias', texto: 'O dia a dia da escola, passo a passo e com imagens.' },
  { to: '/ajuda', icone: 'info', titulo: 'Central de ajuda', texto: 'Temas para consultar quando tiver dúvida.' },
] as const;

export default function MenuAjuda() {
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  useEffect(() => { setAberto(false); }, [pathname]);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAberto(false); botao.current?.focus(); } };
    document.addEventListener('mousedown', fora);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fora); window.removeEventListener('keydown', esc); };
  }, [aberto]);
  return (
    <div className="menu-ajuda" ref={caixa}>
      <button ref={botao} type="button" className="icon-btn" title="Ajuda" aria-label="Ajuda" aria-expanded={aberto} aria-controls="menu-ajuda" onClick={() => setAberto((a) => !a)}><Icon name="help" /></button>
      {aberto && (
        <nav id="menu-ajuda" className="menu-ajuda-lista" aria-label="Opções de ajuda">
          {OPCOES.map((o) => (
            <Link key={o.to} to={o.to} onClick={() => setAberto(false)}>
              <Icon name={o.icone} />
              <span><b>{o.titulo}</b><small>{o.texto}</small></span>
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
