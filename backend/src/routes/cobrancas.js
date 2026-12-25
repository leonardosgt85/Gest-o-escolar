// Cobranças de uma matrícula: /api/matriculas/:id/cobrancas
import express, { Router } from 'express';
import { can } from '../middleware/auth.js';
import * as svc from '../services/cobrancasService.js';
import * as comp from '../services/comprovantesService.js';
import { tentarDeNovo } from '../services/keduMatriculaService.js';
import { wrap } from '../util.js';

const router = Router({ mergeParams: true });
const ler = can('academico.alunos', 1);
const gravar = can('academico.alunos', 2);
const receber = can('academico.recebimentos', 1);
const id = (req) => Number(req.params.id);
const parcela = (req) => Number(req.params.cobrancaId);

router.get('/', ler, wrap(async (req, res) => res.json(await svc.listar(id(req)))));
router.post('/', gravar, wrap(async (req, res) => { await svc.gerar(id(req), req.user.id, { semGarantia: req.body?.sem_garantia === true }); res.status(201).json(await svc.listar(id(req))); }));
router.post('/atualizar', gravar, wrap(async (req, res) => { await svc.sincronizar(id(req), req.user.id); res.json(await svc.listar(id(req))); }));
router.post('/matricula-kedu', gravar, wrap(async (req, res) => { await tentarDeNovo(id(req)); res.json(await svc.listar(id(req))); }));
router.post('/cancelar', gravar, wrap(async (req, res) => { await svc.cancelar(id(req), req.body.motivo, req.user.id); res.json(await svc.listar(id(req))); }));
router.get('/:cobrancaId/boleto', ler, wrap(async (req, res) => res.json({ url: await svc.boleto(id(req), parcela(req)) })));
router.post('/:cobrancaId/cartao', gravar, wrap(async (req, res) => res.json({ url: await svc.cartao(id(req), parcela(req)) })));
router.get('/:cobrancaId/valor', receber, wrap(async (req, res) => res.json(await svc.valorNaData(id(req), parcela(req), String(req.query.data || '')))));
router.post('/:cobrancaId/recebido-na-escola', receber, wrap(async (req, res) => { await svc.recebidoNaEscola(id(req), parcela(req), req.body, req.user.id); res.json(await svc.listar(id(req))); }));

router.post('/recebimentos/:rid/reenviar', receber, wrap(async (req, res) => { await svc.reenviarBaixa(id(req), Number(req.params.rid) || 0, req.user.id); res.json(await svc.listar(id(req))); }));
router.post('/recebimentos/:rid/cancelar', receber, wrap(async (req, res) => { await svc.cancelarRecebimento(id(req), Number(req.params.rid) || 0, req.body.motivo, req.user.id); res.json(await svc.listar(id(req))); }));

// comprovante do boleto: baixa provisória até a Kedu confirmar
const cid = (req) => Number(req.params.cid) || 0;
router.post('/:cobrancaId/comprovante', receber, express.raw({ type: '*/*', limit: '11mb' }), wrap(async (req, res) => {
  await comp.enviar(id(req), parcela(req), { buffer: req.body, nome: req.query.arquivo, data: String(req.query.data || ''), origem: 'secretaria' }, req.user.id);
  res.json(await svc.listar(id(req)));
}));
router.get('/comprovantes/:cid/arquivo', ler, wrap(async (req, res) => {
  const a = await comp.arquivo(id(req), cid(req));
  res.set({ 'Content-Type': a.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.arquivo)}`, 'Cache-Control': 'no-store' });
  res.send(a.conteudo);
}));
router.post('/comprovantes/:cid/conferir', receber, wrap(async (req, res) => { await comp.conferir(id(req), cid(req), req.body, req.user.id); res.json(await svc.listar(id(req))); }));

export default router;
