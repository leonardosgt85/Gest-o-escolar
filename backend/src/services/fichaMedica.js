// Ficha de informações médicas (matrícula e rematrícula).
// As perguntas ficam definidas aqui e são enviadas às telas (secretaria e link da família): uma fonte só.
// As respostas ficam em matriculas.ficha_medica (JSON): { <chave>: valor, <chave>_txt, <chave>_txt2, ubs, tipo_sanguineo, observacoes, _em, _por, _nome }.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { HttpError } from '../util.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'templates', 'documentos');
const txt = (v) => (v === null || v === undefined ? '' : String(v).trim());

export const SANGUE = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Não sei'];

const sn = (k, n, t, extra = {}) => ({ k, n, t, tipo: 'sn', ...extra });
export const ITENS = [
  { k: 'vacinal', t: 'Calendário vacinal', tipo: 'um', obrig: true, op: [['atualizado', 'Atualizado'], ['atrasado', 'Atrasado'], ['sem_info', 'Sem informação']] },
  { k: 'vive_com', n: 1, t: 'O(a) aluno(a) vive com', tipo: 'um', obrig: true, op: [['pais', 'Pais'], ['pai', 'Só pai'], ['mae', 'Só mãe'], ['outros', 'Outros']], txt: 'Quem?', txtQuando: 'outros' },
  { k: 'parto', n: 2, t: 'O parto foi', tipo: 'varios', op: [['normal', 'Normal'], ['cesarea', 'Cesárea'], ['forceps', 'Fórceps'], ['prematuro', 'Prematuro']] },
  { k: 'doencas', n: 3, t: 'Doenças que já teve', tipo: 'varios', op: [['catapora', 'Catapora'], ['meningite', 'Meningite'], ['hepatite', 'Hepatite'], ['dengue', 'Dengue'], ['pneumonia', 'Pneumonia']] },
  { k: 'alergias', n: 4, t: 'Alergias', tipo: 'varios', obrig: true, exclusivo: 'nenhuma', op: [['pele', 'Na pele'], ['alimentar', 'Alimentar'], ['bronquite', 'Bronquite'], ['rinite', 'Rinite'], ['outra', 'Outra'], ['nenhuma', 'Nenhuma']], txt: 'Quais? (alimentos, substâncias…)', txtSemNenhuma: true },
  sn('crescimento', 5, 'Teve problemas no crescimento?', { txt: 'Qual?' }),
  sn('desenvolvimento', 6, 'Teve atraso no desenvolvimento?', { txt: 'Qual?' }),
  { k: 'dificuldades', n: 7, t: 'Tem alguma dificuldade de', tipo: 'varios', op: [['enxergar', 'Enxergar'], ['falar', 'Falar'], ['ouvir', 'Ouvir'], ['andar', 'Andar'], ['movimentar', 'Movimentar braços e pernas']] },
  sn('coracao', 8, 'Tem ou teve problema no coração?', { txt: 'Qual?' }),
  sn('coracao_acomp', 9, 'Faz acompanhamento desse problema?', { txt: 'Onde?', dep: 'coracao' }),
  sn('alergia_medicamento', 10, 'Tem alergia a algum medicamento?', { txt: 'Qual?' }),
  sn('lactose', 11, 'Tem intolerância à lactose?'),
  sn('gluten', 12, 'Tem intolerância ao glúten?'),
  sn('deficiencia', 13, 'Tem alguma deficiência?', { txt: 'Qual?' }),
  sn('protese', 14, 'Usa alguma prótese?', { txt: 'Qual?' }),
  sn('convulsao', 15, 'Tem ou teve desmaio ou convulsão?'),
  sn('medicacao', 16, 'Toma alguma medicação?', { txt: 'Qual?', txt2: 'Para quê?' }),
  sn('medicacao_acomp', 17, 'É acompanhado por causa disso?', { txt: 'Onde?', dep: 'medicacao' }),
  sn('diabetes', 18, 'Tem diabetes?'),
  sn('diabetes_trat', 19, 'Faz tratamento por causa disso?', { dep: 'diabetes' }),
  sn('coluna', 20, 'Tem algum problema na coluna?', { txt: 'Qual?' }),
  sn('fratura', 21, 'Já teve alguma fratura?', { txt: 'Qual?' }),
  sn('caminhar', 22, 'Tem dificuldades para caminhar?'),
  sn('cirurgia', 23, 'Já se submeteu a alguma cirurgia?', { txt: 'Qual?' }),
  sn('peso', 24, 'Tem problema com peso?'),
  sn('internado', 25, 'Já esteve internado?', { txt: 'Por quê?' }),
  sn('tratamento', 26, 'Faz algum tratamento especializado?', { txt: 'Qual?' }),
];
for (const i of ITENS) if (i.tipo === 'sn' && !i.dep) i.obrig = true;

export const definicao = () => ({ itens: ITENS, sangue: SANGUE });

const ativo = (i, d) => !i.dep || d[i.dep] === 'sim';

