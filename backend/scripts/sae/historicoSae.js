// Leitura e normalização do sae_historico.json (gerado por scripts/sae/extrair-historico.console.js).
// Usado pelo seed 021 e pela conferência, para os dois compararem exatamente os mesmos valores.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ARQ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../import/sae_historico.json');

const txt = (v, max) => { const s = v === null || v === undefined ? '' : String(v).trim(); return s === '' ? null : max ? s.slice(0, max) : s; };
const int = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v)));
const dec = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(',', '.')); return Number.isNaN(n) ? null : n; };
// nota do SAE como texto ("9,50") → número quando der; conceito fica só no texto
// o SAE marca nota abaixo da média com "*" (ex.: "4,50*") e não lançada com "---"
export const notaNum = (v) => { const s = txt(v)?.replace(/\*/g, '').trim(); if (!s || /^-+$/.test(s)) return null; const n = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

// Resultados do SAE (texto → código). "I" serve para Incompleto e Indeferido(a) no próprio SAE.
const RESULTADOS = { 'Acel. Estudos': 'AE', 'Adaptação': 'AD', 'Aguard. Conf. WEB': 'W', 'Aguardando Deferimento': 'ad', 'Apr. Av. Curso': 'AC', 'Apr. c/ PP': 'X', 'Apr. Cons. Classe': 'y', 'Aprovado em Ex. Final': 'AX', 'Aprovado(a)': 'A', 'Aproveitamento de estudos': 'ES', 'Avanço de Curso': 'AV', 'Avanço Escolar': 'z1', 'Classificado(a)': 'Y', 'Concluído': 'c', 'Conf. Rematr.': 'CM', 'Confirmado Web': 'CW', 'Cursando': 'L', 'Cursou Ciclo': 'CC', 'Desistente': 'D', 'Ens. Globalizado': 'Eg', 'Evadido(a)': 'EV', 'Exame Adicional': 'EA', 'Falecido': 'F', 'Incompleto': 'I', 'Indeferido(a)': 'I', 'Mat. ret. p/ DP': 'J', 'Matr. Cancelada': 'C', 'Matr. Indeferida': 'IN', 'Matr. Indevida': 'Mi', 'Matr. Trancada': 'M', 'Mobilidade': 'm', 'Não Apto': 'NA', 'Não Informado': '', 'Prog. Continuada': 'PC', 'Prog. Simples': 'PS', 'Progressão Parcial': 'PP', 'Promovido(a)': 'PR', 'Reclassificação': 'z', 'Remanejado(a)': 'Z', 'Rep. Faltas': 'RF', 'Repr.(ñ Cont. Hist)': 'RN', 'Reprovado(a)': 'R', 'Reservado Pela Web': 'RW', 'Retido(a)': 'RE', 'Transferido(a)': 'T', 'Transposto': 'TP' };
// O resultado vale o que a lista do SAE mostra; o formulário do SAE às vezes vem sem seleção (cai na 1ª opção).
const resultadoDe = (c) => {
  const lista = txt(c.resultado_lista);
  if (!lista) return { resultado_codigo: txt(c.resultado_codigo, 4), resultado: txt(c.resultado, 60) };
  if (lista === txt(c.resultado)) return { resultado_codigo: txt(c.resultado_codigo, 4), resultado: lista.slice(0, 60) };
  return { resultado_codigo: lista in RESULTADOS ? (RESULTADOS[lista] || null) : null, resultado: lista.slice(0, 60) };
};
// "1899-12-30" é a data vazia do SAE
const data = (v) => { const s = txt(v); return !s || s.startsWith('1899-') || s.startsWith('0001-') ? null : s; };

export function lerHistorico(arq = ARQ) {
  if (!fs.existsSync(arq)) throw new Error(`Arquivo não encontrado: ${arq}\nGere com scripts/sae/extrair-historico.console.js e copie para backend/import/.`);
  const j = JSON.parse(fs.readFileSync(arq, 'utf8'));
  const alunos = Array.isArray(j) ? j : j.dados;
  return alunos.map((a) => ({
    codigo: String(a.codigo_aluno),
    cursos: (a.cursos || []).map((c) => ({
      id_sae: int(c.id_sae), ano: int(c.ano),
      ...resultadoDe(c), resultado_especifico: txt(c.resultado_especifico, 120),
      frequencia: dec(c.frequencia), data_ingresso: data(c.data_ingresso), data_resultado: data(c.data_resultado),
      serie: txt(c.serie, 60) || '', serie_especifica: txt(c.serie_especifica, 120), nivel_ensino: txt(c.nivel_ensino, 60),
      escola: txt(c.escola, 150), carga_horaria_h: int(c.carga_horaria_h) ?? 0, carga_horaria_min: int(c.carga_horaria_min) ?? 0,
      obs_fundamental: txt(c.obs_fundamental), obs_medio: txt(c.obs_medio), obs_geral: txt(c.obs_geral),
      origem: 'sae', curso_sae: int(c.curso_sae), fase_sae: txt(c.fase_sae, 20),
      notas: (c.notas || []).map((n) => ({
        id_sae: int(n.id_sae), materia_sae: int(n.materia_sae), disciplina_nome: txt(n.disciplina, 100) || '(sem nome)',
        nota: txt(n.nota, 10), nota_num: notaNum(n.nota), ch_h: int(n.ch_h) ?? 0, ch_min: int(n.ch_min) ?? 0,
        faltas_h: int(n.faltas_h), faltas_min: int(n.faltas_min), origem: txt(n.origem, 30), area: txt(n.area, 60), grupo_formativo: txt(n.grupo_formativo, 60),
      })),
    })),
  }));
}

export const CAMPOS_CURSO = ['ano', 'resultado_codigo', 'resultado', 'resultado_especifico', 'frequencia', 'data_ingresso', 'data_resultado', 'serie', 'serie_especifica', 'nivel_ensino', 'escola', 'carga_horaria_h', 'carga_horaria_min', 'obs_fundamental', 'obs_medio', 'obs_geral', 'curso_sae', 'fase_sae'];
export const CAMPOS_NOTA = ['materia_sae', 'disciplina_nome', 'nota', 'nota_num', 'ch_h', 'ch_min', 'faltas_h', 'faltas_min', 'origem', 'area', 'grupo_formativo'];
