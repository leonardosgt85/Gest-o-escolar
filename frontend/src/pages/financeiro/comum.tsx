import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '../../api';
import { horario } from '../../components/SeloBaixa';
import { Alert, Crumbs } from '../../components/ui';
import '../academico/dashboard.css';
import './financeiro.css';

export interface Estado { ligada: boolean; sandbox: boolean; andando: boolean; em: string | null; por: string | null; titulos: number | null; erro: string | null }
export const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
export const plural = (n: number, um: string, varios: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

/** Busca que não deixa resposta antiga cobrir a nova. `versao` muda quando chega uma importação. */
export function useBusca<T>(url: string, versao: number) {
  const [d, setD] = useState<T | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vale = true;
    const t = window.setTimeout(() => { api.get<T>(url).then((r) => { if (vale) { setD(r); setErro(''); } }).catch((e) => { if (vale) setErro((e as Error).message); }); }, 150);
    return () => { vale = false; window.clearTimeout(t); };
  }, [url, versao]);
  return { d, erro };
}

/** Estado da importação: acompanha enquanto anda e avisa a tela quando termina. */
export function useImportacao() {
  const [e, setE] = useState<Estado | null>(null);
  const [versao, setVersao] = useState(0);
  const [erro, setErro] = useState('');
  const ler = useCallback(() => api.get<Estado>('/financeiro/estado').then((x) => { setE(x); return x; }), []);
  useEffect(() => { ler().catch((x) => setErro((x as Error).message)); }, [ler]);
  useEffect(() => {
    if (!e?.andando) return undefined;
    const t = window.setInterval(() => { ler().then((x) => { if (!x.andando) setVersao((v) => v + 1); }).catch(() => undefined); }, 2000);
    return () => window.clearInterval(t);
  }, [e?.andando, ler]);
  const atualizar = async (ano?: number) => { setErro(''); try { setE(await api.post<Estado>('/financeiro/atualizar', { ano })); } catch (x) { setErro((x as Error).message); } };
  return { e, versao, erro, atualizar };
}

export function Cabecalho({ titulo, imp, ano, children }: { titulo: string; imp: ReturnType<typeof useImportacao>; ano?: number; children?: ReactNode }) {
  const { e, erro, atualizar } = imp;
  return (
    <>
      <div className="page-title"><div><Crumbs items={[{ label: 'Financeiro', to: '/financeiro' }, { label: titulo }]} /><h1>{titulo}</h1></div></div>
      {erro && <Alert>{erro}</Alert>}
      {e?.erro && <Alert fixo>{e.erro}{e.em ? ' Os números abaixo são da última atualização que deu certo.' : ''}</Alert>}
      {e && !e.ligada && <Alert kind="info" fixo>A Kedu ainda não está configurada neste sistema.</Alert>}
      <div className="fin-barra">
        {children}
        <span className="fin-em" role="status">
          {e?.andando ? 'Buscando na Kedu… pode levar alguns minutos.' : e?.em ? <>Atualizado em {horario(e.em)}{e.sandbox && ' · ambiente de testes da Kedu'}</> : e ? 'Ainda não há dados da Kedu.' : ''}
        </span>
        <button className="btn btn-primary fin-nao-imprime" disabled={!e?.ligada || e.andando} onClick={() => void atualizar(ano)}>{e?.andando ? 'Atualizando…' : 'Atualizar'}</button>
      </div>
    </>
  );
}
export const Vazio = ({ e }: { e: Estado | null }) => <div className="card empty">{e?.andando ? 'Buscando os dados na Kedu…' : 'Clique em Atualizar para trazer os dados da Kedu. Depois disso, o sistema atualiza sozinho toda madrugada.'}</div>;

export function Cartao({ rotulo, valor, texto, cor }: { rotulo: string; valor: string; texto?: ReactNode; cor?: 'recebido' | 'a_receber' | 'vencido' }) {
  return <div className={`fin-cartao ${cor || ''}`}><span>{rotulo}</span><b>{valor}</b>{texto && <small>{texto}</small>}</div>;
}
