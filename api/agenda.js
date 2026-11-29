// GET  /api/agenda                                   →  { dias: [{ dia: 'AAAA-MM-DD', horas: ['09:00', ...] }] }
// POST /api/agenda { inicio, nome, whatsapp, email, pedido?, peca? } →  { ok: true, inicio }  (409 se o horário já foi marcado)
// Visitas à Lau para ver as peças ou retirar um pedido. Não devolve dados de outras clientes, só horários livres.
const { send, readJson, digits, isUuid, db, rpc } = require('./_lib');
const { validarInicio, montarAgenda } = require('./_agenda');
const { avisarLau } = require('./_push');

const limpa = (s, max) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

async function livres() {
  const agora = new Date();
  const [visitas, bloqueios] = await Promise.all([
    db(`visitas?status=eq.marcada&inicio=gt.${encodeURIComponent(agora.toISOString())}&select=inicio`),
    db(`dias_bloqueados?dia=gte.${agora.toISOString().slice(0, 10)}&select=dia`),
  ]);
  return montarAgenda(agora, visitas.map(v => v.inicio), bloqueios.map(b => b.dia));
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') return send(res, 200, { dias: await livres() });
    if (req.method !== 'POST') return send(res, 405, { erro: 'Use GET ou POST' });

    const b = await readJson(req);
    const inicio = validarInicio(b.inicio);
    const nome = limpa(b.nome, 100);
    const whatsapp = digits(b.whatsapp).slice(0, 13);
    const email = limpa(b.email, 120).toLowerCase();
    const pedido = isUuid(b.pedido) ? b.pedido : null;
    const peca = pedido ? '' : limpa(b.peca, 120); // "CÓDIGO · Nome", quando a cliente veio da ficha da peça
    if (!inicio) return send(res, 400, { erro: 'Escolha um dos horários disponíveis.' });
    if (nome.length < 2) return send(res, 400, { erro: 'Informe seu nome.' });
    if (whatsapp.length < 10) return send(res, 400, { erro: 'Informe o WhatsApp com DDD.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { erro: 'Confira o e-mail: o lembrete da visita chega por ele.' });

    const args = { p_inicio: inicio, p_nome: nome, p_whatsapp: whatsapp, p_email: email, p_pedido: pedido };
    // Se o banco ainda não tem a coluna da peça (migração de 29/11 não aplicada), marca a visita sem ela.
    const r = peca ? await rpc('marcar_visita', { ...args, p_peca: peca }).catch(() => rpc('marcar_visita', args)) : await rpc('marcar_visita', args);
    if (r === 'ok') {
      let pedidoNumero = null;
      if (pedido) pedidoNumero = await db(`pedidos?id=eq.${pedido}&select=numero`).then(l => l[0] && l[0].numero).catch(() => null);
      await avisarLau({ tipo: 'visita', inicio, nome, pedidoNumero, peca });
      return send(res, 200, { ok: true, inicio });
    }
    if (r === 'ja_tem') return send(res, 409, { erro: 'Você já tem uma visita marcada. Para mudar o horário, fale com a Lau pelo WhatsApp.' });
    return send(res, 409, { erro: 'Esse horário acabou de ser marcado por outra pessoa. Escolha outro.', dias: await livres() });
  } catch (e) {
    console.error('agenda', e);
    return send(res, 500, { erro: 'Não foi possível acessar a agenda agora.' });
  }
};
