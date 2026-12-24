import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import Icon from '../components/Icon';
import Markdown, { lerArquivoMd } from '../components/Markdown';
import { Crumbs } from '../components/ui';

// Central de ajuda: temas à esquerda, conteúdo à direita. Cada tema é um arquivo em src/ajuda/*.md
// (cabeçalho: titulo, grupo, ordem, resumo). Basta criar um .md novo para um tema novo aparecer.
interface Tema { slug: string; titulo: string; grupo: string; ordem: number; resumo: string; corpo: string }

const arquivos = import.meta.glob('../ajuda/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const TEMAS: Tema[] = Object.entries(arquivos).map(([caminho, bruto]) => {
  const { meta, corpo } = lerArquivoMd(bruto);
  const slug = caminho.split('/').pop()!.replace(/\.md$/, '');
  return { slug, titulo: meta.titulo || slug, grupo: meta.grupo || 'Geral', ordem: Number(meta.ordem) || 99, resumo: meta.resumo || '', corpo };
}).sort((a, b) => a.grupo.localeCompare(b.grupo, 'pt-BR') || a.ordem - b.ordem || a.titulo.localeCompare(b.titulo, 'pt-BR'));

const useMobile = () => {
  const q = '(max-width: 900px)';
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const mq = window.matchMedia(q); const h = () => setM(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h); }, []);
  return m;
};

export default function Ajuda() {
  const { slug } = useParams();
  const mobile = useMobile();
  const [busca, setBusca] = useState('');
  const tema = TEMAS.find((t) => t.slug === slug);
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return q ? TEMAS.filter((t) => `${t.titulo} ${t.resumo} ${t.corpo}`.toLowerCase().includes(q)) : TEMAS;
  }, [busca]);
  const grupos = useMemo(() => [...new Set(lista.map((t) => t.grupo))], [lista]);

  if (slug && !tema) return <Navigate to="/ajuda" replace />;
  if (!slug && !mobile && TEMAS.length) return <Navigate to={`/ajuda/${TEMAS[0].slug}`} replace />;

  const mostrarLista = !mobile || !tema;
  const mostrarArtigo = !mobile || !!tema;
  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Início', to: '/' }, { label: 'Ajuda', to: tema ? '/ajuda' : undefined }, ...(tema ? [{ label: tema.titulo }] : [])]} />
          <h1>Ajuda</h1>
        </div>
      </div>
      <div className="ajuda">
        {mostrarLista && (
          <nav className="ajuda-nav" aria-label="Temas da ajuda">
            <input className="input" type="search" placeholder="Buscar na ajuda…" aria-label="Buscar na ajuda" value={busca} onChange={(e) => setBusca(e.target.value)} />
            {grupos.map((g) => (
              <div key={g} className="ajuda-grupo">
                <div className="ajuda-grupo-t">{g}</div>
                {lista.filter((t) => t.grupo === g).map((t) => (
                  <Link key={t.slug} to={`/ajuda/${t.slug}`} className={`ajuda-link${t.slug === slug ? ' on' : ''}`}>
                    <span>{t.titulo}</span>
                    {mobile && t.resumo && <small>{t.resumo}</small>}
                  </Link>
                ))}
              </div>
            ))}
            {lista.length === 0 && <p className="muted">Nada encontrado para “{busca}”.</p>}
          </nav>
        )}
        {mostrarArtigo && tema && (
          <article className="ajuda-art">
            {mobile && <Link to="/ajuda" className="ajuda-voltar"><Icon name="back" size={16} /> Temas</Link>}
            <Markdown texto={tema.corpo} />
          </article>
        )}
      </div>
    </>
  );
}
