import { useMemo, useState } from 'react';
import './fichaMedica.css';

// Ficha de informações médicas: o mesmo formulário na secretaria (matrícula) e no link da família (rematrícula).
// As perguntas vêm do servidor (services/fichaMedica.js).
export interface FichaItem { k: string; n?: number; t: string; tipo: 'sn' | 'um' | 'varios'; op?: [string, string][]; txt?: string; txt2?: string; txtQuando?: string; txtSemNenhuma?: boolean; exclusivo?: string; dep?: string; obrig?: boolean }
export interface FichaMedica {
  itens: FichaItem[]; sangue: string[];
  dados: Record<string, unknown> | null;
  anterior: { ano: number; dados: Record<string, unknown> } | null;
  cadastro: { tipo_sanguineo: string | null };
}
type Dados = Record<string, unknown>;

const semMeta = (d: Dados | null | undefined): Dados => Object.fromEntries(Object.entries(d || {}).filter(([k]) => !k.startsWith('_')));
const ativo = (i: FichaItem, d: Dados) => !i.dep || d[i.dep] === 'sim';
const comTexto = (i: FichaItem, v: unknown) => (i.tipo === 'sn' ? v === 'sim' : i.tipo === 'um' ? v === i.txtQuando : Array.isArray(v) && v.length > 0 && !(i.txtSemNenhuma && v.includes(i.exclusivo)));
const respondido = (i: FichaItem, v: unknown) => (i.tipo === 'varios' ? Array.isArray(v) && v.length > 0 : !!v);

export default function FichaMedicaForm({ ficha, onSalvar, ocupado, bloqueado, textoBotao = 'Salvar ficha médica' }: {
  ficha: FichaMedica; onSalvar: (dados: Dados) => Promise<void> | void; ocupado?: boolean; bloqueado?: boolean; textoBotao?: string;
}) {
  const inicial = useMemo<Dados>(() => {
    if (ficha.dados) return semMeta(ficha.dados);
    if (ficha.anterior) return semMeta(ficha.anterior.dados);
    return { tipo_sanguineo: ficha.cadastro.tipo_sanguineo && ficha.sangue.includes(ficha.cadastro.tipo_sanguineo) ? ficha.cadastro.tipo_sanguineo : '' };
  }, [ficha]);
  const [d, setD] = useState<Dados>(inicial);
  const [tentou, setTentou] = useState(false);
  const set = (k: string, v: unknown) => setD((x) => ({ ...x, [k]: v }));
  const faltam = ficha.itens.filter((i) => i.obrig && ativo(i, d) && !respondido(i, d[i.k]));
  const dis = !!(ocupado || bloqueado);

  const alternar = (i: FichaItem, c: string) => {
    const atual = Array.isArray(d[i.k]) ? (d[i.k] as string[]) : [];
    let novo = atual.includes(c) ? atual.filter((x) => x !== c) : [...atual, c];
    if (i.exclusivo) novo = c === i.exclusivo && novo.includes(c) ? [c] : novo.filter((x) => x !== i.exclusivo);
    set(i.k, novo);
  };

  const campoTexto = (k: string, rotulo: string) => (
    <label className="fm-txt"><span>{rotulo}</span>
      <input value={String(d[k] ?? '')} maxLength={200} disabled={dis} onChange={(e) => set(k, e.target.value)} />
    </label>
  );

  return (
    <form className="fm" onSubmit={(e) => { e.preventDefault(); setTentou(true); if (!faltam.length) void onSalvar(d); }}>
      {!ficha.dados && ficha.anterior && <div className="fm-aviso">Preenchida com as respostas de {ficha.anterior.ano}. Confira cada item e salve.</div>}
      <div className="fm-topo">
        <label className="fm-txt fm-grow"><span>Unidade Básica de Saúde mais próxima</span>
          <input value={String(d.ubs ?? '')} maxLength={150} disabled={dis} onChange={(e) => set('ubs', e.target.value)} />
        </label>
        <label className="fm-txt"><span>Tipo sanguíneo</span>
          <select value={String(d.tipo_sanguineo ?? '')} disabled={dis} onChange={(e) => set('tipo_sanguineo', e.target.value)}>
            <option value="">—</option>{ficha.sangue.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </div>

      {ficha.itens.filter((i) => ativo(i, d)).map((i) => {
        const v = d[i.k];
        const erro = tentou && i.obrig && !respondido(i, v);
        return (
          <fieldset key={i.k} className={`fm-item${i.dep ? ' dep' : ''}${erro ? ' erro' : ''}`}>
            <legend>{i.n ? <b>{i.n}.</b> : null} {i.t}{i.tipo === 'varios' && !i.obrig ? <small> (marque se houver)</small> : null}{i.tipo === 'varios' && i.obrig ? <small> (marque ao menos uma)</small> : null}</legend>
            <div className="fm-ops" role={i.tipo === 'varios' ? 'group' : 'radiogroup'}>
              {(i.tipo === 'sn' ? ([['sim', 'Sim'], ['nao', 'Não']] as [string, string][]) : i.op || []).map(([c, rot]) => {
                const on = i.tipo === 'varios' ? Array.isArray(v) && v.includes(c) : v === c;
                return (
                  <button key={c} type="button" className={`fm-op${on ? ' on' : ''}`} disabled={dis}
                    role={i.tipo === 'varios' ? undefined : 'radio'} aria-checked={i.tipo === 'varios' ? undefined : on} aria-pressed={i.tipo === 'varios' ? on : undefined}
                    onClick={() => (i.tipo === 'varios' ? alternar(i, c) : set(i.k, on ? null : c))}>{rot}</button>
                );
              })}
            </div>
            {i.txt && comTexto(i, v) && campoTexto(`${i.k}_txt`, i.txt)}
            {i.txt2 && comTexto(i, v) && campoTexto(`${i.k}_txt2`, i.txt2)}
            {erro && <small className="fm-msg">Responda este item.</small>}
          </fieldset>
        );
      })}

      <label className="fm-txt"><span>Outras observações</span>
        <textarea rows={3} maxLength={1000} value={String(d.observacoes ?? '')} disabled={dis} onChange={(e) => set('observacoes', e.target.value)} />
      </label>
      {tentou && faltam.length > 0 && <div className="fm-erro" role="alert">{faltam.length === 1 ? 'Falta 1 resposta' : `Faltam ${faltam.length} respostas`}: {faltam.map((i) => (i.n ? `pergunta ${i.n} (${i.t})` : i.t)).join('; ')}.</div>}
      <button className="fm-salvar" disabled={dis}>{ocupado ? 'Salvando…' : textoBotao}</button>
    </form>
  );
}
