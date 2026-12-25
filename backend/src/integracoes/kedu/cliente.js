// Conexão com a API da Kedu (GraphQL): endereço, login, tempo limite e tradução dos erros.
import { config } from '../../config.js';
import { HttpError } from '../../util.js';

const TEMPO_LIMITE_MS = 20_000;
let token = null; // só na memória do servidor
let entrando = null; // login em andamento, compartilhado por quem chegar junto

// `temporario`: vale tentar de novo (queda, lentidão). Sem isso, a Kedu respondeu e recusou.
const falha = (status, msg, temporario) => Object.assign(new HttpError(status, msg), { temporario });

/** Com arquivo, o pedido vai no padrão GraphQL multipart: o arquivo fora do JSON. */
function corpo(query, variables, arquivo) {
  if (!arquivo) return { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) };
  const form = new FormData();
  form.append('operations', JSON.stringify({ query, variables }));
  form.append('map', JSON.stringify({ 0: [arquivo.campo] }));
  form.append('0', new Blob([arquivo.conteudo], { type: 'application/pdf' }), arquivo.nome);
  return { headers: { 'GraphQL-Preflight': '1' }, body: form };
}

async function chamar(query, variables, autorizacao, arquivo) {
  const { headers, body } = corpo(query, variables, arquivo);
  let res;
  try {
    res = await fetch(config.kedu.url, {
      method: 'POST',
      headers: { ...headers, ...(autorizacao ? { authorization: `Bearer ${autorizacao}` } : {}) },
      body,
      signal: AbortSignal.timeout(arquivo ? TEMPO_LIMITE_MS * 3 : TEMPO_LIMITE_MS),
    });
  } catch {
    throw falha(502, 'Não foi possível falar com a Kedu agora. Tente de novo em instantes.', true);
  }
  const json = await res.json().catch(() => ({}));
  const erro = json.errors?.[0];
  return {
    dados: json.data,
    semAcesso: res.status === 401 || res.status === 403 || /AUTH/i.test(erro?.extensions?.code || ''),
    temporario: res.status >= 500 || res.status === 429 || (!erro && !json.data) || /unexpected/i.test(erro?.message || ''),
    falha: erro?.message || (!res.ok || !json.data ? `erro ${res.status}` : null),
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

export async function executar(query, variables = {}, arquivo = null) {
  const usado = token || (await entrar());
  let r = await chamar(query, variables, usado, arquivo);
  if (r.semAcesso) { // token vencido: entra de novo e repete uma vez (sem acesso, nada foi executado)
    if (token === usado) token = null;
    r = await chamar(query, variables, token || (await entrar()), arquivo);
  }
  if (r.semAcesso) throw new HttpError(502, 'A Kedu aceitou o login, mas este usuário não tem permissão para a operação.');
  if (r.falha) throw falha(502, `A Kedu recusou a operação: ${r.falha}`, r.temporario);
  return r.dados;
}
