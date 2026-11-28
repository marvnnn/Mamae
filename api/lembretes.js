// GET /api/lembretes  ←  tarefa diária da Vercel (vercel.json → crons, 13h UTC = 10h em Brasília).
// Envia por e-mail o lembrete das visitas de amanhã e os convites para avaliar pedidos que já chegaram. Cada visita recebe um lembrete só
// (lembrete_enviado_em), então chamar de novo não repete e-mails. E a tarefa só roda uma vez por dia, a partir das 10h.
const { send, db } = require('./_lib');
const { janelaDeAmanha, rodadaDoLembrete } = require('./_agenda');
const { montarLembrete, enviarEmail, montarConviteAvaliacao } = require('./_email');

// Convite para avaliar: 1 dia depois de entregue (retirada ou entrega da Lau) ou 10 dias depois de enviado pelos Correios.
// Um convite por pedido (avaliacao_convite_em).
async function convitesDeAvaliacao() {
  const agora = Date.now();
  const umDia = new Date(agora - 86400000).toISOString();
  const dezDias = new Date(agora - 10 * 86400000).toISOString();
  const filtro = `or=(and(status.eq.entregue,status_em.lt.${umDia}),and(status.eq.enviado,status_em.lt.${dezDias}))`;
  const pedidos = await db(`pedidos?avaliacao_convite_em=is.null&cliente_email=not.is.null&${filtro}&select=id,numero,cliente_nome,cliente_email,pedido_itens(nome),avaliacoes(id)&limit=40`);
  let n = 0;
  for (const p of pedidos) {
    const ja = Array.isArray(p.avaliacoes) ? p.avaliacoes.length : p.avaliacoes;
    try {
      if (!ja) {
        const m = montarConviteAvaliacao(p, process.env.SITE_URL);
        await enviarEmail({ para: p.cliente_email, assunto: m.assunto, html: m.html, texto: m.texto });
        n++;
      }
      await db(`pedidos?id=eq.${p.id}`, { method: 'PATCH', body: { avaliacao_convite_em: new Date().toISOString() } });
    } catch (e) {
      console.error('convite avaliação', p.id, e);
    }
  }
  return n;
}

module.exports = async (req, res) => {
  // Se CRON_SECRET estiver configurada na Vercel, só a própria Vercel consegue chamar.
  const segredo = process.env.CRON_SECRET;
  if (segredo && req.headers.authorization !== `Bearer ${segredo}`) return send(res, 401, { erro: 'não autorizado' });
  if (!process.env.RESEND_API_KEY) return send(res, 200, { enviados: 0, motivo: 'sem RESEND_API_KEY' });
  try {
    // Mesmo sem CRON_SECRET, ninguém adianta nem repete a rodada: só a partir das 10h de Brasília e uma vez por dia.
    // A marca fica em ajustes_loja (chave 'lembretes'); o PATCH condicional garante que só uma chamada ganha a rodada.
    const rodada = rodadaDoLembrete(new Date());
    if (!rodada.pode) return send(res, 200, { ignorado: 'antes das 10h de Brasília' });
    const ganhou = await db(`ajustes_loja?chave=eq.lembretes&atualizado_em=lt.${encodeURIComponent(rodada.inicioDoDia)}`, {
      method: 'PATCH', prefer: 'return=representation', body: { valor: { ultima: new Date().toISOString() }, atualizado_em: new Date().toISOString() },
    });
    if (!ganhou.length) return send(res, 200, { ignorado: 'já rodou hoje' });
    const { de, ate } = janelaDeAmanha(new Date());
    const visitas = await db(`visitas?status=eq.marcada&lembrete_enviado_em=is.null&email=not.is.null&inicio=gte.${encodeURIComponent(de)}&inicio=lt.${encodeURIComponent(ate)}&select=id,nome,email,inicio,pedidos(numero)`);
    let enviados = 0;
    for (const v of visitas) {
      try {
        const m = montarLembrete(v);
        await enviarEmail({ para: v.email, assunto: m.assunto, html: m.html, texto: m.texto });
        await db(`visitas?id=eq.${v.id}`, { method: 'PATCH', body: { lembrete_enviado_em: new Date().toISOString() } });
        enviados++;
      } catch (e) {
        console.error('lembrete', v.id, e);
      }
    }
    const convites = await convitesDeAvaliacao();
    return send(res, 200, { enviados, de_um_total_de: visitas.length, convites });
  } catch (e) {
    console.error('lembretes', e);
    return send(res, 500, { erro: 'falha ao enviar lembretes' });
  }
};
