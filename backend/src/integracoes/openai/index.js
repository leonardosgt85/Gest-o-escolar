// Porta de entrada da integração com a OpenAI: o resto do sistema importa só daqui.
export { ligada, verificarModelo } from './cliente.js';
export { lerHistorico } from './historico.js';
export { lerCalendario } from './calendario.js';
