import { useEffect, useRef, useState, type ReactNode } from 'react';
import { avisoIdade, nestaSerie } from '../../lib/series';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth';
import Icon from '../../components/Icon';
import { Alert, Crumbs, Modal, useFlash, useLimpaErro } from '../../components/ui';
import {
  CANAIS, NOMES_DOC, ORIGENS, SERIES, STATUS_ASSINATURA, TURNOS, baixar, brl, enviarArquivo, enviarPdf, quando, valorFinal, type Estado,
  useLimiteParcela,
} from '../../lib/matriculas';
import Cobrancas from '../../components/Cobrancas';
import DebitosResponsavel from '../../components/DebitosResponsavel';
import FichaMedicaForm from '../../components/FichaMedicaForm';
import ConferenciaFinal from './ConferenciaFinal';
import './matriculas.css';

const TITULOS = ['Pré-matrícula', 'Responsável e condições', 'Documentos', 'Assinatura', 'Efetivação'];
const CHAVES = ['contrato', 'termo1', 'termo2'];

function Seg({ itens, valor, onChange, rotulo, desabilitado, bloqueados = [] }: { itens: { chave: string; label: string }[]; valor: string | null; onChange: (v: string) => void; rotulo: string; desabilitado?: boolean; bloqueados?: string[] }) {
  return (
    <div className="seg-group" role="group" aria-label={rotulo}>
      {itens.map((i) => <button key={i.chave} type="button" className={`seg${valor === i.chave ? ' on' : ''}`} aria-pressed={valor === i.chave} disabled={desabilitado || bloqueados.includes(i.chave)} title={bloqueados.includes(i.chave) ? 'Não há turma neste turno para a série escolhida' : undefined} onClick={() => onChange(i.chave)}>{i.label}</button>)}
    </div>
  );
}
const Check = () => <Icon name="check" size={12} />;

