import { useEffect, useState } from 'react';
import Icon from './Icon';
import './seloBaixa.css';

/** Situação da baixa na Kedu, calculada no servidor. */
export interface Validacao { validacao: 'validada' | 'conferindo' | 'aguardando' | 'atrasada' | 'problema'; motivo: string | null; validada_em: string | null; ultima_em: string | null; proxima_em: string | null; rotulo?: string; detalhe?: string | null }

export const ROTULO: Record<Validacao['validacao'], string> = { validada: 'Validada na Kedu', conferindo: 'Conferindo na Kedu', aguardando: 'Kedu ainda não validou', atrasada: 'Sem validação da Kedu', problema: 'Baixa com problema' };
export const horario = (v: string) => new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');
export function haQuanto(v: string) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(v).getTime()) / 60000));
  if (min < 1) return 'há menos de 1 min';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `há ${h}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}` : `há ${Math.floor(h / 24)} dias`;
}

/** Selo visível: a Kedu validou ou não, e desde quando. */
export default function SeloBaixa({ v, desde }: { v: Validacao; desde: string }) {
  const [, redesenha] = useState(0);
  useEffect(() => { const t = window.setInterval(() => redesenha((n) => n + 1), 60000); return () => window.clearInterval(t); }, []);
  return (
    <span className={`selo-baixa ${v.validacao}`}>
      <Icon name={v.validacao === 'validada' ? 'check' : v.validacao === 'problema' || v.validacao === 'atrasada' ? 'info' : 'refresh'} size={15} />
      <span><b>{v.rotulo || ROTULO[v.validacao]}</b><small>{v.validada_em ? `em ${horario(v.validada_em)}` : v.detalhe || `registrada ${haQuanto(desde)}`}</small></span>
    </span>
  );
}
