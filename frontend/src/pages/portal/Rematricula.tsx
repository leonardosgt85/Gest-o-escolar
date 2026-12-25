import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import FichaMedicaForm, { type FichaMedica } from '../../components/FichaMedicaForm';
import PagamentoFamilia, { type Pagamento } from './PagamentoFamilia';
import './portal.css';

interface Estado {
  colegio: string; aluno: { nome: string }; tipo: string; ano: number; encerramento: string | null; serie: string | null; turno: string | null;
  financeiro: { parcelas: number | null; dia_vencimento: number | null; valor_parcela: number | null; desconto_percentual: number; valor_final: number | null; valor_final_txt: string | null };
  responsavel: ({ rotulo: string; nome: string; cpf: string | null } & Record<string, string>) | null;
  ficha_medica: FichaMedica;
  docs: { chave: string; rotulo: string; enviado: boolean; arquivo: string | null; enviado_em: string | null; de_ano: number | null }[];
  assinaturas: { chave: string; titulo: string; status: string | null; link: string | null }[];
  modo_assinatura: string;
  assinatura_destino: { canal: string; contato: string | null } | null;
  etapas: { dados: boolean; documentos: boolean; ficha: boolean; assinatura: boolean; assinatura_enviada: boolean; parcela: boolean; efetivada: boolean };
  pagamento: Pagamento | null;
  simulado: boolean;
}

const CAMPOS: { k: string; l: string; w?: string; ac?: string; req?: boolean; mode?: 'numeric' | 'email' | 'tel' }[] = [
  { k: 'email', l: 'E-mail', req: true, ac: 'email', mode: 'email' },
  { k: 'ddd', l: 'DDD', req: true, w: '90px', mode: 'numeric' },
  { k: 'celular', l: 'Celular', req: true, ac: 'tel-national', mode: 'tel' },
  { k: 'telefone', l: 'Telefone (opcional)', mode: 'tel' },
  { k: 'cep', l: 'CEP', req: true, ac: 'postal-code', mode: 'numeric' },
  { k: 'rua', l: 'Rua', req: true, ac: 'address-line1' },
  { k: 'numero', l: 'Número', req: true, w: '110px' },
  { k: 'complemento', l: 'Complemento' },
  { k: 'bairro', l: 'Bairro', req: true },
  { k: 'cidade', l: 'Cidade', req: true, ac: 'address-level2' },
  { k: 'uf', l: 'UF', req: true, w: '90px' },
];