export default function MatriculaFluxo({ e, setE, onConcluir }: { e: Estado; setE: (e: Estado) => void; onConcluir: () => void }) {
  const m = e.matricula;
  const nav = useNavigate();
  const telaHistorico = `/academico/alunos/${e.aluno.id}/historico?matricula=${m.id}`;
  const { can } = useAuth();
  const podeGravar = can('academico.alunos', 2);
  const flash = useFlash();
  const limite = useLimiteParcela();
  const [ocupado, setOcupado] = useState(false);
  const [f, setF] = useState({ serie: m.serie || '', desconto: String(m.desconto_percentual ?? 0), motivo: m.desconto_motivo || '' });
  const [envio, setEnvio] = useState<{ destino: string; erro: string; ok: string } | null>(null);
  const [emailResp, setEmailResp] = useState<{ chave: string; nome: string; valor: string; atual: string; erro: string } | null>(null);
  const [dispensa, setDispensa] = useState<{ chave: string; rotulo: string; motivo: string; senha: string; erro: string } | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [linkEnvio, setLinkEnvio] = useState<{ destino: string; erro: string; ok: string } | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [fichaAberta, setFichaAberta] = useState(false);
  const arquivos = useRef<Record<string, HTMLInputElement | null>>({});
  const efetivada = m.status === 'ativa';
  const passo = efetivada ? 5 : m.passo;
  const travado = e.checks.enviado && m.assinatura_modo === 'autentique'; // dados contratuais bloqueados depois do envio
  const url = `/matriculas/${m.id}`;
  const resp = e.opcoes.find((o) => o.chaves.includes(m.responsavel_chave ?? '')) || null;
  const vf = valorFinal({ valor_parcela: m.valor_parcela, desconto_percentual: Number(f.desconto) || 0 });
  const series = [...new Set(e.turmas_disponiveis.map((p) => p.serie))];
  const igual = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
  const turnosSem = f.serie ? TURNOS.filter((t) => !e.turmas_disponiveis.some((x) => igual(x.serie, f.serie) && x.turno === t)) : TURNOS.slice();
  const prontoLink = !!(m.serie && m.turno && m.responsavel_chave && m.valor_parcela != null);
  const alertaIdade = efetivada ? '' : avisoIdade(e.aluno.nascimento, f.serie, m.ano);
  const semValor = !!m.serie && !!m.turno && !(Number(m.valor_parcela) > 0);

  async function exec<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
    flash.clear(); // o aviso anterior não fica na tela quando o usuário tenta de novo
    setOcupado(true);
    try { const r = await fn(); if (ok) flash.ok(ok); return r; } catch (er) { flash.erro(er); return undefined; } finally { setOcupado(false); }
  }
  // as gravações entram numa fila: cliques seguidos são enviados um depois do outro e nenhum sobrescreve o anterior
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  const salvar = (patch: Record<string, unknown>) => {
    const p = fila.current.then(async () => { setE(await api.patch<Estado>(url, patch)); });
    fila.current = p.catch(() => undefined);
    return p;
  };

  // grava no servidor o que foi digitado e ainda não foi salvo
  async function flush() {
    const patch: Record<string, unknown> = {};
    if (f.serie !== (m.serie || '')) patch.serie = f.serie;
    if (f.desconto !== String(m.desconto_percentual ?? 0) && f.desconto !== '') patch.desconto_percentual = Number(String(f.desconto).replace(',', '.'));
    if (f.motivo !== (m.desconto_motivo || '')) patch.desconto_motivo = f.motivo;
    if (Object.keys(patch).length && !travado) await salvar(patch);
  }

  // atualização automática enquanto aguarda a assinatura no Autentique
  useEffect(() => {
    if (passo !== 4 || m.assinatura_modo !== 'autentique' || !e.checks.enviado || e.checks.assinado) return;
    const t = window.setInterval(() => { api.post<Estado>(`${url}/assinatura/atualizar`).then((r) => { setE(r); if (r.checks.assinado) flash.ok('Assinatura concluída! Contrato e termos assinados.'); }).catch(() => {}); }, 15000);
    return () => window.clearInterval(t);
  }, [passo, m.assinatura_modo, e.checks.enviado, e.checks.assinado]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { flash.clear(); }, [passo]); // eslint-disable-line react-hooks/exhaustive-deps
  const irPara = (n: number) => exec(async () => { await flush(); await salvar({ passo: n }); });
  const continuar = () => exec(async () => {
    await flush();
    if (passo === 5) { setE(await api.get<Estado>(url)); setConferindo(true); return; } // abre a conferência com a situação de agora
    setE(await api.post<Estado>(`${url}/avancar`));
  });

  const passoAntes = useRef(passo);
  useEffect(() => { if (passoAntes.current !== passo) window.scrollTo({ top: 0 }); passoAntes.current = passo; }, [passo]); // cada passo começa do alto

  const primeiro = e.aluno.nome.split(' ')[0];
  const textoPasso1 = m.tipo === 'nova'
    ? `Matrícula nova de ${primeiro} em ${m.ano}: escolha a série e o turno e registre como a família confirmou. Isso reserva a vaga.`
    : m.tipo === 'retorno'
      ? `${primeiro} está voltando ao CSM em ${m.ano}? Registre a intenção e reserve a vaga.`
      : `A família confirmou que ${primeiro} continua no CSM em ${m.ano}? Registre a intenção e reserve a vaga.`;
  const historias = [
    textoPasso1,
    `Quem assina em nome da família e em que condições o plano de ${m.ano} será contratado?`,
    'Confira o que a escola precisa receber e veja os documentos que serão assinados.',
    m.assinatura_modo === 'manual' ? 'Gere os documentos, colha a assinatura à mão e anexe a digitalização.' : 'Envie o link: o responsável assina no próprio celular e tudo fica registrado.',
    'Última conferência antes de efetivar: assinatura, documentos e primeira parcela.',
  ];

  /* ---------- passos ---------- */
  const passo1 = (
    <>
      <div style={{ marginBottom: 14 }}>
        <div className="f-lbl">Tipo da matrícula</div>
        <Seg rotulo="Tipo da matrícula" itens={[{ chave: 'nova', label: 'Nova' }, { chave: 'rematricula', label: 'Rematrícula' }, { chave: 'retorno', label: 'Retorno' }]} valor={m.tipo} desabilitado={travado || !podeGravar} onChange={(v) => void exec(() => salvar({ tipo: v }), 'Tipo atualizado.')} />
        <p style={{ margin: '6px 0 0', color: 'var(--muted)', fontSize: 12 }}>Os documentos do aluno são obrigatórios. No passo Documentos você pode enviar o link para a família fazer tudo pelo celular.</p>
      </div>
      <div className="f-grid">
        <div>
          <label className="f-lbl" htmlFor="serie">Série em {m.ano}</label>
          {series.length > 0 ? (
            <select id="serie" className="f-input" value={f.serie} disabled={travado || !podeGravar} onChange={(ev) => { setF({ ...f, serie: ev.target.value }); void exec(() => salvar({ serie: ev.target.value })); }}>
              <option value="">Selecione…</option>
              {series.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          ) : (
            <input id="serie" className="f-input" list="series" value={f.serie} disabled={travado || !podeGravar} onChange={(ev) => setF({ ...f, serie: ev.target.value })} onBlur={() => void flush().catch(flash.erro)} placeholder="Ex.: 4º ano" />
          )}
          <datalist id="series">{SERIES.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
      </div>
      {series.length === 0 && <div className="banner-warn"><Icon name="info" size={16} /><span>Nenhum valor cadastrado para {m.ano}. Informe o valor da parcela ao cadastrar a turma em <Link to="/gerencial/cadastros/turmas">Turmas</Link>.</span></div>}
      {alertaIdade && <div className="banner-warn" role="status"><Icon name="info" size={16} /><span>{alertaIdade}</span></div>}
      {semValor && <div className="banner-warn"><Icon name="info" size={16} /><span>Não há valor cadastrado para {m.serie} ({m.turno}) em {m.ano}. <Link to="/gerencial/cadastros/turmas">Informar o valor na turma</Link>.</span></div>}
      <div><div className="f-lbl">Turno</div><Seg rotulo="Turno" itens={TURNOS.map((t) => ({ chave: t, label: t }))} valor={m.turno} desabilitado={travado || !podeGravar || !f.serie} bloqueados={turnosSem} onChange={(v) => void exec(() => salvar({ turno: v }))} /></div>
      <div><div className="f-lbl">Como a família confirmou</div><Seg rotulo="Origem da confirmação" itens={ORIGENS.map((t) => ({ chave: t, label: m.tipo === 'nova' ? t.replace('rematrícula', 'matrícula') : t }))} valor={m.origem === 'Secretaria' ? 'Presencial' : m.origem} desabilitado={!podeGravar} onChange={(v) => void exec(() => salvar({ origem: v }))} /></div>
      <div className="stack" style={{ maxWidth: 780 }}>
        <div className={`okline${e.aluno.liberado ? '' : ' bad'}`}><Icon name={e.aluno.liberado ? 'check' : 'info'} size={15} />{e.aluno.liberado ? 'Aluno liberado para novas matrículas' : 'Aluno marcado como não liberado para novas matrículas (decisão da secretaria)'}</div>
        {e.letivo.divulgacao_valores && <div style={{ color: 'var(--muted)', fontSize: 12 }}>Valores e vagas divulgados em {e.letivo.divulgacao_valores.split('-').reverse().join('/')} (Lei 9.870/1999: mínimo de 45 dias antes do fim da matrícula).</div>}
      </div>
    </>
  );

  const podeEmail = podeGravar && can('academico.pessoas', 2) && !travado && !efetivada;
  const botaoEmail = (o: Estado['opcoes'][number]) => podeEmail && (
    <button type="button" className={`btn btn-sm${o.email ? '' : ' btn-accent'}`} disabled={ocupado} aria-label={`${o.email ? 'Alterar' : 'Adicionar'} e-mail de ${o.nome}`}
      onClick={() => setEmailResp({ chave: o.chave, nome: o.nome, valor: o.email || '', atual: o.email || '', erro: '' })}>{o.email ? 'Alterar e-mail' : 'Adicionar e-mail'}</button>
  );
  async function gravarEmail() {
    if (!emailResp || ocupado) return;
    flash.clear(); setOcupado(true);
    try {
      await flush(); // desconto digitado e ainda não gravado não se perde
      setE(await api.put<Estado>(`${url}/responsavel/email`, { chave: emailResp.chave, email: emailResp.valor }));
      setEmailResp(null); flash.ok('E-mail gravado no cadastro do responsável.');
    } catch (er) { setEmailResp({ ...emailResp, erro: er instanceof Error ? er.message : 'Não foi possível gravar.' }); } finally { setOcupado(false); }
  }
  const modalEmail = emailResp && (
    <Modal title={emailResp.atual ? 'Alterar e-mail' : 'Adicionar e-mail'} onClose={() => !ocupado && setEmailResp(null)}
      footer={<><button className="btn" disabled={ocupado} onClick={() => setEmailResp(null)}>Cancelar</button><button className="btn btn-primary" form="form-email-resp" type="submit" disabled={ocupado || !emailResp.valor.trim()}>{ocupado ? 'Gravando…' : 'Confirmar'}</button></>}>
      <form id="form-email-resp" noValidate onSubmit={(ev) => { ev.preventDefault(); void gravarEmail(); }}>
        {emailResp.erro && <Alert>{emailResp.erro}</Alert>}
        <div className="field">
          <label htmlFor="c-email-resp">E-mail de {emailResp.nome}</label>
          <input id="c-email-resp" className="input" type="email" autoFocus autoComplete="off" maxLength={150} placeholder="nome@dominio.com" value={emailResp.valor} onChange={(ev) => setEmailResp({ ...emailResp, valor: ev.target.value, erro: '' })} />
          <div className="hint">É para ele que vai o link de assinatura. O e-mail fica gravado no cadastro do responsável.</div>
        </div>
      </form>
    </Modal>
  );
  const avisoSemEmail = resp && !resp.email && <div className="banner-warn" style={{ marginTop: 10 }}><Icon name="info" size={16} /><span>{resp.nome} está sem e-mail. Sem ele não é possível enviar o link de assinatura por e-mail nem gerar as cobranças.</span></div>;

  const passo2 = (
    <>
      <div>
        <div className="f-lbl">Quem assina em nome da família</div>
        {e.opcoes.length === 0 && <div className="banner-warn"><Icon name="info" size={16} /><span>O aluno não tem responsável vinculado. Vincule pai, mãe ou responsável no <Link to={`/academico/alunos/${e.aluno.id}`}>cadastro do aluno</Link>.</span></div>}
        <div className="opt-grid">
          {e.opcoes.map((o) => (
            <div key={o.chave} className="opt-linha">
            <button type="button" className={`opt${o.chaves.includes(m.responsavel_chave ?? '') ? ' on' : ''}`} disabled={travado || !podeGravar} onClick={() => void exec(() => salvar({ responsavel_chave: o.chave }))}>
              <span className="radio" aria-hidden="true" />
              <span style={{ flex: 1, minWidth: 0 }}><b>{o.nome}</b><small>{o.rotulo} · {o.cpf ? `CPF ${o.cpf}` : 'sem CPF'} · {o.celular || 'sem celular'} · {o.email || 'sem e-mail'}</small></span>
            </button>
            {botaoEmail(o)}
            </div>
          ))}
        </div>
        {avisoSemEmail}
      </div>
      <div>
        <div className="f-lbl">Condições do plano {m.ano}</div>
        <div className="f-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
          <div><div className="f-lbl" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>Série · turno</div><div className="f-ro">{[m.serie, m.turno].filter(Boolean).join(' · ') || '—'}</div></div>
          <div><div className="f-lbl" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>Parcelas × vencimento</div><div className="f-ro">{m.parcelas}× · dia {m.dia_vencimento}</div></div>
          <div><div className="f-lbl" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>Valor da parcela (tabela)</div><div className="f-ro">{brl(m.valor_parcela)}</div></div>
          <div>
            <label className="f-lbl" htmlFor="c-desconto" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>Desconto deste aluno (%)</label>
            <input id="c-desconto" className="f-input" inputMode="decimal" value={f.desconto} disabled={travado || !podeGravar} onChange={(ev) => setF({ ...f, desconto: ev.target.value })} onBlur={() => void flush().catch(flash.erro)} />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label className="f-lbl" htmlFor="c-motivo" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>Motivo do desconto (opcional)</label>
            <input id="c-motivo" className="f-input" placeholder="Ex.: irmãos, bolsa, convênio" maxLength={160} value={f.motivo} disabled={travado || !podeGravar} onChange={(ev) => setF({ ...f, motivo: ev.target.value })} onBlur={() => void flush().catch(flash.erro)} />
          </div>
        </div>
        {limite && Number(m.valor_parcela) > limite && !efetivada && <div className="banner-warn" style={{ marginTop: 10 }}><Icon name="info" size={16} /><span>A parcela passa do limite que a Kedu aceita por boleto nesta escola ({brl(limite)}). Antes de enviar o contrato para assinar, peça à direção para falar com a Kedu: do jeito que está, as cobranças serão recusadas.</span></div>}
        <p style={{ margin: '8px 0 0', color: 'var(--muted)', fontSize: 12 }}>
          {vf != null && m.parcelas ? <>Parcela com desconto: <b>{brl(vf)}</b> · anuidade: <b>{brl(Math.round(vf * m.parcelas * 100) / 100)}</b>. </> : null}
          O valor vem da turma (<Link to="/gerencial/cadastros/turmas">Turmas</Link>) e fica gravado nesta matrícula e no contrato; mudar o valor da turma depois não altera quem já contratou.
        </p>
      </div>
    </>
  );

  const arq = (d: Estado['docs_aluno'][number]) => (
    <>
      <input ref={(el) => { arquivos.current[`doc-${d.chave}`] = el; }} type="file" accept="application/pdf,image/*" hidden onChange={(ev) => { const file = ev.target.files?.[0]; ev.target.value = ''; if (file) void exec(async () => { setE(await enviarArquivo(`/api${url}/anexos/${d.chave}?arquivo=${encodeURIComponent(file.name)}`, file)); if (d.chave === 'historico') nav(`${telaHistorico}&conferir=1`); }, `Documento anexado: ${d.rotulo}.`); }} />
      {d.arquivo && <a className="btn btn-sm" href={`/api${url}/documentos/${d.arquivo.id}/download`} target="_blank" rel="noreferrer">Ver</a>}
      {d.arquivo && d.chave === 'historico' && !efetivada && <Link className="btn btn-sm" to={telaHistorico}>{e.historico.anos ? 'Ver dados' : 'Conferir dados'}</Link>}
      <button className="btn btn-sm" disabled={ocupado || !podeGravar || efetivada} onClick={() => arquivos.current[`doc-${d.chave}`]?.click()}><Icon name="upload" size={14} /> {d.arquivo?.de_ano ? 'Atualizar' : d.arquivo ? 'Trocar' : 'Anexar'}</button>
      {d.arquivo && !efetivada && <button className="lk" style={{ fontSize: 12 }} disabled={ocupado || !podeGravar} onClick={() => void exec(async () => setE(await api.del<Estado>(`${url}/anexos/${d.chave}`)))}>Remover</button>}
      {!d.arquivo && !efetivada && (d.dispensa
        ? <button className="lk" style={{ fontSize: 12 }} disabled={ocupado || !podeGravar} onClick={() => void exec(async () => setE(await api.del<Estado>(`${url}/dispensas/${d.chave}`)))}>Desfazer dispensa</button>
        : <button className="btn btn-sm" aria-label={`Dispensar ${d.rotulo}`} disabled={ocupado || !podeGravar} onClick={() => setDispensa({ chave: d.chave, rotulo: d.rotulo, motivo: '', senha: '', erro: '' })}>Dispensar</button>)}
    </>
  );

  async function gravarDispensa() {
    if (!dispensa || ocupado) return;
    flash.clear(); setOcupado(true);
    try {
      setE(await api.post<Estado>(`${url}/dispensas/${dispensa.chave}`, { motivo: dispensa.motivo, senha: dispensa.senha }));
      setDispensa(null); flash.ok(`${dispensa.rotulo}: dispensa registrada.`);
    } catch (er) { setDispensa({ ...dispensa, senha: '', erro: er instanceof Error ? er.message : 'Não foi possível registrar.' }); } finally { setOcupado(false); }
  }
  const modalDispensa = dispensa && (
    <Modal title="Dispensar documento" onClose={() => !ocupado && setDispensa(null)}
      footer={<><button className="btn" disabled={ocupado} onClick={() => setDispensa(null)}>Cancelar</button><button className="btn btn-primary" form="form-dispensa" type="submit" disabled={ocupado || dispensa.motivo.trim().length < 10 || !dispensa.senha}>{ocupado ? 'Confirmando…' : 'Confirmar dispensa'}</button></>}>
      <form id="form-dispensa" onSubmit={(ev) => { ev.preventDefault(); void gravarDispensa(); }}>
        {dispensa.erro && <Alert>{dispensa.erro}</Alert>}
        <p style={{ marginTop: 0 }}>A matrícula vai seguir sem <b>{dispensa.rotulo}</b>. O motivo e o seu nome ficam na linha do tempo.</p>
        <div className="field">
          <label htmlFor="c-disp-motivo">Motivo da dispensa</label>
          <textarea id="c-disp-motivo" className="input" rows={3} autoFocus maxLength={500} value={dispensa.motivo} onChange={(ev) => setDispensa({ ...dispensa, motivo: ev.target.value })} />
          <div className="hint">Mínimo de 10 letras.</div>
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="c-disp-senha">Sua senha do sistema</label>
          <input id="c-disp-senha" className="input" type="password" autoComplete="current-password" value={dispensa.senha} onChange={(ev) => setDispensa({ ...dispensa, senha: ev.target.value })} />
        </div>
      </form>
    </Modal>
  );
  const docsPendentes = e.checks.docs_total - e.checks.docs_entregues;

  const passo3 = (
    <div className="cols">
      <div>
        <div className="f-lbl">Documentos do aluno entregues</div>
          <div className="stack">
            {e.docs_aluno.map((d) => (
              <div key={d.chave} className={`doc-item${d.ok ? ' on' : ''}`}>
                <div style={{ cursor: 'default' }} className={`opt${d.ok ? ' on' : ''}`}>
                  <span className="box" aria-hidden="true">{d.ok && <Check />}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>{d.rotulo}
                    {d.arquivo && <small style={{ overflowWrap: 'anywhere' }}>{d.arquivo.de_ano ? 'Atualize se mudou.' : d.arquivo.nome}</small>}
                    {d.dispensa && <small style={{ overflowWrap: 'anywhere' }}>Dispensado por {d.dispensa.por} em {quando(d.dispensa.em)}. Motivo: {d.dispensa.motivo}</small>}
                  </span>
                  <span className={`chip ${d.dispensa ? 'warn' : d.arquivo?.de_ano ? 'info' : d.ok ? 'ok' : 'danger'}`}>{d.dispensa ? 'Dispensado' : d.arquivo?.de_ano ? `De ${d.arquivo.de_ano}` : d.ok ? 'Entregue' : 'Pendente'}</span>
                </div>
                <div className="doc-acoes">{arq(d)}</div>
              </div>
            ))}
            <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 12 }}>Todos são obrigatórios: anexe o arquivo (PDF ou foto, até 10 MB) ou dispense com o motivo e a sua senha.</p>
          </div>
        <div className="card" style={{ marginTop: 12, padding: 12 }}>
          <div className="f-lbl">Ficha médica</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            {e.ficha_medica.dados
              ? <span className="chip ok">Preenchida {e.ficha_medica.dados._por === 'familia' ? 'pela família' : 'na secretaria'} {quando(String(e.ficha_medica.dados._em || ''))}</span>
              : <span className="chip warn">Pendente{e.ficha_medica.anterior ? ` · há ficha de ${e.ficha_medica.anterior.ano} para conferir` : ''}</span>}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-accent" disabled={ocupado || !podeGravar} onClick={() => setFichaAberta(true)}>{e.ficha_medica.dados ? 'Ver / editar' : 'Preencher ficha'}</button>
            {e.ficha_medica.dados && <button className="btn" disabled={ocupado} onClick={() => void exec(() => baixar(`/api${url}/ficha-medica.docx`))}><Icon name="fileDown" size={15} /> Baixar (Word)</button>}
            <button className="btn" disabled={ocupado} onClick={() => void exec(() => baixar(`/api${url}/ficha-medica.docx?branco=1`))}><Icon name="fileDown" size={15} /> Ficha em branco</button>
          </div>
          <p style={{ margin: '8px 0 0', color: 'var(--muted)', fontSize: 12 }}>A família pode preencher pelo link. No balcão, preencha aqui com ela ou imprima a ficha em branco.</p>
        </div>
            <div className="card" style={{ marginTop: 12, padding: 12 }}>
              <div className="f-lbl">Link para a família</div>
              {!prontoLink && <p style={{ margin: '0 0 8px', color: 'var(--muted)', fontSize: 12.5 }}>Defina série, turno, responsável e valores (passos 1 e 2) para liberar o link.</p>}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                <span className={`chip ${e.portal.enviado_em ? 'ok' : 'mute'}`}>{e.portal.enviado_em ? `Enviado ${quando(e.portal.enviado_em)}` : 'Link não enviado'}</span>
                {e.portal.acesso_em && <span className="chip info">Aberto {quando(e.portal.acesso_em)}</span>}
                {e.portal.dados_confirmados_em && <span className="chip ok">Dados confirmados</span>}
                <span className={`chip ${e.checks.docs_entregues === e.checks.docs_total ? 'ok' : 'warn'}`}>Documentos {e.checks.docs_entregues}/{e.checks.docs_total}</span>
              </div>
              {e.portal.enviado_para && <p style={{ margin: '0 0 8px', fontSize: 12.5, color: 'var(--muted)' }}>Último envio para {e.portal.enviado_para}</p>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-accent" disabled={ocupado || !podeGravar || !prontoLink || efetivada} onClick={() => setLinkEnvio({ destino: e.contatos.emails.find((c) => c.valor === resp?.email)?.valor || e.contatos.emails[0]?.valor || '', erro: '', ok: '' })}><Icon name="send" size={15} /> Enviar link por e-mail</button>
                <button className="btn" disabled={ocupado || !podeGravar || !prontoLink || efetivada} onClick={() => void exec(async () => { const r = await api.get<{ url: string }>(`${url}/portal/link`); await navigator.clipboard?.writeText(r.url); setE(await api.get<Estado>(url)); }, 'Link copiado. Envie à família por WhatsApp ou onde preferir.')}><Icon name="link" size={15} /> Copiar link</button>
                {e.portal.ativo && !efetivada && <button className="btn btn-danger" disabled={ocupado || !podeGravar} onClick={() => void exec(async () => setE(await api.del<Estado>(`${url}/portal`)), 'Link cancelado: o endereço enviado deixou de funcionar.')}>Cancelar link</button>}
              </div>
            </div>
      </div>
      <div>
        <div className="f-lbl">Documentos para assinatura</div>
        <div className="stack">
          {CHAVES.map((c) => <div key={c} className="row-card"><Icon name="fileDown" size={16} /><span className="grow">{NOMES_DOC[c]}</span></div>)}
        </div>
        <p style={{ margin: '8px 0 0', color: 'var(--muted)', fontSize: 12 }}>Gerados com os dados desta matrícula e do responsável escolhido.</p>
        <button className="btn" style={{ marginTop: 8 }} disabled={ocupado} onClick={() => void exec(async () => { const r = await baixar(`/api${url}/documentos.zip`); setE(await api.get<Estado>(url)); flash.ok(`Documentos gerados${r.info.responsavel ? ` para ${r.info.responsavel}` : ''}.`); })}>
          <Icon name="fileDown" size={16} /> Baixar para conferir (.zip)
        </button>
      </div>
    </div>
  );



  async function enviarLinkEmail() {
    if (!linkEnvio?.destino) return;
    setOcupado(true); setLinkEnvio({ ...linkEnvio, erro: '' });
    try {
      setE(await api.post<Estado>(`${url}/portal/enviar`, { email: linkEnvio.destino }));
      setLinkEnvio({ ...linkEnvio, erro: '', ok: linkEnvio.destino });
    } catch (er) {
      setLinkEnvio({ ...linkEnvio, erro: er instanceof Error ? er.message : 'Não foi possível enviar o e-mail.', ok: '' });
    } finally { setOcupado(false); }
  }
  const modalLink = linkEnvio && (
    <Modal title={linkEnvio.ok ? 'Link enviado' : `Enviar link da ${m.tipo === 'nova' ? 'matrícula' : 'rematrícula'}`} onClose={() => !ocupado && setLinkEnvio(null)}
      footer={linkEnvio.ok
        ? <button className="btn btn-primary" onClick={() => setLinkEnvio(null)}>Fechar</button>
        : <><button className="btn" disabled={ocupado} onClick={() => setLinkEnvio(null)}>Cancelar</button><button className="btn btn-accent" disabled={ocupado || !linkEnvio.destino} onClick={() => void enviarLinkEmail()}><Icon name="send" size={15} /> {ocupado ? 'Enviando…' : 'Enviar agora'}</button></>}>
      {linkEnvio.ok ? (
        <div className="alert ok" role="status"><b>E-mail enviado com sucesso!</b><br />O link foi enviado para <b>{linkEnvio.ok}</b>. A família confere os dados, envia os documentos e assina. Você acompanha tudo aqui e na linha do tempo.</div>
      ) : (
        <>
          {linkEnvio.erro && <div className="alert error" role="alert">{linkEnvio.erro}</div>}
          <p style={{ margin: '0 0 10px', color: 'var(--muted)', fontSize: 13 }}>Escolha o e-mail que vai receber o link (cadastro do aluno e dos responsáveis).</p>
          {e.contatos.emails.length === 0 && <div className="alert info">Nenhum e-mail cadastrado. Cadastre no aluno/responsável ou use “Copiar link”.</div>}
          <div className="stack" style={{ gap: 8 }} role="radiogroup" aria-label="Destino do link">
            {e.contatos.emails.map((c) => (
              <label key={c.valor} className="row-card" style={{ cursor: 'pointer', borderColor: linkEnvio.destino === c.valor ? 'var(--primary)' : undefined }}>
                <input type="radio" name="destino-link" checked={linkEnvio.destino === c.valor} onChange={() => setLinkEnvio({ ...linkEnvio, destino: c.valor })} />
                <span className="grow"><b>{c.valor}</b><br /><small style={{ color: 'var(--muted)' }}>{c.rotulo} · {c.nome}</small></span>
              </label>
            ))}
          </div>
        </>
      )}
    </Modal>
  );

  const canalAtual = m.canal || 'email';
  const opcoesEnvio = canalAtual === 'email'
    ? e.contatos.emails.map((c) => ({ valor: c.valor, titulo: c.valor, sub: `${c.rotulo} · ${c.nome}` }))
    : e.contatos.celulares.map((c) => ({ valor: c.e164, titulo: c.valor, sub: `${c.rotulo} · ${c.nome}` }));
  async function confirmarEnvio() {
    if (!envio || !envio.destino) return;
    setOcupado(true); setEnvio({ ...envio, erro: '' });
    try {
      await flush();
      setE(await api.post<Estado>(`${url}/assinatura/enviar`, { canal: canalAtual, destino: envio.destino }));
      const rot = opcoesEnvio.find((o) => o.valor === envio.destino)?.titulo || envio.destino;
      setEnvio({ ...envio, erro: '', ok: rot });
    } catch (er) {
      api.get<Estado>(url).then(setE).catch(() => {}); // se algo já foi criado no provedor, a tela mostra o estado real (e o botão Cancelar)
      setEnvio({ ...envio, erro: er instanceof Error ? er.message : 'Não foi possível enviar. Tente novamente.', ok: '' });
    } finally { setOcupado(false); }
  }
  const modalEnvio = envio && (
    <Modal
      title={envio.ok ? 'Envio concluído' : 'Enviar para assinatura'}
      onClose={() => !ocupado && setEnvio(null)}
      footer={envio.ok
        ? <button className="btn btn-primary" onClick={() => setEnvio(null)}>Fechar</button>
        : <><button className="btn" disabled={ocupado} onClick={() => setEnvio(null)}>Cancelar</button><button className="btn btn-accent" disabled={ocupado || !envio.destino} onClick={() => void confirmarEnvio()}><Icon name="send" size={15} /> {ocupado ? 'Enviando…' : 'Enviar agora'}</button></>}
    >
      {envio.ok ? (
        <div className="alert ok" role="status"><b>Documentos enviados com sucesso!</b><br />O link para assinar o contrato e os termos foi enviado para <b>{envio.ok}</b>. Quando o responsável assinar, a confirmação aparece aqui e na linha do tempo.</div>
      ) : (
        <>
          {envio.erro && <div className="alert error" role="alert">{envio.erro}</div>}
          <p style={{ margin: '0 0 10px', color: 'var(--muted)', fontSize: 13 }}>Escolha {canalAtual === 'email' ? 'o e-mail' : 'o celular'} que vai receber o link de assinatura (cadastro do aluno e dos responsáveis).</p>
          {opcoesEnvio.length === 0 && <div className="alert info">Nenhum {canalAtual === 'email' ? 'e-mail' : 'celular com DDD'} cadastrado. Cadastre no aluno/responsável ou escolha outro canal.</div>}
          <div className="stack" style={{ gap: 8 }} role="radiogroup" aria-label="Destino do link">
            {opcoesEnvio.map((o) => (
              <label key={o.valor} className="row-card" style={{ cursor: 'pointer', borderColor: envio.destino === o.valor ? 'var(--primary)' : undefined }}>
                <input type="radio" name="destino" checked={envio.destino === o.valor} onChange={() => setEnvio({ ...envio, destino: o.valor })} />
                <span className="grow"><b>{o.titulo}</b><br /><small style={{ color: 'var(--muted)' }}>{o.sub}</small></span>
              </label>
            ))}
          </div>
        </>
      )}
    </Modal>
  );


  const NOMES: Record<string, string> = { contrato: 'Contrato', termo1: 'Termo 1', termo2: 'Termo 2' };
  async function consultarStatus() {
    const r = await exec(async () => { const n = await api.post<Estado>(`${url}/assinatura/atualizar`); setE(n); return n; });
    if (!r) return;
    const vivas = r.assinaturas.filter((a) => a.status !== 'cancelado');
    flash.ok(vivas.length ? vivas.map((a) => `${NOMES[a.chave] || a.chave}: ${STATUS_ASSINATURA[a.status]?.label || a.status}`).join(' · ') : 'Nenhum documento em andamento.');
  }
  async function confirmarCancelamento() {
    setCancelando(false);
    await exec(async () => setE(await api.post<Estado>(`${url}/assinatura/cancelar`)), 'Envio cancelado. Os documentos foram apagados do provedor; você já pode enviar de novo.');
  }
  const modalFicha = fichaAberta && (
    <Modal wide title={`Ficha médica — ${e.aluno.nome}`} onClose={() => !ocupado && setFichaAberta(false)}>
      <FichaMedicaForm ficha={e.ficha_medica} ocupado={ocupado} bloqueado={!podeGravar}
        onSalvar={(dados) => exec(async () => { setE(await api.put<Estado>(`${url}/ficha-medica`, dados)); setFichaAberta(false); }, 'Ficha médica salva.')} />
    </Modal>
  );
  const modalCancelar = cancelando && (
    <Modal title="Cancelar envio para assinatura" onClose={() => setCancelando(false)}
      footer={<><button className="btn" onClick={() => setCancelando(false)}>Voltar</button><button className="btn btn-danger" onClick={() => void confirmarCancelamento()}><Icon name="trash" size={15} /> Cancelar envio</button></>}>
      <p style={{ margin: 0 }}>Os documentos serão apagados do provedor de assinatura e o link enviado deixa de funcionar. Depois será preciso enviar de novo.</p>
    </Modal>
  );

  const porChave = Object.fromEntries(e.assinaturas.map((a) => [a.chave, a]));
  const assinadosDocs = e.documentos.filter((d) => d.versao === 'assinado_autentique');
  const passo4Auto = (
    <div className="cols">
      <div className="stack" style={{ gap: 14 }}>
        <div>
          <div className="f-lbl">Signatário</div>
          <div className="row-card" style={{ padding: '10px 12px', gap: 12 }}>
            <span className="mat-avatar" style={{ width: 34, height: 34, fontSize: 13, background: 'var(--tint)', color: 'var(--primary)' }} aria-hidden="true">{resp ? resp.nome[0] : '?'}</span>
            <span className="grow"><b>{resp?.nome || 'Defina o responsável no passo 2'}</b><br /><small style={{ color: 'var(--muted)' }}>{resp ? `${resp.email || 'sem e-mail'} · ${resp.celular || 'sem celular'}` : ''}</small></span>
            {resp && botaoEmail(resp)}
          </div>
        </div>
        <div>
          <div className="f-lbl">Enviar link por</div>
          <Seg rotulo="Canal de envio" itens={CANAIS.map((c) => ({ chave: c.chave, label: c.label }))} valor={m.canal || 'email'} desabilitado={travado || !podeGravar} onChange={(v) => void exec(() => salvar({ canal: v }))} />
          <p style={{ margin: '6px 0 0', color: 'var(--muted)', fontSize: 12 }}>O responsável abre o link, confirma a identidade e assina no celular, sem login. {e.driver === 'simulado' ? 'Modo simulado: nada é enviado de verdade.' : ''}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {!e.checks.enviado && <button className="btn btn-accent" disabled={ocupado || !podeGravar || !resp} onClick={() => setEnvio({ destino: (m.canal || 'email') === 'email' ? (resp?.email || e.contatos.emails[0]?.valor || '') : (e.contatos.celulares[0]?.e164 || ''), erro: '', ok: '' })}><Icon name="send" size={15} /> Enviar para assinatura</button>}
          {e.checks.enviado && <button className="btn" disabled={ocupado} onClick={() => void consultarStatus()}><Icon name="refresh" size={15} /> Consultar status</button>}
          {e.checks.enviado && !e.checks.assinado && <button className="btn btn-danger" disabled={ocupado || !podeGravar} onClick={() => setCancelando(true)}><Icon name="trash" size={15} /> Cancelar envio</button>}
          {e.checks.enviado && !e.checks.assinado && <button className="lk" style={{ fontWeight: 500, fontSize: 12 }} disabled={ocupado} onClick={() => void exec(async () => { await api.post(`${url}/assinatura/reenviar`); }, 'Link reenviado.')}>Reenviar link</button>}
        </div>
        {!e.checks.enviado && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>Prefere imprimir e colher a assinatura à mão? <button className="lk" disabled={ocupado || !podeGravar} onClick={() => void exec(() => salvar({ assinatura_modo: 'manual' }))}>Usar assinatura manual</button></p>}
      </div>

      <div className="stack" style={{ gap: 10 }}>
        <div className="f-lbl">Andamento no Autentique</div>
        {CHAVES.map((c) => {
          const a = porChave[c]; const st = a ? STATUS_ASSINATURA[a.status] : null;
          return (
            <div key={c} className="row-card">
              <span className="grow">{NOMES_DOC[c]}{a?.assinado_em ? <small style={{ display: 'block', color: 'var(--muted)' }}>Assinado em {quando(a.assinado_em)}</small> : null}</span>
              {a && a.status !== 'assinado' && a.status !== 'cancelado' && <button className="lk" style={{ fontSize: 12 }} onClick={() => void exec(async () => { const r = await api.get<{ link: string }>(`${url}/assinatura/${a.id}/link`); await navigator.clipboard?.writeText(r.link); }, 'Link copiado.')}>Copiar link</button>}
              <span className={`chip ${st ? st.kind : 'mute'}`}>{st ? st.label : 'Aguardando envio'}</span>
            </div>
          );
        })}
        {e.checks.assinado && (
          <div className="banner-ok"><Icon name="check" size={16} /><span>Os três documentos foram assinados. {assinadosDocs.length > 0 && assinadosDocs.map((d) => <a key={d.id} className="lk" style={{ marginRight: 8 }} href={`/api${url}/documentos/${d.id}/download`} download>{NOMES_DOC[d.chave] || d.chave}</a>)}</span></div>
        )}
        {e.driver === 'simulado' && e.checks.enviado && !e.checks.assinado && (
          <div className="sim-box">
            <div className="cap" style={{ marginBottom: 7 }}>Somente em desenvolvimento · simular retorno do Autentique</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-sm" onClick={() => void exec(async () => setE(await api.post<Estado>(`${url}/assinatura/simular`, { acao: 'visualizou' })))}>Responsável abriu o link</button>
              <button className="btn btn-sm" onClick={() => void exec(async () => setE(await api.post<Estado>(`${url}/assinatura/simular`, { acao: 'assinou' })))}>Responsável assinou</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const Num = ({ n, ok }: { n: number; ok: boolean }) => <span className={`num${ok ? ' ok' : ''}`} aria-hidden="true">{ok ? <Check /> : n}</span>;
  const passo4Manual = (
    <div className="stack" style={{ gap: 14, maxWidth: 780 }}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
        <Num n={1} ok={e.documentos.some((d) => d.versao === 'gerado')} />
        <div style={{ flex: 1 }}>
          <b>Gerar e imprimir os documentos</b>
          <div style={{ color: 'var(--muted)', fontSize: 12.5, margin: '2px 0 8px' }}>Um único arquivo .zip com o contrato e os dois termos, já preenchidos para o responsável assinar.</div>
          <button className="btn btn-accent" title="Gerar documentos para assinatura manual" disabled={ocupado} onClick={() => void exec(async () => { const r = await baixar(`/api${url}/documentos.zip`); setE(await api.get<Estado>(url)); flash.ok(`Documentos gerados${r.info.responsavel ? ` para assinatura de ${r.info.responsavel}` : ''}.`); })}><Icon name="fileDown" size={15} /> Gerar documentos</button>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
        <Num n={2} ok={e.checks.manual_anexado} />
        <div style={{ flex: 1 }}>
          <b>Anexar a digitalização assinada (PDF)</b>
          <div className="stack" style={{ marginTop: 8 }}>
            {CHAVES.map((c) => (
              <div key={c} className="row-card">
                <span className="grow">{NOMES_DOC[c]}</span>
                {e.anexos[c] && <span style={{ color: '#0f6a3b', fontSize: 12, fontWeight: 600 }}>{e.anexos[c]!.arquivo}</span>}
                <input ref={(el) => { arquivos.current[c] = el; }} type="file" accept="application/pdf" hidden onChange={(ev) => { const file = ev.target.files?.[0]; ev.target.value = ''; if (file) void exec(async () => setE(await enviarPdf(`/api${url}/assinatura/manual/anexar?chave=${c}&arquivo=${encodeURIComponent(file.name)}`, file))); }} />
                <button className="btn btn-sm" disabled={ocupado || !podeGravar} onClick={() => arquivos.current[c]?.click()}><Icon name="upload" size={14} /> {e.anexos[c] ? 'Trocar' : 'Anexar PDF'}</button>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
        <Num n={3} ok={e.checks.manual_conferido} />
        <div style={{ flex: 1 }}>
          <b>Conferência da secretaria</b>
          <button type="button" className={`opt${e.checks.manual_conferido ? ' on' : ''}`} style={{ marginTop: 8, maxWidth: 420 }} aria-pressed={e.checks.manual_conferido} disabled={!e.checks.manual_anexado || ocupado || !podeGravar} onClick={() => void exec(async () => setE(await api.post<Estado>(`${url}/assinatura/manual/conferir`, { ok: !e.checks.manual_conferido })))}>
            <span className="box" aria-hidden="true">{e.checks.manual_conferido && <Check />}</span><span>Conferi assinaturas e rubricas</span>
          </button>
        </div>
      </div>
      <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}><button className="lk" disabled={ocupado} onClick={() => void exec(() => salvar({ assinatura_modo: 'autentique' }))}>Voltar para a assinatura digital (Autentique)</button></p>
    </div>
  );

  const linhas: { t: string; det: string; ok: boolean; acao?: string; fn?: () => void }[] = [
    { t: 'Contrato e termos assinados', det: e.checks.assinado ? (m.assinatura_modo === 'manual' ? 'Assinatura manual conferida pela secretaria' : 'Assinados no Autentique') : 'Falta concluir a assinatura', ok: e.checks.assinado, acao: 'Ir para assinatura', fn: () => void irPara(4) },
    { t: 'Documentos do aluno', det: `${e.checks.docs_entregues} de ${e.checks.docs_total} resolvidos${e.docs_aluno.some((d) => d.dispensa) ? ` (${e.docs_aluno.filter((d) => d.dispensa).length} dispensado${e.docs_aluno.filter((d) => d.dispensa).length > 1 ? 's' : ''})` : ''}`, ok: e.checks.docs_entregues === e.checks.docs_total, acao: 'Conferir', fn: () => void irPara(3) },
    ...(e.historico.exige || e.historico.reconferencia ? [{
      t: e.historico.pendente ? 'Histórico escolar pendente' : 'Histórico escolar reconferido', ok: e.historico.ok && !e.historico.pendente, acao: e.historico.pendente ? 'Resolver' : 'Reconferir', fn: () => nav(telaHistorico),
      det: e.historico.reconferencia ? `Reconferido por ${e.historico.reconferencia.por} em ${quando(e.historico.reconferencia.em)}`
        : e.historico.em_conferencia ? 'A primeira conferência ainda não terminou'
          : e.historico.anos ? `${e.historico.anos} ${e.historico.anos === 1 ? 'ano conferido' : 'anos conferidos'}${e.historico.conferido_por.length ? ` por ${e.historico.conferido_por.join(', ')}` : ''}. Falta quem valida a matrícula reconferir` : 'Não impede efetivar. O alerta fica para todos os usuários até ser resolvido',
    }] : []),
    { t: 'Ficha médica preenchida', det: e.checks.ficha ? `Preenchida ${e.ficha_medica.dados?._por === 'familia' ? 'pela família' : 'na secretaria'}` : 'Falta preencher (secretaria ou família pelo link)', ok: e.checks.ficha, acao: 'Preencher', fn: () => setFichaAberta(true) },
    { t: 'Primeira parcela paga', det: e.checks.parcela_provisoria ? (e.checks.parcela_provisoria.vencida ? 'Só pelo comprovante, e a Kedu não confirmou no prazo: verifique presencialmente' : `Provisória, pelo comprovante. A Kedu tem até ${e.checks.parcela_provisoria.prazo.split('-').reverse().join('/')} para confirmar`) : e.checks.parcela ? `Confirmada em ${quando(m.parcela1_confirmada_em)}` : e.checks.cobranca ? 'Aguardando o pagamento: a confirmação chega sozinha' : 'Gere as cobranças ou confirme à mão', ok: e.checks.parcela, acao: e.checks.cobranca ? undefined : e.checks.parcela ? 'Desfazer' : 'Confirmar pagamento', fn: () => void exec(async () => setE(await api.post<Estado>(`${url}/parcela`, { confirmada: !e.checks.parcela }))) },
  ];
  const passo5 = (
    <div className="stack" style={{ gap: 8, maxWidth: 780 }}>
      {linhas.map((l) => (
        <div key={l.t} className="check-line">
          <span className={`dot${l.ok ? ' ok' : ''}`} aria-hidden="true">{l.ok && <Check />}</span>
          <span style={{ flex: 1 }}><b style={{ display: 'block' }}>{l.t}</b><small style={{ color: 'var(--muted)' }}>{l.det}</small></span>
          {l.acao && (!l.ok || l.t.startsWith('Primeira')) && <button className="btn btn-sm" disabled={ocupado || !podeGravar} onClick={l.fn}>{l.acao}</button>}
        </div>
      ))}
      <Cobrancas matriculaId={m.id} podeGerar={e.checks.assinado && !e.checks.parcela} efetivada={efetivada} onMudou={() => void api.get<Estado>(url).then(setE).catch(() => undefined)} />
    </div>
  );
  const sucesso = (
    <div className="success">
      <div className="ic" aria-hidden="true"><Icon name="check" size={22} /></div>
      <div style={{ fontSize: 15, fontWeight: 600 }}>Matrícula {m.ano} efetivada.</div>
      <div style={{ color: '#3b4577' }}>{e.aluno.nome} está {e.aluno.sexo === 'Feminino' ? 'matriculada' : e.aluno.sexo === 'Masculino' ? 'matriculado' : 'matriculado(a)'}{m.serie ? ` ${nestaSerie(m.serie)}` : ''}{e.turma ? `, turma ${e.turma}${m.turno ? ` (${m.turno})` : ''}` : ''}. O contrato assinado e os termos ficam guardados na linha do tempo desta matrícula.</div>
      {e.historico.pendente && <div><b>Histórico escolar pendente.</b> <Link to={telaHistorico}>Resolver</Link></div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={onConcluir}>Ver linha do tempo</button>
        <Link className="btn" to={`/academico/alunos/${e.aluno.id}/matriculas`}>Voltar às matrículas</Link>
      </div>
    </div>
  );

  const corpos: ReactNode[] = [passo1, passo2, passo3, m.assinatura_modo === 'manual' ? passo4Manual : passo4Auto, passo5];
  const dicas = ['', '', docsPendentes ? `Anexe ou dispense ${docsPendentes === 1 ? 'o documento pendente' : `os ${docsPendentes} documentos pendentes`} para continuar.` : e.checks.ficha ? 'Documentos completos.' : 'Documentos completos. A ficha médica ainda é exigida para efetivar.', e.checks.assinado ? 'Assinatura concluída.' : 'Aguardando a assinatura para continuar.', m.suspensao ? 'Matrícula suspensa.' : e.checks.pode_efetivar ? 'Tudo certo para efetivar.' : 'Há pendências acima.'];
  const bloqueia = !podeGravar || ocupado || (passo === 3 && docsPendentes > 0) || (passo === 4 && !e.checks.assinado);

  return (
    <>
      {modalEnvio}
      {modalEmail}
      {modalDispensa}
      {modalLink}
      {modalCancelar}
      {modalFicha}
      {conferindo && !efetivada && (
        <ConferenciaFinal e={e} pendencias={m.suspensao ? ['retomar a matrícula suspensa'] : linhas.filter((l) => !l.ok && !(l.t.startsWith('Histórico') && e.historico.ok)).map((l) => l.t.toLowerCase())}
          onFechar={() => setConferindo(false)} onEstado={(n) => { setE(n); window.scrollTo({ top: 0 }); }} onEfetivada={(n) => { setConferindo(false); setE(n); flash.ok(`Matrícula ${m.ano} efetivada.`); }} />
      )}
      <Crumbs items={[{ label: 'Secretaria', to: '/secretaria' }, { label: 'Alunos', to: '/academico/alunos' }, { label: e.aluno.nome, to: `/academico/alunos/${e.aluno.id}/matriculas` }, { label: `${m.tipo === 'nova' ? 'Matrícula' : 'Rematrícula'} ${m.ano}` }]} />
      <div className="mat-top" style={{ marginTop: 10 }}>
        <Link className="btn" to={`/academico/alunos/${e.aluno.id}/matriculas`}><Icon name="back" size={14} /> Matrículas</Link>
        <h1>{m.tipo === 'nova' ? 'Matrícula' : 'Rematrícula'} {m.ano}</h1>
        <span style={{ color: 'var(--muted)', fontSize: 12.5 }}>{e.aluno.nome}</span>
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={onConcluir}>Linha do tempo</button>
      </div>
      {flash.msg && <Alert kind={flash.msg.kind} onClose={flash.clear}>{flash.msg.text}</Alert>}

      {m.suspensao && !efetivada && (
        <Alert>
          <b>Matrícula suspensa</b> por {m.suspensao.por} em {quando(m.suspensao.em)}. Motivo: {m.suspensao.motivo}
          <div style={{ marginTop: 6 }}>{m.suspensao.avisado_em ? `Responsável avisado em ${quando(m.suspensao.avisado_em)} (${m.suspensao.email}).` : `Responsável não avisado. ${m.suspensao.erro || ''}`}</div>
          {podeGravar && <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" disabled={ocupado} onClick={() => void exec(async () => setE(await api.post<Estado>(`${url}/retomar`)), 'Matrícula retomada.')}>Retomar matrícula</button>
            {!m.suspensao.avisado_em && <button className="btn btn-sm" disabled={ocupado} onClick={() => void exec(async () => setE(await api.post<Estado>(`${url}/suspensao/avisar`)))}>Enviar aviso de novo</button>}
          </div>}
        </Alert>
      )}

      <ol className="stepper" aria-label="Passos da matrícula">
        {TITULOS.map((t, i) => {
          const n = i + 1; const done = efetivada || n < passo; const cur = !efetivada && n === passo;
          return (
            <li key={t}>
              <button type="button" className={`stp${done ? ' done' : ''}${cur ? ' cur' : ''}`} aria-current={cur ? 'step' : undefined} disabled={efetivada || n > m.passo_max || ocupado} onClick={() => void irPara(n)}>
                <span className="bol">{done ? <Check /> : n}</span><span>{t}</span>
              </button>
              {n < 5 && <span className="linha" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>

      <section className="flow-card">
        <div className="flow-head">
          <div className="cap">{efetivada ? 'Concluído' : `Passo ${passo} de 5`}</div>
          <h2>{efetivada ? 'Matrícula efetivada' : TITULOS[passo - 1]}</h2>
          <p>{efetivada ? (m.tipo === 'nova' ? 'A matrícula' : 'A rematrícula') + ' foi concluída com sucesso.' : historias[passo - 1]}</p>
          {!efetivada && m.responsavel_chave && <DebitosResponsavel matriculaId={m.id} responsavel={m.responsavel_chave} />}
        </div>
        <div className="flow-body">{efetivada ? sucesso : corpos[passo - 1]}</div>
        {!efetivada && (
          <div className="flow-foot">
            <button className="btn" disabled={passo === 1 || ocupado} onClick={() => void irPara(passo - 1)}>Voltar</button>
            <span className="dica">{dicas[passo - 1]}</span>
            <button className="btn btn-primary" disabled={bloqueia} onClick={() => void continuar()}>{passo === 5 ? `Efetivar matrícula ${m.ano}` : 'Continuar'}</button>
          </div>
        )}
      </section>
    </>
  );
}
