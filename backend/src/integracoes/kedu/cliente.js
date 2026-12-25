// Conexão com a API da Kedu (GraphQL): endereço, login, tempo limite e tradução dos erros.
import { config } from '../../config.js';
import { HttpError } from '../../util.js';

const TEMPO_LIMITE_MS = 20_000;
let token = null; // só na memória do servidor
let entrando = null; // login em andamento, compartilhado por quem chegar junto

// `temporario`: vale tentar de novo (queda, lentidão). Sem isso, a Kedu respondeu e recusou.
const falha = (status, msg, temporario) => Object.assign(new HttpError(status, msg), { temporario });

/** O limite é da escola, por boleto. O contrato assinado não muda: basta a Kedu aumentar o limite. */
export const passaDoTeto = (limite) => `O valor da parcela passa do limite por boleto da escola na Kedu, que é de ${limite}. Peça à Kedu para aumentar o limite e gere de novo. O contrato assinado continua valendo.`;

/** Com arquivo, o pedido vai no padrão GraphQL multipart: o arquivo fora do JSON. */
function corpo(query, variables, arquivo) {
  if (!arquivo) return { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) };
  const form = new FormData();
  form.append('operations', JSON.stringify({ query, variables }));
  form.append('map', JSON.stringify({ 0: [arquivo.campo] }));
  form.append('0', new Blob([arquivo.conteudo], { type: 'application/pdf' }), arquivo.nome);
  return { headers: { 'GraphQL-Preflight': '1' }, body: form };
}

/* ---------- campos que nem todo ambiente da Kedu tem ---------- */
// A documentação sai antes do servidor. Sem um destes, a consulta segue sem ele; qualquer outro campo ausente é erro.
const OPCIONAIS = new Set(['isGuaranteed', 'punctualDiscounts', 'boletos', 'paymentPlanScheduled', 'contractInstallmentMaturityOptions', 'contractInstallmentQuantityOptions', 'maxBillingAmount']);
const DO_TIPO = { Boleto: 'boletos', PunctualDiscount: 'punctualDiscounts' }; // falta um pedaço: sai o conjunto
const adaptadas = new Map(); // consulta original → a que este ambiente aceita
function semCampo(query, campo) {
  const i = query.search(new RegExp(`\\b${campo}\\b`));
  if (i < 0) return query;
  let fim = i + campo.length;
  const abre = /^\s*\{/.exec(query.slice(fim));
  if (abre) { let n = 0; fim += abre[0].length - 1; do { if (query[fim] === '{') n += 1; if (query[fim] === '}') n -= 1; fim += 1; } while (n > 0 && fim < query.length); }
  return query.slice(0, i) + query.slice(fim);
}
/** Consulta sem os campos opcionais que o servidor disse não conhecer. Nulo se a recusa foi por outro motivo. */
function semAusentes(query, mensagens) {
  let nova = query;
  for (const m of mensagens) {
    const [, campo, tipo] = /field `(\w+)` does not exist on the type `(\w+)`/i.exec(m) || [];
    const alvo = DO_TIPO[tipo] || campo;
    if (!OPCIONAIS.has(alvo)) return null;
    nova = semCampo(nova, alvo);
  }
  return nova === query ? null : nova;
}

async function chamar(query, variables, autorizacao, arquivo, limite = arquivo ? TEMPO_LIMITE_MS * 3 : TEMPO_LIMITE_MS) {
  const { headers, body } = corpo(query, variables, arquivo);
  let res;
  try {
    res = await fetch(config.kedu.url, {
      method: 'POST',
      headers: { ...headers, ...(autorizacao ? { authorization: `Bearer ${autorizacao}` } : {}) },
      body,
      signal: AbortSignal.timeout(limite),
    });
  } catch {
    throw falha(502, 'Não foi possível falar com a Kedu agora. Tente de novo em instantes.', true);
  }
  const json = await res.json().catch(() => ({}));
  const erro = json.errors?.[0];
  const mensagens = [...new Set((json.errors || []).map((e) => e.message))];
  return {
    mensagens, dados: json.data,
    semAcesso: res.status === 401 || res.status === 403 || /AUTH/i.test(erro?.extensions?.code || ''),
    temporario: res.status >= 500 || res.status === 429 || (!erro && !json.data) || /unexpected/i.test(erro?.message || ''),
    falha: mensagens.slice(0, 3).join(' | ') || (!res.ok || !json.data ? `erro ${res.status}` : null),
  };
}

/** Faz o login com o e-mail e a senha do .env e guarda o token. */
export function entrar() {
  const { email, senha } = config.kedu;
  if (!email || !senha) throw new HttpError(409, 'A cobrança pela Kedu não está configurada.');
  entrando ??= (async () => {
    const r = await chamar('mutation($l: LoginDataInput!) { token(login: $l) { token } }', { l: { email, password: senha } });
    const novo = r.dados?.token?.token;
    if (r.falha || !novo) throw falha(502, `A Kedu não aceitou o login. Confira o e-mail e a senha do sandbox. Resposta: ${r.falha || 'sem token'}`, true);
    token = novo;
    return novo;
  })().finally(() => { entrando = null; });
  return entrando;
}

/** `limite`: tempo de espera em ms, para relatórios grandes. */
export async function executar(original, variables = {}, arquivo = null, limite = undefined) {
  let query = adaptadas.get(original) || original;
  const usado = token || (await entrar());
  let r = await chamar(query, variables, usado, arquivo, limite);
  if (r.semAcesso) { // token vencido: entra de novo e repete uma vez (sem acesso, nada foi executado)
    if (token === usado) token = null;
    r = await chamar(query, variables, token || (await entrar()), arquivo, limite);
  }
  // campo inexistente é recusado antes de executar qualquer coisa: repetir sem ele é seguro
  for (let i = 0; i < 4 && r.falha && !r.semAcesso; i += 1) {
    const nova = semAusentes(query, r.mensagens);
    if (!nova) break;
    query = nova;
    r = await chamar(query, variables, token, arquivo, limite);
    if (!r.falha) { adaptadas.set(original, query); console.log('Kedu: este ambiente não tem todos os campos da documentação. Consulta adaptada.'); }
  }
  if (r.semAcesso) throw new HttpError(502, 'A Kedu aceitou o login, mas este usuário não tem permissão para a operação.');
  const teto = /ultrapassa o limite permitido de (R\$\s?[\d.,]*\d)/i.exec(r.falha || '');
  if (teto) throw falha(409, passaDoTeto(teto[1]));
  if (r.falha) throw falha(502, `A Kedu recusou a operação: ${r.falha}`, r.temporario);
  return r.dados;
}
