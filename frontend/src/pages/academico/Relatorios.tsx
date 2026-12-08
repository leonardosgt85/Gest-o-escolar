import { Link } from 'react-router-dom';
import Icon from '../../components/Icon';
import { useAuth } from '../../auth';
import { Crumbs } from '../../components/ui';

// Hub dos relatórios acadêmicos: um card por relatório. Novos relatórios entram nesta lista.
const RELATORIOS = [
  { to: '/academico/relatorios/aluno', titulo: 'Relatório do aluno', descricao: 'Escolha o aluno e veja a vida escolar completa: matrícula, notas, frequência, material e uniformes, documentos e responsáveis, com PDF de cada bloco.', icone: 'alunos' as const, perm: 'academico.alunos' },
  { to: '/academico/relatorios/documentos', titulo: 'Documentos do aluno', descricao: 'Documentos gerados automaticamente com os dados de cada aluno, a partir de modelos da escola.', icone: 'fileDown' as const, perm: 'academico.alunos' },
  { to: '/academico/relatorios/carga-horaria', titulo: 'Carga horária', descricao: 'Meta da matriz × aulas previstas pelo calendário × aulas dadas no diário, por turma e disciplina, com situação e PDF.', icone: 'relatorios' as const, perm: 'academico.diario' },
  { to: '/academico/relatorios/diario-mensal', titulo: 'Diário de classe mensal', descricao: 'Chamada do mês, notas do bimestre e conteúdo ministrado, por turma e disciplina, em PDF para imprimir.', icone: 'diario' as const, perm: 'academico.diario' },
];

export default function Relatorios() {
  const { can } = useAuth();
  return (
    <>
      <div className="page-title">
        <div>
          <Crumbs items={[{ label: 'Secretaria', to: '/secretaria' }, { label: 'Relatórios' }]} />
          <h1>Relatórios</h1>
        </div>
      </div>
      <div className="module-cards">
        {RELATORIOS.filter((r) => can(r.perm, 1)).map((r) => (
          <Link key={r.to} to={r.to} className="module-card">
            <span className="module-card-icon"><Icon name={r.icone} size={22} /></span>
            <h3>{r.titulo}</h3>
            <p>{r.descricao}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
