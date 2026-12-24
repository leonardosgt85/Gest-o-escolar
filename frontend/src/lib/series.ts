/** "na 1ª série", "no 2º ano", "no Maternal"; série vazia → ''; desconhecida → "em <série>". */
export function nestaSerie(serie?: string | null): string {
  const s = (serie ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (/ª/.test(s) || /^(\d+\s*)?s[eé]rie/i.test(s)) return `na ${s}`;
  if (/º/.test(s) || /^(berç|berc|mini|maternal|n[ií]vel|jardim)/i.test(s)) return `no ${s}`;
  return `em ${s}`;
}

/** Idade esperada na série em 31/03 do ano letivo: [mínima, máxima]. Série não reconhecida → null (sem alerta). */
function idadeEsperada(serie: string): [number, number] | null {
  const s = serie.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const n = Number(/(\d+)/.exec(s)?.[1]);
  if (/medio|\bem\b/.test(s) || (/\bserie\b/.test(s) && !/\bano\b/.test(s))) return n >= 1 && n <= 3 ? [14 + n, 14 + n] : null;
  if (/berc|maternal|nivel|jardim|infantil|(^|\s)pre(\s|-|$)/.test(s)) return [0, 5];
  if (/\bano\b/.test(s) && n >= 1 && n <= 9) return [5 + n, 5 + n];
  return null;
}
/** Aviso (não bloqueia) quando a idade foge mais de 1 ano da esperada para a série; '' quando está tudo certo. */
export function avisoIdade(nascimento: string | null | undefined, serie: string | null | undefined, ano: number): string {
  const faixa = serie ? idadeEsperada(serie) : null;
  const [a, m, d] = String(nascimento ?? '').slice(0, 10).split('-').map(Number);
  if (!faixa || !a || !m || !d) return '';
  const idade = ano - a - (m > 3 || (m === 3 && d > 31) ? 1 : 0);
  if (idade >= faixa[0] - 1 && idade <= faixa[1] + 1) return '';
  const esperada = faixa[0] === faixa[1] ? `${faixa[0]} anos` : `até ${faixa[1]} anos`;
  return `O aluno terá ${idade} ${idade === 1 ? 'ano' : 'anos'} em 31/03/${ano}, e o esperado para ${serie} é ${esperada}. Confira a série e a data de nascimento.`;
}
