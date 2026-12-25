import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { can } from '../middleware/auth.js';
import { wrap } from '../util.js';
import * as svc from '../services/historicoService.js';

const router = Router();
const ler = can('academico.alunos', 1);
const gravar = can('academico.alunos', 2);
const id = (req) => Number(req.params.id);
const limite = (max, extra) => rateLimit({ windowMs: 15 * 60 * 1000, max, keyGenerator: (req) => `u${req.user.id}`, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde alguns minutos.' }, ...extra });
const limiteSenha = limite(10, { skipSuccessfulRequests: true });
const limiteLeitura = limite(30); // cada leitura custa crédito na OpenAI
const comEstado = (fn) => wrap(async (req, res) => { await fn(req); res.json(await svc.estado(id(req))); });

// qualquer usuário logado vê o alerta; abrir o histórico continua exigindo a permissão de alunos
router.get('/pendencias', wrap(async (req, res) => res.json({ itens: await svc.pendencias() })));
router.get('/aluno/:id', ler, comEstado(async () => {}));
router.post('/aluno/:id/leitura', gravar, limiteLeitura, express.raw({ type: ['application/pdf', 'image/*', 'application/octet-stream'], limit: '11mb' }), comEstado((req) => svc.iniciarLeitura(id(req), Buffer.isBuffer(req.body) ? { buffer: req.body, nome: String(req.query.arquivo || '') } : { documentoId: Number(req.body?.documento_id) || null }, req.user.id)));
router.delete('/aluno/:id/leitura/:leitura', gravar, comEstado((req) => svc.descartarLeitura(id(req), Number(req.params.leitura), req.user.id)));
const mostrar = (buscar) => wrap(async (req, res) => {
  const l = await buscar(req);
  // aberto dentro da tela de conferência: só o próprio sistema pode mostrar
  res.set({ 'Content-Type': l.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(l.arquivo)}`, 'Cache-Control': 'no-store', 'Content-Security-Policy': "frame-ancestors 'self'" });
  res.send(l.conteudo);
});
router.get('/aluno/:id/leitura/:leitura/arquivo', ler, mostrar((req) => svc.arquivoDaLeitura(id(req), Number(req.params.leitura))));
router.get('/aluno/:id/anexo/:doc', ler, mostrar((req) => svc.arquivoDoAnexo(id(req), Number(req.params.doc))));
router.post('/aluno/:id/anos', gravar, comEstado((req) => svc.confirmar(id(req), req.body, req.user)));
router.put('/aluno/:id/anos/:ano', gravar, limiteSenha, comEstado((req) => svc.corrigirAno(id(req), Number(req.params.ano), req.body, req.user)));
router.post('/aluno/:id/anos/:ano/excluir', gravar, limiteSenha, comEstado((req) => svc.excluirAno(id(req), Number(req.params.ano), req.body, req.user)));

export default router;
