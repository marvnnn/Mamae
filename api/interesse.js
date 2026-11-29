// POST /api/interesse { tipo: 'aviso', email, peca }           →  "me avise de peças parecidas" (peca = id de uma peça vendida)
// POST /api/interesse { tipo: 'sacola', email, nome?, itens } →  guarda a sacola para o lembrete de sacola esquecida
// Os e-mails saem pela tarefa diária (api/lembretes.js), um de cada vez só. Uma rota para os dois: o plano da Vercel limita as funções.
const { send, readJson, isUuid, db } = require('./_lib');

const limpa = (s, max) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 120;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { erro: 'Use POST' });
  try {
    const b = await readJson(req);
    const email = limpa(b.email, 120).toLowerCase();
    if (!emailOk(email)) return send(res, 400, { erro: 'Confira o e-mail.' });

    if (b.tipo === 'aviso') {
      if (!isUuid(b.peca)) return send(res, 400, { erro: 'Peça inválida.' });
      const [p] = await db(`produtos?id=eq.${b.peca}&select=tipo,codigo,nome`);
      if (!p) return send(res, 404, { erro: 'Peça não encontrada.' });
      // Um pedido de aviso em aberto por e-mail e tipo de peça.
      const ja = await db(`avisos_peca?email=eq.${encodeURIComponent(email)}&tipo=eq.${encodeURIComponent(p.tipo)}&avisado_em=is.null&select=id`);
      if (!ja.length) await db('avisos_peca', { method: 'POST', body: { email, tipo: p.tipo, peca: `${p.codigo} · ${p.nome}`.slice(0, 160) } });
      return send(res, 200, { ok: true });
    }

    if (b.tipo === 'sacola') {
      const itens = Array.isArray(b.itens) ? [...new Set(b.itens)] : [];
      if (!itens.length || itens.length > 30 || !itens.every(isUuid)) return send(res, 400, { erro: 'Sacola inválida.' });
      await db('sacolas?on_conflict=email', {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: { email, nome: limpa(b.nome, 100) || null, itens, atualizado_em: new Date().toISOString(), lembrete_em: null },
      });
      return send(res, 200, { ok: true });
    }

    return send(res, 400, { erro: 'Tipo inválido.' });
  } catch (e) {
    console.error('interesse', e);
    return send(res, 500, { erro: 'Não foi possível guardar agora. Tente de novo.' });
  }
};
