// Conexão com a API da OpenAI (Responses): chave, tempo limite e tradução dos erros.
import { config } from '../../config.js';
import { HttpError } from '../../util.js';

const BASE = 'https://api.openai.com/v1';
const TEMPO_LIMITE_MS = 240_000;
export const ligada = () => !!config.openai.chave;

function traduzir(status, erro) {
  const codigo = erro?.code || erro?.type || '';
  if (status === 401) return 'A OpenAI não aceitou a chave. Confira KEY_GPT_API no .env do servidor.';
  if (/insufficient_quota|billing/i.test(codigo)) return 'A conta da OpenAI está sem crédito para a API. O uso da API é cobrado à parte da assinatura do ChatGPT.';
  if (status === 403 || status === 404 || codigo === 'model_not_found') return `Esta chave não tem acesso ao modelo ${config.openai.modelo}. Troque OPENAI_MODELO no .env.`;
  if (status === 429) return 'A OpenAI está limitando os pedidos agora. Tente de novo em alguns minutos.';
  if (status >= 500) return 'A OpenAI está instável agora. Tente de novo em alguns minutos.';
  return `A OpenAI recusou o pedido: ${erro?.message || `erro ${status}`}`;
}

async function chamar(caminho, corpo) {
  if (!ligada()) throw new HttpError(409, 'A leitura por IA não está configurada (KEY_GPT_API no .env).');
  let res;
  try {
    res = await fetch(`${BASE}${caminho}`, {
      method: corpo ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${config.openai.chave}`, ...(corpo ? { 'content-type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch (e) {
    throw new HttpError(502, e?.name === 'TimeoutError' ? 'A leitura demorou demais. Tente de novo.' : 'Não foi possível falar com a OpenAI agora.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, traduzir(res.status, json.error));
  return json;
}

/** Envia um arquivo e devolve JSON no formato pedido. `store: false`: a resposta não fica guardada na conta. */
export async function extrair({ instrucoes, pedido, arquivo, mime, buffer, nomeFormato, formato }) {
  const dados = `data:${mime};base64,${buffer.toString('base64')}`;
  const anexo = mime === 'application/pdf' ? { type: 'input_file', filename: arquivo, file_data: dados } : { type: 'input_image', image_url: dados, detail: 'high' };
  const r = await chamar('/responses', {
    model: config.openai.modelo, store: false, max_output_tokens: 32000, instructions: instrucoes,
    input: [{ role: 'user', content: [anexo, { type: 'input_text', text: pedido }] }],
    text: { format: { type: 'json_schema', name: nomeFormato, strict: true, schema: formato } },
  });
  const partes = (r.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []);
  if (partes.some((p) => p.type === 'refusal')) throw new HttpError(502, 'A IA não quis ler este arquivo. Preencha o histórico à mão.');
  if (r.status !== 'completed') throw new HttpError(502, 'A leitura não terminou: o documento pode ser longo demais. Tente enviar menos páginas.');
  try {
    return { dados: JSON.parse(partes.filter((p) => p.type === 'output_text').map((p) => p.text).join('')), modelo: r.model || config.openai.modelo, entrada: r.usage?.input_tokens ?? null, saida: r.usage?.output_tokens ?? null };
  } catch { throw new HttpError(502, 'A resposta da IA veio incompleta. Tente de novo.'); }
}

/** Confere chave e modelo sem gastar crédito. */
export const verificarModelo = () => chamar(`/models/${encodeURIComponent(config.openai.modelo)}`);
