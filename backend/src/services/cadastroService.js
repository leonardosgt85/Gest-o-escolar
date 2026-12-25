// Regras do cadastro de aluno e de pessoa (responsável), usadas pela secretaria e pelo pré-cadastro da família.
import { db } from '../db.js';
import { ALUNO_CAMPOS, ALUNO_DATAS, ALUNO_JSON, OPCOES, PESSOA_CAMPOS, PESSOA_DATAS, PESSOA_JSON } from '../fields.js';
import { HttpError, cpfValido, ehData, formatarCpf, limpar, pick, validarContato } from '../util.js';

export async function prepararAluno(body, ignorarId) {
  const dados = limpar(pick(body, ALUNO_CAMPOS));
  if (!dados.nome_completo) throw new HttpError(400, 'Informe o nome completo do aluno.');
  if (!dados.data_nascimento) throw new HttpError(400, 'Informe a data de nascimento.');
  for (const c of ALUNO_DATAS) if (dados[c] && !ehData(dados[c])) throw new HttpError(400, `Data inválida: ${c}.`);
  if (dados.data_nascimento > new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'A data de nascimento não pode ser futura.');
  if (dados.data_nascimento < '1900-01-01') throw new HttpError(400, 'Data de nascimento inválida (anterior a 1900).');
  validarContato(dados);
  for (const [campo, valores] of Object.entries(OPCOES)) {
    if (dados[campo] && !valores.includes(dados[campo])) throw new HttpError(400, `Valor inválido para ${campo}.`);
  }
  if (dados.desconto_percentual != null) {
    const n = Number(dados.desconto_percentual);
    if (Number.isNaN(n) || n < 0 || n > 100) throw new HttpError(400, 'O desconto deve estar entre 0 e 100%.');
    dados.desconto_percentual = n;
  }
  if (dados.cpf) {
    if (!cpfValido(dados.cpf)) throw new HttpError(400, 'CPF inválido.');
    dados.cpf = formatarCpf(dados.cpf);
    const q = db('alunos').where({ cpf: dados.cpf }).whereNull('excluido_em');
    if (ignorarId) q.whereNot({ id: ignorarId });
    if (await q.first()) throw new HttpError(409, 'Já existe um aluno cadastrado com este CPF.');
  }
  for (const campo of ['pai_id', 'mae_id', 'resp_pedagogico_id']) {
    if (dados[campo] != null) {
      dados[campo] = Number(dados[campo]);
      if (!(await db('pessoas').where({ id: dados[campo] }).first())) throw new HttpError(400, 'Responsável vinculado não encontrado.');
    }
  }
  for (const j of ALUNO_JSON) if (j in body) dados[j] = JSON.stringify(body[j] ?? {});
  return dados;
}

export function prepararPessoa(body) {
  const dados = limpar(pick(body, PESSOA_CAMPOS));
  if (!dados.nome) throw new HttpError(400, 'Informe o nome.');
  if (dados.cpf) {
    if (!cpfValido(dados.cpf)) throw new HttpError(400, 'CPF inválido.');
    dados.cpf = formatarCpf(dados.cpf);
  }
  validarContato(dados);
  for (const c of PESSOA_DATAS) if (dados[c] && !ehData(dados[c])) throw new HttpError(400, 'Data inválida.');
  if (dados.sexo && !OPCOES.sexo.includes(dados.sexo)) throw new HttpError(400, 'Sexo inválido.');
  if (dados.estado_civil && !OPCOES.estado_civil.includes(dados.estado_civil)) throw new HttpError(400, 'Estado civil inválido.');
  for (const j of PESSOA_JSON) if (j in (body || {})) dados[j] = JSON.stringify(body[j] ?? (j === 'ref_comerciais' ? [] : {}));
  return dados;
}
