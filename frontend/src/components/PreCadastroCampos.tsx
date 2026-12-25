import { useRef, useState } from 'react';
import { Field, type FieldDef } from './ui';
import { buscarCep } from '../lib/utils';

export type Grupo = Record<string, string>;
export interface DadosPre { aluno: Grupo; endereco: Grupo; resp: Grupo; outro: Grupo; serie: string; turno: string }
export interface TurmaPre { serie: string; turno: string; valor_parcela: number }
type Opcoes = Record<string, string[]>;
type Mudar = (d: DadosPre) => void;

const ALUNO: FieldDef[] = [
  { name: 'nome_completo', label: 'Nome completo do aluno', span: 4, required: true, maxLength: 150 },
  { name: 'data_nascimento', label: 'Data de nascimento', type: 'date', required: true },
  { name: 'sexo', label: 'Sexo', type: 'select', options: 'sexo', required: true },
  { name: 'cpf', label: 'CPF do aluno', type: 'cpf', hint: 'Se já tiver' },
  { name: 'rg', label: 'RG do aluno', maxLength: 30, hint: 'Se já tiver' },
  { name: 'naturalidade', label: 'Cidade onde nasceu', span: 2, required: true, maxLength: 100 },
  { name: 'naturalidade_uf', label: 'UF', type: 'uf' },
  { name: 'nacionalidade', label: 'Nacionalidade', placeholder: 'Brasileira', maxLength: 60 },
  { name: 'certidao_matricula', label: 'Número da certidão de nascimento', span: 2, maxLength: 40, hint: 'Os 32 números no alto da certidão' },
  { name: 'escola_origem', label: 'Escola onde estuda hoje', span: 2, maxLength: 150 },
  { name: 'cor_raca', label: 'Cor/raça', type: 'select', options: 'cor_raca', hint: 'Opcional' },
  { name: 'necessidades_especiais', label: 'Necessidade especial', type: 'select', options: 'necessidades_especiais', hint: 'Opcional' },
  { name: 'necessidades_especiais_complemento', label: 'Conte mais, se quiser', span: 2, maxLength: 255 },
];
const PESSOA: FieldDef[] = [
  { name: 'nome', label: 'Nome completo', span: 2, required: true, maxLength: 150 },
  { name: 'cpf', label: 'CPF', type: 'cpf', required: true },
  { name: 'rg', label: 'RG', maxLength: 30 },
  { name: 'rg_orgao_emissor', label: 'Órgão emissor', placeholder: 'SSP/MT', maxLength: 30 },
  { name: 'data_nascimento', label: 'Data de nascimento', type: 'date' },
  { name: 'estado_civil', label: 'Estado civil', type: 'select', options: 'estado_civil' },
  { name: 'profissao', label: 'Profissão', maxLength: 100 },
  { name: 'email', label: 'E-mail', type: 'email', span: 2, required: true, maxLength: 150 },
  { name: 'ddd', label: 'DDD', required: true },
  { name: 'celular', label: 'Celular', type: 'fone', required: true },
];
const ENDERECO: FieldDef[] = [
  { name: 'cep', label: 'CEP', type: 'cep', required: true, hint: 'Preenche o endereço' },
  { name: 'rua', label: 'Rua', span: 2, required: true, maxLength: 150 },
  { name: 'numero', label: 'Número', required: true, maxLength: 20 },
  { name: 'complemento', label: 'Complemento', maxLength: 100 },
  { name: 'bairro', label: 'Bairro', required: true, maxLength: 100 },
  { name: 'cidade', label: 'Cidade', required: true, maxLength: 100 },
  { name: 'uf', label: 'UF', type: 'uf', required: true },
];

function Campos({ defs, valor, onChange, opcoes, travado }: { defs: FieldDef[]; valor: Grupo; onChange: (g: Grupo) => void; opcoes: Opcoes; travado?: boolean }) {
  return <div className="grid pre-grid">{defs.map((f) => <Field key={f.name} def={{ ...f, readOnly: travado }} opcoes={opcoes} value={valor[f.name]} onChange={(v) => onChange({ ...valor, [f.name]: String(v ?? '') })} />)}</div>;
}
interface P { d: DadosPre; onChange: Mudar; opcoes: Opcoes; travado?: boolean }

