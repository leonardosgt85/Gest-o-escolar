import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { buscarCep, getPath, maskCep, maskCpf, maskFone, setPath, UFS, useOpcoes } from '../lib/utils';

/* ---------- Breadcrumb (cada nível com link volta para aquele nível) ---------- */
export function Crumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav className="breadcrumb" aria-label="Você está em">
      {items.map((c, i) => (
        <span key={i}>
          {i > 0 && <span className="crumb-sep"> › </span>}
          {c.to ? <Link to={c.to}>{c.label}</Link> : <span aria-current="page">{c.label}</span>}
        </span>
      ))}
    </nav>
  );
}

/* ---------- Modal ---------- */
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  // devolve o foco ao botão que abriu o modal quando ele fecha
  const aberto = useRef<Element | null>(typeof document !== 'undefined' ? document.activeElement : null);
  useEffect(() => () => { const el = aberto.current as HTMLElement | null; if (el && document.contains(el)) el.focus(); }, []);
  const fundo = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // com modais empilhados, o Esc fecha só o de cima
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const todos = document.querySelectorAll('.modal-backdrop');
      if (todos[todos.length - 1] === fundo.current) onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-backdrop" ref={fundo} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-header">
          <span>{title}</span>
          <button onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------- Tabs ---------- */
export function Tabs({ tabs, active, onChange }: { tabs: string[]; active: number; onChange: (i: number) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t, i) => (
        <button key={t} role="tab" aria-selected={i === active} tabIndex={i === active ? 0 : -1} className={`tab${i === active ? ' active' : ''}`} onClick={() => onChange(i)}
          onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const n = (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length; onChange(n); (e.currentTarget.parentElement?.children[n] as HTMLElement)?.focus(); } }}>
          {t}
        </button>
      ))}
    </div>
  );
}

/* ---------- Alert ---------- */
/** O aviso de sucesso que some sozinho flutua, para não empurrar a tela. `fixo` o mantém no lugar. */
export function Alert({ kind = 'error', children, onClose, fixo }: { kind?: 'error' | 'ok' | 'info'; children: ReactNode; onClose?: () => void; fixo?: boolean }) {
  if (!children) return null;
  return (
    <div className={`alert ${kind}${kind === 'ok' && onClose && !fixo ? ' flutua' : ''}`} role="alert">
      {onClose && (
        <button className="linklike" style={{ float: 'right', marginLeft: 14 }} onClick={onClose}>
          fechar
        </button>
      )}
      {children}
    </div>
  );
}

/* ---------- Pagination ---------- */
export function Pagination({ pagina, porPagina, total, onChange }: { pagina: number; porPagina: number; total: number; onChange: (p: number) => void }) {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const inicio = Math.max(1, Math.min(pagina - 2, paginas - 4));
  const nums = Array.from({ length: Math.min(5, paginas) }, (_, i) => inicio + i);
  const de = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const ate = Math.min(total, pagina * porPagina);
  return (
    <div className="pagination">
      <span>
        {de}–{ate} de {total} registro{total === 1 ? '' : 's'}
      </span>
      <div className="pages">
        <button disabled={pagina <= 1} onClick={() => onChange(pagina - 1)}>‹</button>
        {nums.map((n) => (
          <button key={n} className={n === pagina ? 'current' : ''} onClick={() => onChange(n)}>{n}</button>
        ))}
        <button disabled={pagina >= paginas} onClick={() => onChange(pagina + 1)}>›</button>
      </div>
    </div>
  );
}

