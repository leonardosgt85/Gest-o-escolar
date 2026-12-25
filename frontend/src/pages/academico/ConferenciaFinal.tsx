import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import Icon from '../../components/Icon';
import type { FichaMedica } from '../../components/FichaMedicaForm';
import type { DadosCobranca } from '../../components/Cobrancas';
import { Alert, Modal } from '../../components/ui';
import { NOMES_DOC, STATUS_ASSINATURA, TIPOS, brl, quando, valorFinal, type Estado } from '../../lib/matriculas';
import { fmtData } from '../../lib/utils';

interface Pessoa { rotulo: string; nome: string; cpf: string | null; email: string | null; celular: string | null; endereco: string | null }
interface Dados { aluno: Record<'nome' | 'nascimento' | 'cpf' | 'rg' | 'sexo' | 'naturalidade' | 'escola_origem' | 'endereco', string | null>; contratante: Pessoa | null; outros: Pessoa[]; email_pronto: boolean }
interface AnoHist { id: number; serie: string; ano: number; escola: string; resultado: string | null; disciplinas: { nome: string; nota: string; ch: string }[] }

const Linhas = ({ itens }: { itens: [string, ReactNode][] }) => <div className="cf-linhas">{itens.map(([k, v]) => <div key={k}><span>{k}</span><b>{v || '—'}</b></div>)}</div>;
const pessoa = (p: Pessoa): [string, ReactNode][] => [['Nome', p.nome], ['CPF', p.cpf], ['E-mail', p.email], ['Celular', p.celular], ['Endereço', p.endereco]];

export function respostas(f: FichaMedica): [string, ReactNode][] {
  const d = f.dados || {};
  const linhas: [string, ReactNode][] = [['Tipo sanguíneo', d.tipo_sanguineo as string], ['Unidade de saúde', d.ubs as string]];
  for (const i of f.itens) {
    if (i.dep && d[i.dep] !== 'sim') continue;
    const v = d[i.k];
    const nome = (c: unknown) => (i.op || []).find(([k]) => k === c)?.[1] || String(c);
    const base = i.tipo === 'sn' ? (v === 'sim' ? 'Sim' : v === 'nao' ? 'Não' : '') : Array.isArray(v) ? v.map(nome).join(', ') : v ? nome(v) : '';
    linhas.push([i.t, [base, d[`${i.k}_txt`], d[`${i.k}_txt2`]].filter(Boolean).join(' · ')]);
  }
  if (d.observacoes) linhas.push(['Observações', d.observacoes as string]);
  return linhas;
}

