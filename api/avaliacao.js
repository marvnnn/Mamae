// GET  /api/avaliacao                 →  { avaliacoes: [{ nome, nota, comentario, data }] }  (só as aprovadas pela Lau)
// GET  /api/avaliacao?pedido=<id>     →  { pode, ja, nome, numero, itens }  (para a página /avaliar)
// POST /api/avaliacao { pedido, nota, comentario }  →  { ok: true }
// Uma avaliação por pedido, só depois de enviado ou entregue. Só aparece no site depois que a Lau aprova no painel.
const { send, readJson, isUuid, db } = require('./_lib');
const { avisarLau } = require('./_push');

const limpa = (s, max) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const primeiro = (s) => String(s || '').trim().split(/\s+/)[0] || 'Cliente';

async function buscarPedido(id) {
  const [p] = await db(`pedidos?id=eq.${id}&select=id,numero,status,cliente_nome,pedido_itens(nome),avaliacoes(id)`);
  return p || null;
}
const podeAvaliar = (p) => p && ['enviado', 'entregue'].includes(p.status);

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET') {
      const pedido = url.searchParams.get('pedido');
      if (!pedido) {
        const rows = await db('avaliacoes?aprovada=eq.true&select=nome,nota,comentario,criado_em&order=criado_em.desc&limit=12');
        res.setHeader('Cache-Control', 'public, max-age=60');
        return send(res, 200, { avaliacoes: rows.map(r => ({ nome: r.nome, nota: r.nota, comentario: r.comentario, data: r.criado_em })) });
      }
      if (!isUuid(pedido)) return send(res, 404, { erro: 'Pedido não encontrado.' });
      const p = await buscarPedido(pedido);
      if (!p) return send(res, 404, { erro: 'Pedido não encontrado.' });
      const ja = Array.isArray(p.avaliacoes) ? p.avaliacoes.length > 0 : Boolean(p.avaliacoes);
      return send(res, 200, { pode: podeAvaliar(p) && !ja, ja, nome: primeiro(p.cliente_nome), numero: p.numero, itens: (p.pedido_itens || []).map(i => i.nome) });
    }
    if (req.method !== 'POST') return send(res, 405, { erro: 'Use GET ou POST' });

    const b = await readJson(req);
    const nota = Number(b.nota);
    const comentario = limpa(b.comentario, 600);
    if (!isUuid(b.pedido)) return send(res, 404, { erro: 'Pedido não encontrado.' });
    if (!Number.isInteger(nota) || nota < 1 || nota > 5) return send(res, 400, { erro: 'Escolha de 1 a 5 estrelas.' });
    const p = await buscarPedido(b.pedido);
    if (!p) return send(res, 404, { erro: 'Pedido não encontrado.' });
    if (!podeAvaliar(p)) return send(res, 409, { erro: 'Dá para avaliar assim que o pedido for enviado ou entregue.' });
    try {
      await db('avaliacoes', { method: 'POST', body: { pedido_id: p.id, nome: primeiro(p.cliente_nome), nota, comentario } });
    } catch (e) {
      if (/23505|duplicate/i.test(String(e.message))) return send(res, 409, { erro: 'Este pedido já foi avaliado. Obrigada!' });
      throw e;
    }
    await avisarLau({ tipo: 'avaliacao', nota, nome: primeiro(p.cliente_nome), numero: p.numero });
    return send(res, 200, { ok: true });
  } catch (e) {
    console.error('avaliacao', e);
    return send(res, 500, { erro: 'Não foi possível enviar agora. Tente de novo em instantes.' });
  }
};