/* ---------- DataTable ---------- */
export interface Col<T> {
  header: string;
  render: (row: T) => ReactNode;
  width?: string | number;
}
export function DataTable<T>({ cols, rows, rowKey, selectedKey, onSelect, onOpen, clickable, cartoes, loading, empty = 'Nenhum registro encontrado.' }: {
  cols: Col<T>[];
  rows: T[];
  rowKey: (r: T) => string | number;
  selectedKey?: string | number | null;
  onSelect?: (r: T) => void;
  onOpen?: (r: T) => void;
  clickable?: boolean; // linha inteira clicável (cursor de mão)
  cartoes?: boolean; // no celular, cada linha vira um cartão (rótulo: valor)
  loading?: boolean; // enquanto a lista carrega: mostra "Carregando…" em vez de "Nenhum registro"
  empty?: string;
}) {
  return (
    <div className="table-wrap">
      <table className={`data${clickable ? ' clickable' : ''}${cartoes ? ' cartoes' : ''}`}>
        <thead>
          <tr>{cols.map((c) => <th key={c.header} style={{ width: c.width }}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={cols.length} className="empty" role={loading ? 'status' : undefined} aria-busy={loading || undefined}>{loading ? 'Carregando…' : empty}</td></tr>
          )}
          {rows.map((r) => (
            <tr key={rowKey(r)} className={selectedKey === rowKey(r) ? 'selected' : ''} onClick={() => onSelect?.(r)} onDoubleClick={() => onOpen?.(r)}>
              {cols.map((c) => <td key={c.header} data-label={c.header}>{c.render(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Formulário declarativo ---------- */
export interface FieldDef {
  name: string; // caminho com ponto para JSON aninhado (ex.: processo_seletivo.ens_medio.ano)
  label: string;
  type?: 'text' | 'date' | 'select' | 'number' | 'textarea' | 'cpf' | 'cep' | 'fone' | 'email' | 'uf' | 'password';
  options?: string[] | string; // lista fixa ou chave em /api/opcoes
  span?: 1 | 2 | 3 | 4;
  hint?: string;
  hintErro?: boolean; // mostra a dica em vermelho (ex.: CEP não encontrado)
  readOnly?: boolean;
  maxLength?: number;
  placeholder?: string;
  required?: boolean;
}

export type FormState = Record<string, any>;

export function Field({ def, value, onChange, opcoes }: { def: FieldDef; value: any; onChange: (v: any) => void; opcoes: Record<string, string[]> }) {
  const t = def.type || 'text';
  const fid = useId();
  const ehDdd = def.name.split('.').pop() === 'ddd';
  const ehNasc = def.name === 'data_nascimento';
  const lista = t === 'uf' ? UFS : typeof def.options === 'string' ? opcoes[def.options] || [] : def.options || [];
  const v = value ?? '';
  let input: ReactNode;
  if (t === 'select' || t === 'uf') {
    input = (
      <select id={fid} className="input" value={v} disabled={def.readOnly} onChange={(e) => onChange(e.target.value)}>
        <option value="">Selecionar</option>
        {lista.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (t === 'textarea') {
    input = <textarea id={fid} className="input" value={v} readOnly={def.readOnly} onChange={(e) => onChange(e.target.value)} />;
  } else {
    const mask = t === 'cpf' ? maskCpf : t === 'cep' ? maskCep : t === 'fone' ? maskFone : ehDdd ? (s: string) => s.replace(/\D/g, '').slice(0, 2) : null;
    input = (
      <input
        id={fid}
        className="input"
        inputMode={ehDdd ? 'numeric' : undefined}
        min={ehNasc ? '1900-01-01' : undefined}
        max={ehNasc ? new Date().toISOString().slice(0, 10) : undefined}
        type={t === 'date' ? 'date' : t === 'number' ? 'number' : t === 'password' ? 'password' : t === 'email' ? 'email' : 'text'}
        step={t === 'number' ? '0.01' : undefined}
        value={v}
        readOnly={def.readOnly}
        maxLength={def.maxLength}
        placeholder={def.placeholder}
        autoComplete={t === 'password' ? 'new-password' : 'off'}
        onChange={(e) => onChange(mask ? mask(e.target.value) : e.target.value)}
      />
    );
  }
  return (
    <div className={`field span-${def.span || 1}`}>
      <label htmlFor={fid}>{def.label}{def.required ? ' *' : ''}</label>
      {input}
      {def.hint && <div className="hint" role={def.hintErro ? 'alert' : undefined} style={def.hintErro ? { color: 'var(--danger, #b3261e)' } : undefined}>{def.hint}</div>}
    </div>
  );
}

export interface Section {
  title?: string;
  fields: FieldDef[];
}

export function FormSections({ sections, form, setForm, readOnly }: { sections: Section[]; form: FormState; setForm: (f: FormState) => void; readOnly?: boolean }) {
  const opcoes = useOpcoes();
  const [cepErro, setCepErro] = useState<string | null>(null);
  const set = (name: string, v: any) => { if (name === cepErro) setCepErro(null); setForm(setPath(form, name, v)); };

  async function aoSairDoCep(def: FieldDef) {
    // Preenche rua/bairro/cidade/UF a partir do CEP (prefixo = nome do campo sem "cep").
    const prefixo = def.name.slice(0, -3);
    const r = await buscarCep(getPath(form, def.name));
    setCepErro(r === 'nao_encontrado' ? def.name : null);
    if (!r || r === 'nao_encontrado') return;
    let f = form;
    f = setPath(f, `${prefixo}rua`, getPath(f, `${prefixo}rua`) || r.rua);
    f = setPath(f, `${prefixo}bairro`, getPath(f, `${prefixo}bairro`) || r.bairro);
    f = setPath(f, `${prefixo}cidade`, getPath(f, `${prefixo}cidade`) || r.cidade);
    f = setPath(f, `${prefixo}uf`, getPath(f, `${prefixo}uf`) || r.uf);
    setForm(f);
  }

  return (
    <div className="grid">
      {sections.map((s, i) => (
        <FragmentSection key={i} title={s.title}>
          {s.fields.map((def) => (
            <div key={def.name} className={`span-${def.span || 1}`} onBlur={def.type === 'cep' && !readOnly ? () => aoSairDoCep(def) : undefined} style={{ display: 'contents' }}>
              <Field def={{ ...def, readOnly: readOnly || def.readOnly, ...(cepErro === def.name ? { hint: 'CEP não encontrado. Confira o número ou preencha o endereço manualmente.', hintErro: true } : {}) }} value={getPath(form, def.name)} onChange={(v) => set(def.name, v)} opcoes={opcoes} />
            </div>
          ))}
        </FragmentSection>
      ))}
    </div>
  );
}

function FragmentSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <>
      {title && <div className="section-title">{title}</div>}
      {children}
    </>
  );
}

/* ---------- Hook de confirmação simples ---------- */
export function useFlash() {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const { pathname } = useLocation();
  useEffect(() => { setMsg(null); }, [pathname]); // o aviso não acompanha o usuário para outra tela
  useEffect(() => {
    if (msg?.kind === 'ok') {
      const t = setTimeout(() => setMsg(null), Math.max(4000, msg.text.length * 70)); // mensagens longas ficam mais tempo
      return () => clearTimeout(t);
    }
  }, [msg]);
  return { msg, ok: (text: string) => setMsg({ kind: 'ok', text }), info: (text: string) => setMsg({ kind: 'info', text }), erro: (e: unknown) => setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }), clear: () => setMsg(null) };
}

/* ---------- Erro de formulário que some quando o usuário corrige ---------- */
/** Limpa o erro assim que `dep` (os campos do formulário) muda depois de o erro aparecer. */
export function useLimpaErro(erro: unknown, limpar: () => void, dep: unknown) {
  const anterior = useRef(dep);
  useEffect(() => {
    if (anterior.current === dep) return;
    anterior.current = dep;
    if (erro) limpar();
  }, [dep]); // eslint-disable-line react-hooks/exhaustive-deps
}

/* ---------- Aviso ao sair de um formulário com alterações não gravadas ---------- */
/** Compara o formulário com a última versão gravada/carregada. Chame `marcarSalvo(form)` ao carregar e ao gravar. */
export function useSujo(form: unknown) {
  const [base, setBase] = useState<unknown>(form);
  const sujo = useMemo(() => base !== form && JSON.stringify(base) !== JSON.stringify(form), [base, form]);
  return { sujo, marcarSalvo: setBase };
}
/** Protege links do sistema, recarga e fechamento da aba. Para botões, use `sair(() => ...)`. Coloque `dialog` na tela. */
export function useAvisoSaida(sujo: boolean) {
  const nav = useNavigate();
  const { pedir, dialog } = useConfirmar();
  const sair = useCallback(async (seguir: () => void) => {
    if (sujo && !(await pedir({ titulo: 'Alterações não gravadas', texto: 'Há alterações que ainda não foram gravadas. Se sair agora, elas serão perdidas.', confirmar: 'Sair sem gravar', cancelar: 'Continuar editando', perigo: true }))) return;
    seguir();
  }, [sujo, pedir]);
  useEffect(() => {
    if (!sujo) return undefined;
    const antes = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    const clique = (e: MouseEvent) => {
      const a = (e.target as HTMLElement)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download') || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      e.preventDefault(); e.stopPropagation();
      void sair(() => nav(url.pathname + url.search));
    };
    window.addEventListener('beforeunload', antes);
    document.addEventListener('click', clique, true);
    return () => { window.removeEventListener('beforeunload', antes); document.removeEventListener('click', clique, true); };
  }, [sujo, sair, nav]);
  return { sair, dialog };
}

/* ---------- Confirmação (no lugar do window.confirm) ---------- */
interface PedidoConfirmacao { titulo: string; texto: ReactNode; confirmar?: string; cancelar?: string; perigo?: boolean }
export function useConfirmar() {
  const [st, setSt] = useState<(PedidoConfirmacao & { resolve: (v: boolean) => void }) | null>(null);
  const pedir = useCallback((o: PedidoConfirmacao) => new Promise<boolean>((resolve) => setSt({ ...o, resolve })), []);
  const fechar = (v: boolean) => { st?.resolve(v); setSt(null); };
  const dialog = st && (
    <Modal title={st.titulo} onClose={() => fechar(false)}
      footer={<><button className="btn" autoFocus onClick={() => fechar(false)}>{st.cancelar || 'Cancelar'}</button><button className={`btn ${st.perigo ? 'btn-danger' : 'btn-primary'}`} onClick={() => fechar(true)}>{st.confirmar || 'Confirmar'}</button></>}>
      <div style={{ lineHeight: 1.5 }}>{st.texto}</div>
    </Modal>
  );
  return { pedir, dialog };
}
