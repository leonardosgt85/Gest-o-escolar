import { useEffect } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import Markdown, { lerArquivoMd } from '../components/Markdown';
import { Crumbs } from '../components/ui';
import './historias.css';

// "Aprenda com histórias": cada capítulo é um arquivo em src/historias/*.md (cabeçalho: titulo, capitulo, quem, resumo).
// As imagens ficam em public/historias/capN/. Basta criar um .md novo para o capítulo aparecer.
interface Capitulo { slug: string; n: number; titulo: string; quem: string; resumo: string; corpo: string }

const arquivos = import.meta.glob('../historias/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const CAPITULOS: Capitulo[] = Object.entries(arquivos).map(([caminho, bruto]) => {
  const { meta, corpo } = lerArquivoMd(bruto);
  const slug = caminho.split('/').pop()!.replace(/\.md$/, '');
  return { slug, n: Number(meta.capitulo) || 99, titulo: meta.titulo || slug, quem: meta.quem || '', resumo: meta.resumo || '', corpo };
}).sort((a, b) => a.n - b.n || a.slug.localeCompare(b.slug));

export default function Historias() {
  const { slug } = useParams();
  const i = CAPITULOS.findIndex((c) => c.slug === slug);
  const cap = CAPITULOS[i];
  useEffect(() => { window.scrollTo({ top: 0 }); }, [slug]);
  if (slug && !cap) return <Navigate to="/historias" replace />;
  const anterior = CAPITULOS[i - 1];
  const proximo = cap ? CAPITULOS[i + 1] : undefined;
  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Início', to: '/' }, { label: 'Aprenda com histórias', to: cap ? '/historias' : undefined }, ...(cap ? [{ label: `Capítulo ${cap.n}` }] : [])]} />
          <h1>{cap ? cap.titulo : 'Aprenda com histórias'}</h1>
        </div>
      </div>
      {!cap && (
        <>
          <p className="hist-intro">Acompanhe a equipe do colégio no dia a dia e aprenda a usar o sistema, um passo de cada vez.</p>
          <ol className="hist-lista">
            {CAPITULOS.map((c) => (
              <li key={c.slug}>
                <Link to={`/historias/${c.slug}`}>
                  <span className="hist-n" aria-hidden="true">{c.n}</span>
                  <span><b>{c.titulo}</b><span className="hist-resumo">{c.resumo}</span>{c.quem && <small>Para: {c.quem}</small>}</span>
                </Link>
              </li>
            ))}
          </ol>
        </>
      )}
      {cap && (
        <article className="ajuda-art">
          <p className="hist-quem">Capítulo {cap.n}{cap.quem && <> · Para: <b>{cap.quem}</b></>}</p>
          <Markdown texto={cap.corpo} />
          <nav className="hist-nav" aria-label="Capítulos">
            {anterior ? <Link className="btn" to={`/historias/${anterior.slug}`}>‹ {anterior.titulo}</Link> : <Link className="btn" to="/historias">‹ Todos os capítulos</Link>}
            {proximo && <Link className="btn btn-primary" to={`/historias/${proximo.slug}`}>{proximo.titulo} ›</Link>}
          </nav>
        </article>
      )}
    </>
  );
}
