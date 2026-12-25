import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import FichaMedicaForm, { type FichaMedica } from '../../components/FichaMedicaForm';
import { CamposAluno, CamposEndereco, CamposResponsavel, CamposTurma, type DadosPre, type TurmaPre } from '../../components/PreCadastroCampos';
import './portal.css';

interface Estado {
  colegio: string; ano: number; status: 'aberto' | 'enviado' | 'validado'; continuar?: string | null; cupom?: { codigo: string; percentual: number } | null; devolucao?: string | null;
  dados?: DadosPre; turmas?: TurmaPre[]; opcoes?: Record<string, string[]>;
  docs?: { chave: string; rotulo: string; arquivo: string | null }[]; ficha_medica?: FichaMedica;
}
async function chama<T>(token: string, metodo: string, caminho = '', corpo?: BodyInit, tipo = 'application/json'): Promise<T> {
  const r = await fetch(`/api/pre-cadastro/${encodeURIComponent(token)}${caminho}`, { method: metodo, headers: corpo ? { 'Content-Type': tipo } : undefined, body: corpo });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error || `Erro ${r.status}`);
  return d as T;
}

/** Cadastro do aluno novo preenchido pela família. Grava sozinho enquanto preenche; dá para parar e voltar pelo mesmo link. */
export default function PreCadastro() {
  const { token = '' } = useParams();
  const [e, setE] = useState<Estado | null>(null);
  const [d, setD] = useState<DadosPre | null>(null);
  const [fatal, setFatal] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [salvo, setSalvo] = useState<'' | 'salvando' | 'ok' | 'erro'>('');
  const [doisResp, setDois] = useState(false);
  const [ficha, setFicha] = useState(false);
  const [cupom, setCupom] = useState('');
  const [erroCupom, setErroCupom] = useState('');
  const [ciente, setCiente] = useState(false);
  const timer = useRef<number>();
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    chama<Estado>(token, 'GET').then((r) => { setE(r); if (r.dados) { setD(r.dados); setDois(!!(r.dados.outro.nome || r.dados.outro.papel)); } }).catch((x) => setFatal((x as Error).message));
    return () => window.clearTimeout(timer.current);
  }, [token]);

  const mudar = useCallback((n: DadosPre) => {
    setD(n); setSalvo('salvando');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { chama(token, 'PUT', '', JSON.stringify(n)).then(() => setSalvo('ok')).catch(() => setSalvo('erro')); }, 900);
  }, [token]);

  async function acao(fn: () => Promise<Estado>, msg = '') {
    setOcupado(true); setErro(''); setAviso('');
    try { setE(await fn()); setAviso(msg); return true; } catch (x) { setErro((x as Error).message); return false; } finally { setOcupado(false); }
  }
  const seguir = e?.status === 'validado' ? e.continuar : null;
  useEffect(() => { if (seguir) window.location.replace(seguir); }, [seguir]); // cadastro pronto: vai direto para a matrícula
  if (fatal) return <main className="pt-wrap"><div className="pt-card pt-fatal"><h1>Link indisponível</h1><p>{fatal}</p></div></main>;
  if (!e) return <main className="pt-wrap"><div className="pt-card">Carregando…</div></main>;
  const topo = <header className="pt-head"><div className="pt-brand">{e.colegio}</div><h1>Matrícula {e.ano}</h1><p>Cadastro do aluno</p></header>;
  if (e.status === 'enviado') return <main className="pt-wrap">{topo}<div className="pt-card pt-fatal"><h2 style={{ justifyContent: 'center' }}>Cadastro enviado</h2><p>A escola precisa conferir um dado antes de continuar e vai avisar por e-mail. Depois disso, você assina o contrato e paga a 1ª parcela.</p></div></main>;
  if (e.status === 'validado') return <main className="pt-wrap">{topo}<div className="pt-card pt-fatal"><h2 style={{ justifyContent: 'center' }}>Cadastro pronto</h2>{e.continuar ? <><p>Abrindo a matrícula…</p><a className="pt-btn" href={e.continuar}>Continuar a matrícula</a></> : <p>Fale com a secretaria para continuar a matrícula.</p>}</div></main>;
  if (!d || !e.opcoes || !e.docs || !e.ficha_medica) return null;

  const props = { d, onChange: mudar, opcoes: e.opcoes, travado: ocupado };
  const nDocs = e.docs.filter((x) => x.arquivo).length;
  async function usarCupom(codigo: string) {
    setOcupado(true); setErroCupom('');
    try { const r = await chama<Estado>(token, 'PUT', '/cupom', JSON.stringify({ codigo })); setE((x) => (x ? { ...x, cupom: r.cupom } : r)); setCupom(''); } catch (x) { setErroCupom((x as Error).message); } finally { setOcupado(false); }
  }
  async function enviar() {
    window.clearTimeout(timer.current);
    if (await acao(() => chama<Estado>(token, 'POST', '/enviar', JSON.stringify(d)))) window.scrollTo({ top: 0 });
  }
  return (
    <main className="pt-wrap pre">
      {topo}
      {e.devolucao && <div className="pt-links" role="note"><b>A escola pediu um ajuste</b><p style={{ whiteSpace: 'pre-line' }}>{e.devolucao}</p></div>}
      <p className="pt-muted" style={{ textAlign: 'center' }}>Os campos com * são obrigatórios. Você pode parar e continuar depois pelo mesmo link.</p>
      <section className="pt-card"><h2>1. Aluno</h2><CamposAluno {...props} /></section>
      <section className="pt-card">
        <h2>2. Responsável que vai assinar</h2>
        <CamposResponsavel quem="resp" {...props} />
        {doisResp ? <><h3 className="pre-h3">Segundo responsável</h3><CamposResponsavel quem="outro" {...props} />
          <button type="button" className="pt-btn ghost" disabled={ocupado} onClick={() => { setDois(false); mudar({ ...d, outro: Object.fromEntries(Object.keys(d.outro).map((k) => [k, ''])) }); }}>Tirar segundo responsável</button></>
          : <button type="button" className="pt-btn ghost" disabled={ocupado} onClick={() => setDois(true)}>Adicionar outro responsável (opcional)</button>}
      </section>
      <section className="pt-card"><h2>3. Endereço</h2><CamposEndereco {...props} /></section>
      <section className="pt-card"><h2>4. Série e turno em {e.ano}</h2><CamposTurma d={d} onChange={mudar} turmas={e.turmas || []} cupom={e.cupom} travado={ocupado} />
        {e.cupom ? <div className="pre-cupom ok" role="status"><span>Cupom <b>{e.cupom.codigo}</b>: {e.cupom.percentual.toLocaleString('pt-BR')}% de desconto</span><button type="button" className="pt-btn ghost sm" disabled={ocupado} onClick={() => void usarCupom('')}>Tirar</button></div>
          : <form className="pre-cupom" onSubmit={(x) => { x.preventDefault(); if (cupom.trim()) void usarCupom(cupom); }}><label htmlFor="pre-cup">Cupom de desconto (opcional)</label><div><input id="pre-cup" className="input" autoComplete="off" maxLength={20} value={cupom} onChange={(x) => { setCupom(x.target.value.toUpperCase()); setErroCupom(''); }} /><button className="pt-btn ghost" disabled={ocupado || !cupom.trim()}>Aplicar</button></div></form>}
        {erroCupom && <div className="pt-alert err" role="alert">{erroCupom}</div>}
      </section>
      <section className="pt-card">
        <h2>5. Documentos <span className="pt-tag">{nDocs}/{e.docs.length}</span></h2>
        <p className="pt-muted">Foto nítida ou PDF, até 10 MB cada. Se faltar algum agora, você envia depois.</p>
        {e.docs.map((x) => (
          <div key={x.chave} className="pt-doc">
            <span className={`pt-dot ${x.arquivo ? 'ok' : ''}`} aria-hidden="true" />
            <span className="pt-grow">{x.rotulo}{x.arquivo && <small>{x.arquivo}</small>}</span>
            <input ref={(el) => { inputs.current[x.chave] = el; }} type="file" accept="application/pdf,image/*" hidden aria-label={x.rotulo} onChange={(ev) => {
              const f = ev.target.files?.[0]; ev.target.value = '';
              if (!f) return;
              if (f.size > 10 * 1024 * 1024) { setErro('Arquivo muito grande (máximo 10 MB).'); return; }
              void acao(() => chama<Estado>(token, 'POST', `/documentos/${x.chave}?arquivo=${encodeURIComponent(f.name)}`, f, f.type || 'application/octet-stream'), `${x.rotulo}: enviado.`);
            }} />
            <button type="button" className="pt-btn sm" disabled={ocupado} onClick={() => inputs.current[x.chave]?.click()}>{x.arquivo ? 'Trocar' : 'Enviar'}</button>
          </div>
        ))}
      </section>
      <section className="pt-card">
        <h2>6. Ficha médica {e.ficha_medica.dados && <span className="pt-tag">preenchida</span>}</h2>
        {ficha ? <><FichaMedicaForm ficha={e.ficha_medica} ocupado={ocupado} textoBotao="Salvar ficha médica" onSalvar={async (x) => { if (await acao(() => chama<Estado>(token, 'PUT', '/ficha-medica', JSON.stringify(x)), 'Ficha médica salva.')) setFicha(false); }} />
          <button type="button" className="pt-btn ghost" disabled={ocupado} onClick={() => setFicha(false)}>Fechar sem salvar</button></>
          : <button type="button" className={`pt-btn${e.ficha_medica.dados ? ' ghost' : ''}`} disabled={ocupado} onClick={() => setFicha(true)}>{e.ficha_medica.dados ? 'Revisar' : 'Preencher'}</button>}
      </section>
      <section className="pt-card">
        <h2>7. Continuar a matrícula</h2>
        <p className="pt-muted">Confira os dados: eles vão para o contrato, que é o próximo passo.</p>
        <label className="pre-ciente"><input type="checkbox" checked={ciente} onChange={(x) => setCiente(x.target.checked)} /> <span>Confirmo que as informações são verdadeiras e autorizo a escola a usá-las para a matrícula.</span></label>
        {aviso && <div className="pt-alert ok" role="status">{aviso}</div>}
        {erro && <div className="pt-alert err" role="alert">{erro}</div>}
        <button type="button" className="pt-btn" disabled={ocupado || !ciente} onClick={() => void enviar()}>{ocupado ? 'Preparando a matrícula…' : 'Continuar a matrícula'}</button>
      </section>
      <div className={`pre-salvo ${salvo}`} role="status">{salvo === 'salvando' ? 'Salvando…' : salvo === 'ok' ? 'Tudo salvo' : salvo === 'erro' ? 'Não salvou. Verifique a internet.' : ''}</div>
      <footer className="pt-foot">Dúvidas? Fale com a secretaria de {e.colegio}.</footer>
    </main>
  );
}
