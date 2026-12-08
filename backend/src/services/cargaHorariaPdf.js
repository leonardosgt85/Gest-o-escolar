// PDF do relatório de carga horária (A4 paisagem): por turma, disciplina × meta, previstas, dadas, projeção, saldo e situação.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'templates', 'documentos');
const W = 841.89, H = 595.28, M = 24;
const preto = rgb(0, 0, 0), cinza = rgb(0.92, 0.92, 0.92), cinzaTxt = rgb(0.4, 0.4, 0.4);
const COR = { deficit: rgb(0.99, 0.87, 0.87), excesso: rgb(1, 0.95, 0.78), ok: rgb(0.86, 0.97, 0.89), sem_meta: rgb(0.95, 0.95, 0.95) };
const ROT = { deficit: 'Déficit', excesso: 'Excesso', ok: 'OK', sem_meta: 'Sem meta' };
const num = (v) => (v === null || v === undefined ? '—' : String(v).replace('.', ','));
const dataBr = (v) => String(v || '').split('-').reverse().join('/');

export async function gerarPdf(d) {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo = null;
  try { logo = await pdf.embedPng(fs.readFileSync(path.join(DIR, 'logo_csm.png'))); } catch { /* sem logo */ }
  const limpa = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/[^ -~¡-ÿ–—•·]/g, '').trim();
  const corta = (s, w, size, f) => { let t = limpa(s); while (t.length > 1 && f.widthOfTextAtSize(t, size) > w) t = t.slice(0, -1); return t; };
  const periodo = d.bimestre ? `${d.bimestre}º bimestre` : 'Ano letivo';
  let page; let y;
  const novaPagina = () => {
    page = pdf.addPage([W, H]);
    if (logo) page.drawImage(logo, { x: M, y: H - M - 38, width: 56, height: 38 });
    const c = (t, yy, size, f) => { const s = limpa(t); page.drawText(s, { x: (W - f.widthOfTextAtSize(s, size)) / 2, y: yy, size, font: f, color: preto }); };
    c('Relatório de Carga Horária', H - M - 14, 15, bold);
    c(`Ano ${d.ano}  ·  ${periodo}  ·  C.H. em hora-aula  ·  Tolerância de excesso: ${d.tolerancia}%`, H - M - 30, 8.5, bold);
    page.drawText(limpa(`Emitido em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })}`), { x: M, y: 12, size: 6.5, font: reg, color: cinzaTxt });
    y = H - M - 56;
  };
  const cols = [
    ['Disciplina', 220, 'left'], ['Meta', 52], ['Previstas', 58], ['Dadas', 52], ['Projeção', 58], ['Saldo prev.', 60], ['Saldo', 52], ['Situação', 64], ['Horas prev.', 64], ['Horas dadas', 64],
  ];
  const celula = (x, yy, w, h, texto, { f = reg, size = 7.5, fill, align = 'center' } = {}) => {
    page.drawRectangle({ x, y: yy, width: w, height: h, borderColor: preto, borderWidth: 0.4, color: fill });
    const s = corta(texto, w - 4, size, f);
    const tw = f.widthOfTextAtSize(s, size);
    page.drawText(s, { x: align === 'left' ? x + 3 : x + (w - tw) / 2, y: yy + (h - size) / 2 + 1, size, font: f, color: preto });
  };
  const LH = 14;
  novaPagina();
  const comLinhas = d.turmas.filter((t) => t.linhas.length);
  const vazias = d.turmas.length - comLinhas.length;
  for (const t of comLinhas) {
    const precisa = (t.linhas.length + 4) * LH;
    if (y - precisa < M + 20 && y < H - M - 60) novaPagina();
    page.drawText(limpa(`${t.turma.serie} ${t.turma.nome} · ${t.turma.turno}`), { x: M, y, size: 10, font: bold, color: preto });
    const info = t.semCalendario ? 'Turma sem calendário: previstas não calculadas.'
      : `${t.calendario?.descricao || ''} · ${dataBr(t.periodo.inicio)} a ${dataBr(t.periodo.fim)} · hora-aula de ${t.turma.minutos_hora_aula} min${t.temGrade ? '' : ' · sem grade (previstas pela matriz)'}`;
    page.drawText(limpa(info), { x: M + 230, y, size: 7.5, font: reg, color: cinzaTxt });
    y -= 6 + LH;
    let x = M;
    for (const [rot, w, al] of cols) { celula(x, y, w, LH, rot, { f: bold, fill: cinza, align: al }); x += w; }
    const tot = { meta: 0, previstas: 0, dadas: 0, projecao: 0 };
    for (const l of t.linhas) {
      y -= LH;
      if (y < M + 20) { novaPagina(); y -= LH; }
      x = M;
      const vals = [l.disciplina + (l.origem === 'turma' ? ' *' : ''), num(l.meta), num(l.previstas), num(l.dadas), num(l.projecao), num(l.saldo_previsto), num(l.saldo), ROT[l.situacao] || l.situacao, num(l.horas_previstas), num(l.horas_dadas)];
      cols.forEach(([, w, al], i) => { celula(x, y, w, LH, vals[i], { align: al, fill: i === 7 ? COR[l.situacao] : undefined }); x += w; });
      for (const k of Object.keys(tot)) tot[k] += Number(l[k]) || 0;
    }
    y -= LH; x = M;
    const totais = ['Total', num(Math.round(tot.meta)), num(Math.round(tot.previstas)), num(tot.dadas), num(Math.round(tot.projecao)), '', '', '', '', ''];
    cols.forEach(([, w, al], i) => { celula(x, y, w, LH, totais[i], { f: bold, align: al, fill: cinza }); x += w; });
    y -= LH + 12;
  }
  if (vazias) { if (y < M + 40) novaPagina(); page.drawText(limpa(`${vazias} turma(s) sem disciplinas na matriz foram omitidas.`), { x: M, y, size: 8, font: reg, color: cinzaTxt }); y -= 14; }
  if (!comLinhas.length) page.drawText('Nenhuma turma encontrada com esses filtros.', { x: M, y, size: 10, font: reg, color: preto });
  const ultima = pdf.getPages().at(-1);
  ultima.drawText('* C.H. própria da turma (difere da matriz da série). Projeção = dadas + previstas a partir de amanhã. Saldo = projeção - meta.', { x: M, y: 24, size: 6.5, font: reg, color: cinzaTxt });
  return Buffer.from(await pdf.save());
}
