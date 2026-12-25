import { useEffect, useState } from 'react';
import './professores.css';

export interface Professor { id: number; nome: string; disciplinas: number[] }
export interface TurmaQuadro { id: number; serie: string; nome: string; turno: string; horario: boolean; grade: boolean; disciplinas: number[] }
export interface Vinculo { turma_id: number; disciplina_id: number; usuario_id: number; nome: string; inativo: boolean }
/** Quem dá aula em cada turma do ano. As telas de disciplina e de turma leem e gravam este mesmo quadro. */
export interface Quadro { ano: number; disciplinas: { id: number; nome: string; sigla: string | null; ativo: boolean }[]; professores: Professor[]; vinculos: Vinculo[]; choques: string[]; matriz_anterior: number | null; turmas: TurmaQuadro[] }
export interface LinhaProfessor { turma_id: number; disciplina_id: number; rotulo: string; detalhe?: string }

export const nomeTurma = (t: { serie: string; nome: string }) => `${t.serie} ${t.nome}`;
export const chaveLinha = (l: { turma_id: number; disciplina_id: number }) => `${l.turma_id}-${l.disciplina_id}`;
export const professorDe = (q: Quadro, turmaId: number, disciplinaId: number) => q.vinculos.find((v) => v.turma_id === turmaId && v.disciplina_id === disciplinaId);
/** Um valor por linha: o professor escolhido, ou vazio. */
export type Escolhas = Record<string, number | null>;
export const escolhasDe = (q: Quadro, linhas: LinhaProfessor[]): Escolhas => Object.fromEntries(linhas.map((l) => [chaveLinha(l), professorDe(q, l.turma_id, l.disciplina_id)?.usuario_id ?? null]));

function Opcoes({ professores, disciplinaId }: { professores: Professor[]; disciplinaId?: number }) {
  const daDisciplina = disciplinaId ? professores.filter((p) => p.disciplinas.includes(disciplinaId)) : professores;
  const outros = disciplinaId ? professores.filter((p) => !p.disciplinas.includes(disciplinaId)) : [];
  const lista = (l: Professor[]) => l.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>);
  if (!daDisciplina.length || !outros.length) return <>{lista([...daDisciplina, ...outros])}</>;
  return <><optgroup label="Lecionam esta disciplina">{lista(daDisciplina)}</optgroup><optgroup label="Outros professores">{lista(outros)}</optgroup></>;
}

/** Uma linha por turma (ou por disciplina), com um professor em cada. */
export default function EscolhaProfessores({ quadro, linhas, valor, onChange, travado, todas }: { quadro: Quadro; linhas: LinhaProfessor[]; valor: Escolhas; onChange: (v: Escolhas) => void; travado?: boolean; todas: string }) {
  const [um, setUm] = useState('');
  useEffect(() => { setUm(''); }, [linhas.length]);
  const mesma = new Set(linhas.map((l) => l.disciplina_id)).size === 1 ? linhas[0]?.disciplina_id : undefined;
  return (
    <>
      {!travado && linhas.length > 1 && (
        <div className="prof-todas">
          <label htmlFor="prof-um">{todas}</label>
          <select id="prof-um" className="input" value={um} onChange={(e) => { setUm(e.target.value); if (e.target.value) onChange(Object.fromEntries(linhas.map((l) => [chaveLinha(l), Number(e.target.value)]))); }}>
            <option value="">Escolher…</option><Opcoes professores={quadro.professores} disciplinaId={mesma} />
          </select>
        </div>
      )}
      <ul className="prof-lista">
        {linhas.map((l) => {
          const k = chaveLinha(l); const v = valor[k]; const atual = professorDe(quadro, l.turma_id, l.disciplina_id);
          return (
            <li key={k}>
              <span><b>{l.rotulo}</b>{l.detalhe && <small className="muted">{l.detalhe}</small>}</span>
              <select className={`input${v ? '' : ' vazio'}`} aria-label={`Professor de ${l.rotulo}`} disabled={travado} value={v ?? ''} onChange={(e) => { setUm(''); onChange({ ...valor, [k]: e.target.value ? Number(e.target.value) : null }); }}>
                <option value="">Sem professor</option>
                {atual?.inativo && <option value={atual.usuario_id}>{atual.nome} (inativo)</option>}
                <Opcoes professores={quadro.professores} disciplinaId={l.disciplina_id} />
              </select>
            </li>
          );
        })}
      </ul>
    </>
  );
}
/** Só o que mudou, no formato do servidor. */
export const alteradas = (q: Quadro, linhas: LinhaProfessor[], valor: Escolhas) => { const antes = escolhasDe(q, linhas); return linhas.filter((l) => antes[chaveLinha(l)] !== valor[chaveLinha(l)]).map((l) => ({ turma_id: l.turma_id, disciplina_id: l.disciplina_id, usuario_id: valor[chaveLinha(l)] })); };