/** Conferência final: os 5 passos com todos os dados, e só então efetivar ou suspender. */
export default function ConferenciaFinal({ e, pendencias, onFechar, onEstado, onEfetivada }: { e: Estado; pendencias: string[]; onFechar: () => void; onEstado: (e: Estado) => void; onEfetivada: (e: Estado) => void }) {
  const m = e.matricula;
  const url = `/matriculas/${m.id}`;
  const [d, setD] = useState<Dados | null>(null);
  const [anos, setAnos] = useState<AnoHist[]>([]);
  const [cob, setCob] = useState<DadosCobranca | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [suspendendo, setSuspendendo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const histOk = e.historico.ok && !e.historico.pendente;
  const ok = [true, !!m.responsavel_chave, e.checks.docs_entregues === e.checks.docs_total && e.checks.ficha && histOk, e.checks.assinado, e.checks.parcela];
  const [abertos, setAbertos] = useState<boolean[]>(ok.map((x, i) => !x || (i === 0 && e.eventos.some((y) => y.tipo === 'pre_cadastro')))); // o que tem pendência, ou o cadastro feito pela família, já vem aberto
  useEffect(() => {
    Promise.all([
      api.get<Dados>(`${url}/conferencia`).then(setD),
      api.get<{ anos: AnoHist[] }>(`/historico/aluno/${e.aluno.id}`).then((r) => setAnos(r.anos)),
      api.get<DadosCobranca>(`${url}/cobrancas`).then(setCob),
    ]).catch((er) => setErro(er instanceof Error ? er.message : 'Não foi possível carregar tudo. Feche e abra de novo.'));
  }, [url, e.aluno.id]);

  async function enviar(fn: () => Promise<void>) {
    setErro(''); setOcupado(true);
    try { await fn(); } catch (er) { setErro(er instanceof Error ? er.message : 'Não foi possível concluir.'); } finally { setOcupado(false); }
  }
  const efetivar = () => enviar(async () => onEfetivada(await api.post<Estado>(`${url}/efetivar`)));
  const suspender = () => enviar(async () => { onEstado(await api.post<Estado>(`${url}/suspender`, { motivo })); onFechar(); });

  const ver = (id: number) => <a className="btn btn-sm" href={`/api${url}/documentos/${id}/download`} target="_blank" rel="noreferrer">Abrir</a>;
  const assinado = (chave: string) => [...e.documentos].reverse().find((x) => x.chave === chave && x.versao.startsWith('assinado'));
  const doc = (nome: string, situacao: ReactNode, id?: number) => <div key={nome} className="cf-doc"><span><b>{nome}</b><small>{situacao}</small></span>{id ? ver(id) : null}</div>;
  const p1 = cob?.parcelas[0];
  const daFamilia = e.eventos.some((x) => x.tipo === 'pre_cadastro');

  const passos: { t: string; resumo: string; corpo: ReactNode }[] = [
    { t: 'Pré-matrícula', resumo: `${m.serie || '—'} · ${m.turno || '—'}${daFamilia ? ' · cadastro feito pela família' : ''}`, corpo: <>
      {daFamilia && <Alert kind="info"><b>Cadastro preenchido pela família.</b> Compare com a certidão e o documento do responsável. <Link to={`/academico/alunos/${e.aluno.id}`}>Abrir o cadastro</Link></Alert>}
      <Linhas itens={[['Tipo', TIPOS[m.tipo] || m.tipo], ['Ano letivo', m.ano], ['Série', m.serie], ['Turno', m.turno], ['Como a família confirmou', m.origem]]} />
      <h4>Aluno</h4>
      {d && <Linhas itens={[['Nome', d.aluno.nome], ['Nascimento', d.aluno.nascimento ? fmtData(d.aluno.nascimento) : null], ['CPF', d.aluno.cpf], ['RG', d.aluno.rg], ['Sexo', d.aluno.sexo], ['Naturalidade', d.aluno.naturalidade], ['Escola de origem', d.aluno.escola_origem], ['Endereço', d.aluno.endereco]]} />}
    </> },
    { t: 'Responsável e condições', resumo: d?.contratante?.nome || '', corpo: <>
      {d?.contratante && <><h4>Contratante ({d.contratante.rotulo})</h4><Linhas itens={pessoa(d.contratante)} /></>}
      <h4>Condições</h4>
      <Linhas itens={[['Parcelas', m.parcelas], ['Vencimento', m.dia_vencimento ? `Todo dia ${m.dia_vencimento}` : null], ['Valor da tabela', brl(m.valor_parcela)], ['Desconto', m.desconto_percentual ? `${m.desconto_percentual}%${m.desconto_motivo ? ` (${m.desconto_motivo})` : ''}` : 'Sem desconto'], ['Valor da parcela', brl(valorFinal(m))]]} />
      {d?.outros.map((p) => <div key={p.rotulo}><h4>{p.rotulo}</h4><Linhas itens={pessoa(p)} /></div>)}
    </> },
    { t: 'Documentos', resumo: `${e.checks.docs_entregues} de ${e.checks.docs_total}${e.checks.ficha ? '' : ' · falta a ficha médica'}${histOk ? '' : e.historico.pendente ? ' · histórico pendente' : ' · falta reconferir o histórico'}`, corpo: <>
      {e.docs_aluno.map((x) => doc(x.rotulo, x.dispensa ? `Dispensado por ${x.dispensa.por}: ${x.dispensa.motivo}` : x.arquivo ? `${x.arquivo.de_ano ? `Aproveitado de ${x.arquivo.de_ano}, enviado` : 'Enviado'} em ${quando(x.arquivo.enviado_em)}` : x.ok ? 'Entregue' : 'Pendente', x.arquivo?.id))}
      <h4>Histórico escolar</h4>
      <p className="cf-txt">{e.historico.pendente ? 'Pendente: nenhum ano registrado. Não impede efetivar.' : e.historico.reconferencia ? `Reconferido por ${e.historico.reconferencia.por} em ${quando(e.historico.reconferencia.em)}.` : e.historico.exige ? 'Falta reconferir.' : e.docs_aluno.some((x) => x.chave === 'historico' && x.arquivo?.de_ano) ? 'O documento já era da escola: não precisa reconferir.' : 'Sem histórico anexado nesta matrícula.'}</p>
      {anos.map((a) => <details key={a.id} className="cf-ano"><summary>{a.serie} · {a.ano} · {a.escola}{a.resultado ? ` · ${a.resultado}` : ''}</summary><Linhas itens={a.disciplinas.map((x) => [x.nome, `${x.nota || '—'}${x.ch ? ` · ${x.ch}h` : ''}`])} /></details>)}
      <h4>Ficha médica</h4>
      {e.ficha_medica.dados ? <Linhas itens={respostas(e.ficha_medica)} /> : <p className="cf-txt">Pendente.</p>}
    </> },
    { t: 'Assinatura', resumo: e.checks.assinado ? (m.assinatura_modo === 'manual' ? 'Manual, conferida' : 'Assinados no Autentique') : 'Falta concluir', corpo: <>
      {['contrato', 'termo1', 'termo2'].map((c) => {
        const a = e.assinaturas.find((x) => x.chave === c);
        const s = a?.assinado_em ? `Assinado por ${a.signatario_nome || 'responsável'} em ${quando(a.assinado_em)}` : a ? STATUS_ASSINATURA[a.status]?.label || a.status : m.assinatura_modo === 'manual' && e.anexos[c] ? 'Digitalização anexada' : 'Pendente';
        return doc(NOMES_DOC[c] || c, s, assinado(c)?.id);
      })}
    </> },
    { t: 'Pagamento', resumo: e.checks.parcela_provisoria ? (e.checks.parcela ? 'Provisória, pelo comprovante' : 'Verificar o comprovante presencialmente') : e.checks.parcela ? '1ª parcela paga' : 'Falta a 1ª parcela', corpo: <>
      <Linhas itens={[['1ª parcela', e.checks.parcela_provisoria ? `Baixa provisória. Prazo da Kedu: ${fmtData(e.checks.parcela_provisoria.prazo)}` : e.checks.parcela ? `Confirmada em ${quando(m.parcela1_confirmada_em)}` : 'Não confirmada'], ...(p1 ? [['Valor', brl(p1.valor)], ['Vencimento', fmtData(p1.vencimento)], ['Forma', p1.comprovante && p1.status !== 'PAID' ? <a href={`/api${url}/cobrancas/comprovantes/${p1.comprovante.id}/arquivo`} target="_blank" rel="noreferrer">Boleto pago em {fmtData(p1.comprovante.data)}: abrir comprovante</a> : p1.recebimento ? `Recebida na escola em ${fmtData(p1.recebimento.data)}${p1.recebimento.validada_em ? ' (validada na Kedu)' : ' (ainda sem validação da Kedu)'}` : p1.forma]] as [string, ReactNode][] : []), ['Cobranças na Kedu', cob?.parcelas.length ? `${cob.parcelas.length} parcelas, ${cob.parcelas.filter((x) => x.status === 'PAID' || x.recebimento).length} paga(s)` : 'Não geradas']]} />
    </> },
  ];

  if (suspendendo) return (
    <Modal title={`Suspender matrícula ${m.ano}`} onClose={() => !ocupado && setSuspendendo(false)}
      footer={<><button className="btn" disabled={ocupado} onClick={() => setSuspendendo(false)}>Voltar</button><button className="btn btn-red" form="form-suspender" type="submit" disabled={ocupado || motivo.trim().length < 10}>{ocupado ? 'Suspendendo…' : 'Suspender e avisar'}</button></>}>
      <form id="form-suspender" onSubmit={(ev) => { ev.preventDefault(); if (!ocupado) void suspender(); }}>
        {erro && <Alert>{erro}</Alert>}
        <div className="field">
          <label htmlFor="cf-motivo">Motivo da suspensão</label>
          <textarea id="cf-motivo" className="input" rows={4} autoFocus maxLength={1000} value={motivo} onChange={(ev) => setMotivo(ev.target.value)} />
          <div className="hint">O responsável vai ler este texto no e-mail. Mínimo de 10 letras.</div>
        </div>
        {d && (!d.contratante?.email ? <Alert kind="info">O responsável está sem e-mail no cadastro. A matrícula será suspensa, mas ele não será avisado.</Alert>
          : !d.email_pronto ? <Alert kind="info">O envio de e-mail não está configurado no sistema. A matrícula será suspensa, mas o responsável não será avisado.</Alert>
            : <p className="cf-txt">O aviso vai para <b>{d.contratante.nome}</b> ({d.contratante.email}).</p>)}
      </form>
    </Modal>
  );

  const todos = abertos.every(Boolean);
  return (
    <Modal wide title={`Conferência final: ${e.aluno.nome}`} onClose={() => !ocupado && onFechar()}
      footer={<div className="cf-rodape"><button className="btn btn-danger" disabled={ocupado || !!m.suspensao} onClick={() => { setErro(''); setSuspendendo(true); }}>Suspender</button><span /><button className="btn" disabled={ocupado} onClick={onFechar}>Voltar</button><button className="btn btn-primary" disabled={ocupado || !d || !e.checks.pode_efetivar} onClick={() => void efetivar()}><Icon name="check" size={15} /> {ocupado ? 'Efetivando…' : 'Confirmar efetivação'}</button></div>}>
      {erro && <Alert>{erro}</Alert>}
      {pendencias.length > 0 && <Alert><b>Ainda não dá para efetivar.</b> Falta: {pendencias.join(', ')}.</Alert>}
      <div className="cf-topo"><span className="cf-txt">Abra cada passo e confira antes de confirmar.</span><button className="lk" onClick={() => setAbertos(ok.map(() => !todos))}>{todos ? 'Fechar todos' : 'Abrir todos'}</button></div>
      {passos.map((p, i) => (
        <section key={p.t} className="cf-passo">
          <button type="button" className="cf-cab" aria-expanded={abertos[i]} aria-controls={`cf-${i}`} onClick={() => setAbertos(abertos.map((x, j) => (j === i ? !x : x)))}>
            <span className={`cf-bola${ok[i] ? ' ok' : ''}`} aria-hidden="true">{ok[i] ? <Icon name="check" size={12} /> : i + 1}</span>
            <span className="cf-tit"><b>{p.t}</b><small>{p.resumo}</small></span>
            <span className={`cf-seta${abertos[i] ? ' aberta' : ''}`} aria-hidden="true"><Icon name="chevronDown" size={16} /></span>
          </button>
          {abertos[i] && <div id={`cf-${i}`} className="cf-corpo">{p.corpo}</div>}
        </section>
      ))}
    </Modal>
  );
}
