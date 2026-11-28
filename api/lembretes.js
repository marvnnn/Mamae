// GET /api/lembretes  ←  tarefa diária da Vercel (vercel.json → crons, 13h UTC = 10h em Brasília).
// Envia por e-mail o lembrete das visitas de amanhã. Cada visita recebe um lembrete só
// (lembrete_enviado_em), então chamar de novo não repete e-mails.
const { send, db } = require('./_lib');
const { janelaDeAmanha } = require('./_agenda');
const { montarLembrete, enviarEmail } = require('./_email');

module.exports = async (req, res) => {
  // Se CRON_SECRET estiver configurada na Vercel, só a própria Vercel consegue chamar.
  const segredo = process.env.CRON_SECRET;
  if (segredo && req.headers.authorization !== `Bearer ${segredo}`) return send(res, 401, { erro: 'não autorizado' });
  if (!process.env.RESEND_API_KEY) return send(res, 200, { enviados: 0, motivo: 'sem RESEND_API_KEY' });
  try {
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
    return send(res, 200, { enviados, de_um_total_de: visitas.length });
  } catch (e) {
    console.error('lembretes', e);
    return send(res, 500, { erro: 'falha ao enviar lembretes' });
  }
};