export const CamposAluno = ({ d, onChange, ...r }: P) => <Campos defs={ALUNO} valor={d.aluno} onChange={(aluno) => onChange({ ...d, aluno })} {...r} />;

export function CamposResponsavel({ d, quem, escola, onChange, opcoes, travado }: P & { quem: 'resp' | 'outro'; escola?: boolean }) {
  const usados = quem === 'outro' ? [d.resp.papel] : [];
  const papel: FieldDef = { name: 'papel', label: quem === 'resp' && !escola ? 'Você é' : 'Parentesco', type: 'select', required: quem === 'resp' || !!d.outro.nome, options: (opcoes.papel || []).filter((x) => !usados.includes(x)) };
  // do segundo responsável só o papel e o nome são necessários
  const defs = quem === 'resp' ? PESSOA : PESSOA.map((f) => ({ ...f, required: f.name === 'nome' && (!escola || !!d.outro.papel) }));
  return <Campos defs={[papel, ...defs]} valor={d[quem]} onChange={(g) => onChange({ ...d, [quem]: g })} opcoes={opcoes} travado={travado} />;
}

export function CamposEndereco({ d, onChange, opcoes, travado }: P) {
  const [aviso, setAviso] = useState('');
  const atual = useRef(d); atual.current = d; // o que foi digitado enquanto o CEP era consultado não se perde
  async function mudar(e: Grupo) {
    onChange({ ...d, endereco: e });
    if (e.cep === d.endereco.cep || e.cep.replace(/\D/g, '').length !== 8) return;
    setAviso('');
    const r = await buscarCep(e.cep);
    if (r === 'nao_encontrado') setAviso('CEP não encontrado. Confira o número ou digite o endereço.');
    else if (r) onChange({ ...atual.current, endereco: { ...atual.current.endereco, ...Object.fromEntries(Object.entries(r).filter(([k, v]) => k in e && v).map(([k, v]) => [k, String(v)])) } });
  }
  return <><Campos defs={ENDERECO} valor={d.endereco} onChange={(e) => void mudar(e)} opcoes={opcoes} travado={travado} />{aviso && <p className="hint" role="alert">{aviso}</p>}</>;
}

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export function CamposTurma({ d, onChange, turmas, travado, cupom }: { cupom?: { codigo: string; percentual: number } | null; d: DadosPre; onChange: Mudar; turmas: TurmaPre[]; travado?: boolean }) {
  const series = [...new Set(turmas.map((t) => t.serie))];
  const turnos = turmas.filter((t) => t.serie === d.serie);
  const t = turnos.find((x) => x.turno === d.turno);
  return (
    <>
      <div className="grid pre-grid">
        <Field def={{ name: 'serie', label: 'Série', type: 'select', required: true, span: 2, options: series, readOnly: travado }} opcoes={{}} value={d.serie} onChange={(v) => { const ts = turmas.filter((x) => x.serie === v); onChange({ ...d, serie: v, turno: ts.length === 1 ? ts[0].turno : ts.some((x) => x.turno === d.turno) ? d.turno : '' }); }} />
        <Field def={{ name: 'turno', label: 'Turno', type: 'select', required: true, span: 2, options: turnos.map((x) => x.turno), readOnly: travado }} opcoes={{}} value={d.turno} onChange={(v) => onChange({ ...d, turno: v })} />
      </div>
      {t && <p className="hint">Parcela: {cupom ? <><s>{reais(t.valor_parcela)}</s> <b>{reais(Math.round(t.valor_parcela * (1 - cupom.percentual / 100) * 100) / 100)}</b> com o cupom {cupom.codigo}</> : <b>{reais(t.valor_parcela)}</b>}. A vaga e as condições são confirmadas pela escola.</p>}
    </>
  );
}
