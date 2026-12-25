// Dias úteis bancários: segunda a sexta, sem os feriados nacionais em que os bancos não compensam.
import { pascoa } from './calendarioService.js';

const FIXOS = new Set(['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']);
const MOVEIS = [-48, -47, -2, 60]; // Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi, contados da Páscoa
export const somaDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export function diaUtil(iso) {
  const semana = new Date(`${iso}T12:00:00Z`).getUTCDay();
  if (semana === 0 || semana === 6 || FIXOS.has(iso.slice(5))) return false;
  const p = pascoa(Number(iso.slice(0, 4)));
  return !MOVEIS.some((n) => somaDias(p, n) === iso);
}
/** Soma dias úteis. Pagamento em dia não útil conta a partir do próximo dia útil, como faz o banco. */
export function somaDiasUteis(iso, n) {
  let d = iso;
  while (!diaUtil(d)) d = somaDias(d, 1);
  for (let i = 0; i < n; i += 1) do { d = somaDias(d, 1); } while (!diaUtil(d));
  return d;
}
