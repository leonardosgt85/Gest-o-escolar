// Porta de entrada da integração com a Kedu: o resto do sistema importa só daqui.
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { HttpError } from '../../util.js';

export * from './operacoes.js';
export * from './matriculas.js';
export * from './relatorios.js';
export { entrar, passaDoTeto } from './cliente.js';
export { FORMAS_NA_ESCOLA, chaveDaSerie, deAviso, ehEstaBaixa, faltaRegistro, mesmoEndereco, mesmoResponsavel, nivelDaSerie, nomeAceito, turnoDaKedu } from './conversor.js';

export const ambiente = () => config.kedu.ambiente;
export const ligada = () => !!(config.kedu.email && config.kedu.senha);

export const pronta = () => ligada() && !!config.kedu.empresaId && !!config.kedu.integracaoId;

/** Parcelas nascem do contrato, com a garantia da Kedu. KEDU_GARANTIA=nao volta ao plano avulso, sem garantia. */
export const comGarantia = () => config.kedu.garantia;

export function exigeConfigurada() {
  if (!ligada()) throw new HttpError(409, 'A cobrança pela Kedu não está configurada.');
  if (!config.kedu.empresaId || !config.kedu.integracaoId) throw new HttpError(409, 'Faltam os códigos da escola na Kedu (KEDU_EMPRESA_ID e KEDU_INTEGRACAO_ID no .env).');
}

/** Trava do sandbox: dados de famílias reais não saem do sistema. */
export function exigeDadosFicticios(pessoa) {
  const email = String(pessoa.email || '').trim().toLowerCase();
  if (!email.endsWith('@teste.invalid') && !config.kedu.emailsPermitidos.includes(email)) {
    throw new HttpError(409, `O sistema está ligado ao ambiente de testes da Kedu, que só aceita cadastros fictícios. ${pessoa.nome} não será enviado(a).`);
  }
}

export function avisoValido(cabecalho) {
  const token = config.kedu.avisoToken;
  if (!token || !cabecalho) return false;
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(cabecalho), h(`Bearer ${token}`));
}
