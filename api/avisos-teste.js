// POST /api/avisos-teste  (Authorization: Bearer <token de login do painel>)
// Botão "Enviar um teste" do painel: manda um aviso de teste para os celulares inscritos e para o e-mail da Lau.
// Só funciona para quem está logado como administradora.
const { env, send, db } = require('./_lib');
const { avisarLau } = require('./_push');

async function ehAdmin(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || token === 'undefined') return false;
  const r = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, {
    headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: `Bearer ${token}` },
  });
  if (!r.ok) return false;
  const u = await r.json();
  if (!u || !u.id) return false;
  const admins = await db(`admins?user_id=eq.${u.id}&select=user_id`);
  return admins.length > 0;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { erro: 'Use POST' });
  try {
    if (!(await ehAdmin(req))) return send(res, 401, { erro: 'Entre no painel de novo e tente outra vez.' });
    if (!process.env.VAPID_PRIVATE_KEY) return send(res, 503, { erro: 'Falta configurar a chave VAPID_PRIVATE_KEY na Vercel.' });
    const r = await avisarLau({ tipo: 'teste' });
    return send(res, 200, r);
  } catch (e) {
    console.error('avisos-teste', e);
    return send(res, 500, { erro: 'Não foi possível enviar o teste.' });
  }
};
