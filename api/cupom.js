// POST /api/cupom { codigo, itens }  →  { codigo, desconto, descricao } ou { erro }
// GET  /api/cupom                    →  { pixDesconto }  (porcentagem de desconto no Pix, para a sacola mostrar)
// Só para mostrar o desconto na sacola: o checkout confere tudo de novo antes de abrir o pagamento.
const { send, readJson, produtosPorIds, round2 } = require('./_lib');
const { cupomParaPedido, pixDesconto } = require('./_descontos');

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'public, max-age=60');
      return send(res, 200, { pixDesconto: await pixDesconto() });
    }
    if (req.method !== 'POST') return send(res, 405, { erro: 'Use GET ou POST' });
    const b = await readJson(req);
    if (!Array.isArray(b.itens) || !b.itens.length || b.itens.length > 30) return send(res, 400, { erro: 'A sacola está vazia.' });
    const produtos = await produtosPorIds(b.itens);
    const subtotal = round2(produtos.reduce((s, p) => s + Number(p.preco), 0));
    const r = await cupomParaPedido(b.codigo, subtotal);
    return send(res, r.erro ? 400 : 200, r);
  } catch (e) {
    console.error('cupom', e);
    return send(res, 500, { erro: 'Não foi possível conferir o cupom agora.' });
  }
};