async function chama<T>(token: string, metodo: string, caminho = '', corpo?: BodyInit, tipo?: string): Promise<T> {
  const res = await fetch(`/api/portal/${encodeURIComponent(token)}${caminho}`, {
    method: metodo, headers: tipo ? { 'Content-Type': tipo } : undefined, body: corpo,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Erro ${res.status}`);
  return data as T;
}

const dataBr = (s: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR') : '');

/** Diz onde estão os links de assinatura e quantos ainda faltam. */
function AvisoLinks({ destino, assinaturas }: { destino: Estado['assinatura_destino']; assinaturas: Estado['assinaturas'] }) {
  const faltam = assinaturas.filter((a) => a.status !== 'assinado').length;
  const porEmail = !destino || destino.canal === 'email';
  const onde = porEmail ? 'seu e-mail' : destino.canal === 'whatsapp' ? 'seu WhatsApp' : 'suas mensagens SMS';
  return (
    <div className="pt-links" role="note">
      <b>Abra {onde} para assinar</b>
      <p>Enviamos <b>3 links</b>, um para cada documento{destino?.contato ? <>, para <b className="pt-contato">{destino.contato}</b></> : null}. Você precisa abrir e assinar <b>os 3</b>.</p>
      {faltam < 3 && <p>{faltam === 1 ? 'Falta 1 documento.' : `Faltam ${faltam} documentos.`}</p>}
      <p>{porEmail ? 'Não achou? Veja também o spam e o lixo eletrônico. ' : ''}Se algum link não chegou ou o contato está errado, fale com a secretaria.</p>
    </div>
  );
}

export default function Rematricula() {
  const { token = '' } = useParams();
  const [e, setE] = useState<Estado | null>(null);
  const [fatal, setFatal] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [fichaAberta, setFichaAberta] = useState(false);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  const carregar = useCallback(async (atualizar = false) => {
    try {
      const r = await chama<Estado>(token, 'GET', atualizar ? '?atualizar=1' : '');
      setE(r);
      return r;
    } catch (er) { setFatal(er instanceof Error ? er.message : 'Link inválido.'); return null; }
  }, [token]);

  useEffect(() => { void carregar().then((r) => { if (r?.responsavel) setForm(Object.fromEntries(CAMPOS.map((c) => [c.k, r.responsavel![c.k] || '']))); }); }, [carregar]);

  // Enquanto aguarda a assinatura ou o pagamento, confere periodicamente.
  useEffect(() => {
    if (!e || !e.etapas.assinatura_enviada || (e.etapas.parcela && !e.pagamento?.parcela?.comprovante) || (e.etapas.assinatura && !e.pagamento?.parcela)) return;
    const t = setInterval(() => { if (!document.hidden) void carregar(true); }, 15000);
    return () => clearInterval(t);
  }, [e, carregar]);

  async function acao(fn: () => Promise<Estado>, msg?: string) {
    setOcupado(true); setErro(''); setAviso('');
    try { setE(await fn()); if (msg) setAviso(msg); }
    catch (er) { setErro(er instanceof Error ? er.message : 'Algo deu errado. Tente novamente.'); }
    finally { setOcupado(false); }
  }

  if (fatal) return <main className="pt-wrap"><div className="pt-card pt-fatal"><h1>Link indisponível</h1><p>{fatal}</p><p>Procure a secretaria da escola para receber um novo link.</p></div></main>;
  if (!e) return <main className="pt-wrap"><div className="pt-card">Carregando…</div></main>;

  const { etapas } = e;
  const emAnalise = !!e.pagamento?.parcela?.comprovante; // paga só pelo comprovante, até a Kedu confirmar
  const nova = e.tipo === 'nova';
  const nome = nova ? 'matrícula' : 'rematrícula';
  const docsOk = e.docs.filter((d) => d.enviado).length;
  const passoAtual = etapas.efetivada ? 5 : !etapas.dados ? 1 : !etapas.documentos ? 2 : !etapas.assinatura ? 3 : 4;
  const fin = e.financeiro;

  return (
    <main className="pt-wrap">
      <header className="pt-head">
        <div className="pt-brand">{e.colegio}</div>
        <h1>{nova ? 'Matrícula' : 'Rematrícula'} {e.ano}</h1>
        <p>Aluno(a): <b>{e.aluno.nome}</b></p>
      </header>

      <ol className="pt-steps" aria-label="Etapas">
        {['Dados', 'Documentos', 'Assinatura', 'Pagamento'].map((n, i) => {
          const feito = [etapas.dados, etapas.documentos, etapas.assinatura, etapas.parcela && !emAnalise][i];
          return <li key={n} className={feito ? 'ok' : passoAtual === i + 1 ? 'on' : ''}><span>{feito ? '✓' : i + 1}</span>{n}</li>;
        })}
      </ol>

      {erro && <div className="pt-alert err" role="alert">{erro}</div>}
      {aviso && <div className="pt-alert ok" role="status">{aviso}</div>}

      {etapas.efetivada && <div className="pt-alert ok"><b>{nova ? 'Matrícula' : 'Rematrícula'} concluída!</b> Obrigado. Em caso de dúvidas, fale com a secretaria.</div>}

      <section className="pt-card">
        <h2>Resumo</h2>
        <dl className="pt-dl">
          <dt>Série</dt><dd>{e.serie || '—'}</dd>
          <dt>Turno</dt><dd>{e.turno || '—'}</dd>
          <dt>Parcelas</dt><dd>{fin.parcelas ? `${fin.parcelas}x de ${fin.valor_final_txt}` : '—'}</dd>
          {fin.desconto_percentual > 0 && <><dt>Desconto</dt><dd>{fin.desconto_percentual}%</dd></>}
          <dt>Vencimento</dt><dd>{fin.dia_vencimento ? `todo dia ${fin.dia_vencimento}` : '—'}</dd>
        </dl>
      </section>

      <section className="pt-card">
        <h2>1. Seus dados {etapas.dados && <span className="pt-tag">confirmados</span>}</h2>
        {e.responsavel ? (
          <form onSubmit={(ev) => { ev.preventDefault(); void acao(async () => { await chama(token, 'PUT', '/dados', JSON.stringify(form), 'application/json'); return carregar() as Promise<Estado>; }, 'Dados confirmados. Obrigado!'); }}>
            <p className="pt-muted">{e.responsavel.rotulo}: <b>{e.responsavel.nome}</b>{e.responsavel.cpf && <> · CPF {e.responsavel.cpf}</>}. Confira e corrija o que for preciso.</p>
            <div className="pt-grid">
              {CAMPOS.map((c) => (
                <label key={c.k} className="pt-f" style={c.w ? { maxWidth: c.w } : undefined}>
                  <span>{c.l}{c.req && ' *'}</span>
                  <input value={form[c.k] || ''} required={c.req} autoComplete={c.ac} inputMode={c.mode} disabled={ocupado || etapas.efetivada}
                    onChange={(ev) => setForm({ ...form, [c.k]: ev.target.value })} />
                </label>
              ))}
            </div>
            <button className="pt-btn" disabled={ocupado || etapas.efetivada}>{etapas.dados ? 'Atualizar dados' : 'Confirmar meus dados'}</button>
          </form>
        ) : <p>Responsável não definido. Procure a secretaria.</p>}
      </section>

      <section className="pt-card">
        <h2>2. Documentos e ficha médica <span className="pt-tag">{docsOk + (etapas.ficha ? 1 : 0)}/{e.docs.length + 1}</span></h2>
        <p className="pt-muted">Envie uma foto nítida ou PDF de cada documento (até 10 MB).{e.docs.some((d) => d.de_ano) && <> Os que a escola já tem estão marcados. <b>Atualize só o que mudou</b>, como o comprovante de residência ou a carteira de vacinação.</>}</p>
        {e.docs.map((d) => (
          <div key={d.chave} className="pt-doc">
            <span className={`pt-dot ${d.enviado ? 'ok' : ''}`} aria-hidden="true" />
            <span className="pt-grow">{d.rotulo}{d.enviado && <small>{d.de_ano ? `A escola já tem, de ${d.de_ano}` : [d.arquivo, dataBr(d.enviado_em)].filter(Boolean).join(' · ') || 'Dispensado pela escola'}</small>}</span>
            <input ref={(el) => { inputs.current[d.chave] = el; }} type="file" accept="application/pdf,image/*" hidden
              onChange={(ev) => {
                const f = ev.target.files?.[0]; ev.target.value = '';
                if (!f) return;
                if (f.size > 10 * 1024 * 1024) { setErro('Arquivo muito grande (máximo 10 MB).'); return; }
                void acao(async () => { await chama(token, 'POST', `/documentos/${d.chave}?arquivo=${encodeURIComponent(f.name)}`, f, f.type || 'application/octet-stream'); return carregar() as Promise<Estado>; }, `${d.rotulo} enviado.`);
              }} />
            <button className="pt-btn sm" disabled={ocupado || etapas.efetivada} onClick={() => inputs.current[d.chave]?.click()}>{d.de_ano ? 'Atualizar' : d.enviado ? 'Trocar' : 'Enviar'}</button>
          </div>
        ))}
        <div className="pt-doc">
          <span className={`pt-dot ${etapas.ficha ? 'ok' : ''}`} aria-hidden="true" />
          <span className="pt-grow">Ficha de informações médicas<small>{etapas.ficha ? `Preenchida em ${dataBr(String(e.ficha_medica.dados?._em || ''))}` : 'Responda as perguntas sobre a saúde do aluno'}</small></span>
          {!fichaAberta && <button className="pt-btn sm" disabled={ocupado || etapas.efetivada} onClick={() => setFichaAberta(true)}>{etapas.ficha ? 'Revisar' : 'Preencher'}</button>}
        </div>
        {fichaAberta && (
          <div style={{ paddingTop: 8 }}>
            <FichaMedicaForm ficha={e.ficha_medica} ocupado={ocupado} bloqueado={etapas.efetivada} textoBotao={etapas.ficha ? 'Salvar alterações' : 'Enviar ficha médica'}
              onSalvar={(dados) => acao(async () => { const r = await chama<Estado>(token, 'PUT', '/ficha-medica', JSON.stringify(dados), 'application/json'); setFichaAberta(false); return r; }, 'Ficha médica enviada. Obrigado!')} />
            <button type="button" className="pt-btn ghost" disabled={ocupado} onClick={() => setFichaAberta(false)}>Fechar sem salvar</button>
          </div>
        )}
      </section>

      <section className="pt-card">
        <h2>3. Assinatura {etapas.assinatura && <span className="pt-tag">concluída</span>}</h2>
        {!etapas.assinatura_enviada ? (
          <>
            <p className="pt-muted">Depois de confirmar os dados, enviar os documentos e a ficha médica, você assina o contrato e os termos pelo celular ou computador. Você vai receber 3 links no seu e-mail, um para cada documento.</p>
            <button className="pt-btn" disabled={ocupado || !etapas.dados || !etapas.documentos || etapas.efetivada}
              onClick={() => void acao(async () => { await chama(token, 'POST', '/assinar'); return carregar() as Promise<Estado>; }, 'Pronto! Enviamos os 3 links de assinatura para o seu e-mail.')}>
              Receber documentos para assinar
            </button>
            {(!etapas.dados || !etapas.documentos) && <p className="pt-muted">Conclua as etapas 1 e 2 para liberar.</p>}
          </>
        ) : (
          <>
            {!etapas.assinatura && <AvisoLinks destino={e.assinatura_destino} assinaturas={e.assinaturas} />}
            {e.assinaturas.map((a) => (
              <div key={a.chave} className="pt-doc">
                <span className={`pt-dot ${a.status === 'assinado' ? 'ok' : ''}`} aria-hidden="true" />
                <span className="pt-grow">{a.titulo}<small>{a.status === 'assinado' ? 'Assinado' : 'Aguardando assinatura'}</small></span>
                {a.link && <a className="pt-btn sm" href={a.link} target="_blank" rel="noreferrer">Assinar</a>}
              </div>
            ))}
            {!etapas.assinatura && <button className="pt-btn ghost" disabled={ocupado} onClick={() => void acao(async () => (await carregar(true)) as Estado, 'Situação atualizada.')}>Já assinei — atualizar</button>}
          </>
        )}
      </section>

      <section className="pt-card">
        <h2>4. Pagamento {emAnalise ? <span className="pt-tag">em análise</span> : etapas.parcela && <span className="pt-tag">confirmado</span>}</h2>
        {(!etapas.parcela || emAnalise) && e.pagamento ? (
          <PagamentoFamilia dados={e.pagamento} ocupado={ocupado}
            gerar={() => void acao(() => chama<Estado>(token, 'POST', '/pagamento'), 'Pagamento gerado. Escolha como prefere pagar.')}
            comprovar={(f, data) => void acao(() => chama<Estado>(token, 'POST', `/pagamento/comprovante?data=${data}&arquivo=${encodeURIComponent(f.name)}`, f, f.type || 'application/octet-stream'), 'Comprovante recebido. Obrigado!')}
            abrir={async (forma) => (await chama<{ url: string }>(token, 'POST', `/pagamento/${forma}`)).url} />
        ) : (
          <p className="pt-muted">{etapas.parcela ? `Recebemos o pagamento da 1ª parcela.${etapas.efetivada ? '' : ` Agora a secretaria confere tudo e conclui a ${nome}.`}` : etapas.assinatura ? `Pague a 1ª parcela conforme combinado com a escola. A secretaria confirma o pagamento e conclui a ${nome}.` : 'O pagamento da 1ª parcela é liberado aqui depois da assinatura.'}</p>
        )}
      </section>

      <footer className="pt-foot">Dúvidas? Fale com a secretaria de {e.colegio}.</footer>
    </main>
  );
}
