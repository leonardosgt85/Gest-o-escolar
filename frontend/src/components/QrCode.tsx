import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

/** QR Code desenhado no próprio navegador: o código não sai do sistema. */
export default function QrCode({ texto, rotulo, lado = 220 }: { texto: string; rotulo: string; lado?: number }) {
  const { n, d } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(texto);
    qr.make();
    const total = qr.getModuleCount();
    let caminho = '';
    for (let y = 0; y < total; y++) for (let x = 0; x < total; x++) if (qr.isDark(y, x)) caminho += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { n: total + 8, d: caminho }; // 4 quadradinhos de margem em volta, como pede o padrão
  }, [texto]);
  return <svg role="img" aria-label={rotulo} width={lado} height={lado} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges"><rect width={n} height={n} fill="#fff" /><path d={d} fill="#000" /></svg>;
}