/** Valida e limpa as respostas recebidas da tela. Devolve o objeto a gravar (sem os metadados). */
export function validar(body) {
  const b = body && typeof body === 'object' ? body : {};
  const out = { ubs: txt(b.ubs).slice(0, 150) || null, tipo_sanguineo: SANGUE.includes(b.tipo_sanguineo) ? b.tipo_sanguineo : null, observacoes: txt(b.observacoes).slice(0, 1000) || null };
  const faltam = [];
  for (const i of ITENS) {
    if (!ativo(i, b)) continue; // pergunta dependente: só vale se a anterior for "sim"
    const chaves = (i.op || []).map(([c]) => c);
    let v = null;
    if (i.tipo === 'sn') v = ['sim', 'nao'].includes(b[i.k]) ? b[i.k] : null;
    else if (i.tipo === 'um') v = chaves.includes(b[i.k]) ? b[i.k] : null;
    else {
      v = Array.isArray(b[i.k]) ? [...new Set(b[i.k].filter((x) => chaves.includes(x)))] : [];
      if (i.exclusivo && v.includes(i.exclusivo)) v = [i.exclusivo];
      if (!v.length) v = null;
    }
    if (v === null && i.obrig) faltam.push(i.n ? `${i.n}` : i.t.toLowerCase());
    out[i.k] = v;
    const comTexto = i.tipo === 'sn' ? v === 'sim' : i.tipo === 'um' ? v === i.txtQuando : !!v && !(i.txtSemNenhuma && v.includes(i.exclusivo));
    if (i.txt) out[`${i.k}_txt`] = comTexto ? txt(b[`${i.k}_txt`]).slice(0, 200) || null : null;
    if (i.txt2) out[`${i.k}_txt2`] = comTexto ? txt(b[`${i.k}_txt2`]).slice(0, 200) || null : null;
  }
  if (faltam.length) throw new HttpError(400, `Responda as perguntas da ficha médica: ${faltam.join(', ')}.`);
  return out;
}

/* ---------- documento Word (modelo da escola com a logo) ---------- */
const X = (on) => (on ? 'x' : '  ');
const dataBr = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v instanceof Date ? v.toISOString() : txt(v)); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const fone = (p) => { if (!p) return ''; const n = p.celular || p.telefone; return n ? `${p.ddd ? `(${p.ddd}) ` : ''}${n}` : ''; };

/**
 * Monta o .docx. `ficha` vazio gera a ficha em branco (para preencher à mão).
 * aluno/responsaveis vêm do cadastro; turma é o texto "série turma · turno".
 */
export function gerarDocx({ ficha, aluno, responsaveis, respChave, turma }) {
  const d = ficha || {};
  const vazio = !ficha;
  const pai = responsaveis?.pai; const mae = responsaveis?.mae;
  const resp = respChave && !['pai', 'mae'].includes(respChave) ? responsaveis?.[respChave] : responsaveis?.resp_pedagogico;
  const sexo = txt(aluno?.sexo).toUpperCase();
  const end = [aluno?.rua, aluno?.numero, aluno?.complemento, aluno?.bairro, [aluno?.cidade, aluno?.uf].filter(Boolean).join('/')].map(txt).filter(Boolean).join(', ');
  const v = {
    ubs: vazio ? '' : txt(d.ubs), aluno: txt(aluno?.nome_completo), turma: txt(turma), nascimento: dataBr(aluno?.data_nascimento),
    sexo_m: X(sexo.startsWith('M')), sexo_f: X(sexo.startsWith('F')),
    pai: txt(pai?.nome), pai_fone: fone(pai), mae: txt(mae?.nome), mae_fone: fone(mae), resp: txt(resp?.nome), resp_fone: fone(resp),
    endereco: end, tipo_sanguineo: txt(d.tipo_sanguineo) || (vazio ? txt(aluno?.tipo_sanguineo) : ''),
    observacoes: vazio ? '_'.repeat(60) : txt(d.observacoes) || '—',
    data: vazio ? '____/____/______' : dataBr(d._em),
    preenchido: vazio ? '' : `Preenchida ${d._por === 'familia' ? 'pela família no link da rematrícula' : 'na secretaria'}${d._nome ? ` (${d._nome})` : ''} em ${dataBr(d._em)}.`,
  };
  for (const i of ITENS) {
    const r = d[i.k];
    if (i.tipo === 'sn') { v[`${i.k}__sim`] = X(r === 'sim'); v[`${i.k}__nao`] = X(r === 'nao'); }
    else for (const [c] of i.op) v[`${i.k}__${c}`] = X(Array.isArray(r) ? r.includes(c) : r === c);
    if (i.txt) v[`${i.k}_txt`] = vazio ? '_'.repeat(18) : txt(d[`${i.k}_txt`]);
    if (i.txt2) v[`${i.k}_txt2`] = vazio ? '_'.repeat(18) : txt(d[`${i.k}_txt2`]);
  }
  const zip = new PizZip(fs.readFileSync(path.join(DIR, 'ficha_medica.docx')));
  const doc = new Docxtemplater(zip, { delimiters: { start: '{{', end: '}}' }, paragraphLoop: true, linebreaks: true, nullGetter: () => '' });
  doc.render(v);
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}
