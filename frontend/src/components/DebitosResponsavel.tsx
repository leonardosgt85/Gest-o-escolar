import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { brl } from '../lib/matriculas';
import { fmtData } from '../lib/utils';
import Icon from './Icon';

interface Debitos { consultado: boolean; responsavel?: string; itens: { aluno: string | null; vencimento: string; valor: number; ano_anterior: boolean }[]; total: number }

/** Aviso de parcelas vencidas do responsável na Kedu, de qualquer aluno e ano. Não bloqueia: a escola decide. */
export default function DebitosResponsavel({ matriculaId, responsavel }: { matriculaId: number; responsavel: string | null }) {
  const [d, setD] = useState<Debitos | null>(null);
  const [erro, setErro] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const buscar = useCallback((denovo: boolean) => {
    setOcupado(true); setErro(false);
    return api.get<Debitos>(`/matriculas/${matriculaId}/debitos${denovo ? '?denovo=1' : ''}`).then(setD).catch(() => { setD(null); setErro(true); }).finally(() => setOcupado(false));
  }, [matriculaId]);
  useEffect(() => { void buscar(false); }, [buscar, responsavel]);
  const denovo = <button type="button" className="lk" disabled={ocupado} onClick={() => void buscar(true)}>{ocupado ? 'Consultando…' : 'Consultar de novo'}</button>;
  if (erro) return <div className="banner-warn" role="status" style={{ marginTop: 10 }}><Icon name="info" size={16} /><span>Não deu para consultar na Kedu se o responsável tem parcelas vencidas. {denovo}</span></div>;
  if (!d?.itens.length) return null;
  const n = d.itens.length;
  return (
    <div className="banner-warn" role="status" style={{ marginTop: 10 }}><Icon name="info" size={16} />
      <span>
        <b>{d.responsavel} tem {n} {n === 1 ? 'parcela vencida' : 'parcelas vencidas'} na Kedu, no total de {brl(d.total)} sem juros.</b>{' '}
        {d.itens.slice(0, 5).map((x) => `${x.aluno || 'Aluno não informado'}, ${fmtData(x.vencimento)}, ${brl(x.valor)}`).join('; ')}{n > 5 ? '…' : '.'}{' '}
        {d.itens.some((x) => x.ano_anterior) && 'O contrato diz que a matrícula não se efetiva com débitos de anos anteriores. '}A escola decide se segue. {denovo}
      </span>
    </div>
  );
}
