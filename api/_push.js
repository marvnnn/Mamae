// Avisos para a Lau quando entra um pedido pago ou uma visita marcada:
// notificação no app do painel (Web Push, sem serviço de fora) e um e-mail de reserva.
// Variável da Vercel: VAPID_PRIVATE_KEY (a chave pública fica em VAPID_PUBLICA, abaixo e no loja-config.js).
const crypto = require('crypto');
const { db, EMAIL_RESPOSTA } = require('./_lib');
const { enviarEmail } = require('./_email');

const VAPID_PUBLICA = 'BFbwtYP6kIXuG5egOUG-hVw0sg_-9MfYfQhsqwWuoJVWdfJhholXR2sCGwi4ssEDRH7rJYWn85BBuCIvxnLdi_g';
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const b64u = (b) => Buffer.from(b).toString('base64url');

// Cifra a mensagem para a inscrição do celular (RFC 8291, aes128gcm, um registro só).
function cifrar(texto, p256dh, auth) {
  const uaPub = Buffer.from(p256dh, 'base64url');
  const segredo = Buffer.from(auth, 'base64url');
  const as = crypto.createECDH('prime256v1'); as.generateKeys();
  const asPub = as.getPublicKey();
  const shared = as.computeSecret(uaPub);
  const salt = crypto.randomBytes(16);
  const ikm = hmac(hmac(segredo, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const cifrado = Buffer.concat([c.update(Buffer.concat([Buffer.from(texto, 'utf8'), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, cifrado]);
}

// Identifica o site para o serviço de notificações do celular (VAPID, RFC 8292).
function jwtVapid(endpoint, publica, privada, agora = Math.floor(Date.now() / 1000)) {
  const p = Buffer.from(publica, 'base64url');
  const chave = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: privada, x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33)) }, format: 'jwk' });
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const c = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: agora + 12 * 3600, sub: `mailto:${EMAIL_RESPOSTA}` }));
  const s = crypto.sign('sha256', Buffer.from(`${h}.${c}`), { key: chave, dsaEncoding: 'ieee-p1363' });
  return `${h}.${c}.${b64u(s)}`;
}

const SP = { timeZone: 'America/Sao_Paulo' };
const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Texto do aviso. Nada de telefone ou endereço da cliente: os detalhes ficam no painel.
function montarAviso(a) {
  if (a.tipo === 'teste') {
    return { titulo: '🔔 Teste de aviso', corpo: 'Se você está vendo isto, os avisos de pedidos e visitas estão funcionando.', url: '/painel.html#ajustes' };
  }
  if (a.tipo === 'avaliacao') {
    const n = Math.max(1, Math.min(5, Number(a.nota) || 0));
    return { titulo: '⭐ Nova avaliação para aprovar', corpo: `${'★'.repeat(n)}${'☆'.repeat(5 - n)} · ${a.nome}${a.numero ? ` · pedido nº ${a.numero}` : ''}. Toque para ver e aprovar.`, url: '/painel.html#resumo' };
  }
  if (a.tipo === 'pedido') {
    return {
      titulo: `🛍️ Pedido nº ${a.numero} pago`,
      corpo: `${reais(a.total)} · ${a.entrega || 'entrega'}${a.conflito ? ' · ATENÇÃO: uma peça já tinha sido vendida' : ''}. Toque para ver.`,
      url: '/painel.html#pedidos',
    };
  }
  const d = new Date(a.inicio);
  const dia = d.toLocaleDateString('pt-BR', { ...SP, weekday: 'long', day: '2-digit', month: '2-digit' });
  const hora = d.toLocaleTimeString('pt-BR', { ...SP, hour: '2-digit', minute: '2-digit' }).replace(':00', 'h');
  return {
    titulo: a.pedidoNumero ? `📅 Retirada marcada` : `📅 Visita marcada`,
    corpo: `${dia}, às ${hora} · ${a.nome}${a.pedidoNumero ? ` · pedido nº ${a.pedidoNumero}` : ''}${a.peca ? ` · quer ver ${a.peca}` : ''}. Toque para ver na Agenda.`,
    url: '/painel.html#agenda',
  };
}

async function enviarPush(insc, aviso) {
  const privada = process.env.VAPID_PRIVATE_KEY;
  const r = await fetch(insc.endpoint, {
    method: 'POST',
    headers: {
      TTL: '86400',
      Urgency: 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Authorization: `vapid t=${jwtVapid(insc.endpoint, VAPID_PUBLICA, privada)}, k=${VAPID_PUBLICA}`,
    },
    body: cifrar(JSON.stringify(aviso), insc.p256dh, insc.auth),
    signal: AbortSignal.timeout(5000),
  });
  // 404/410: o celular cancelou a inscrição (trocou de aparelho, limpou o Chrome). Remove para não tentar de novo.
  if (r.status === 404 || r.status === 410) await db(`push_inscricoes?endpoint=eq.${encodeURIComponent(insc.endpoint)}`, { method: 'DELETE' });
  else if (!r.ok) throw new Error(`push ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
}

function emailAviso(aviso, siteUrl) {
  const link = `${(siteUrl || 'https://www.lausemijoias.com.br').replace(/\/$/, '')}${aviso.url}`;
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#000;padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#141414;border:1px solid #2a2a2a;font-family:Georgia,serif">
<tr><td style="padding:24px;border-bottom:1px solid #C9A84C;color:#C9A84C;font-size:22px;text-align:center">LauSemijoias</td></tr>
<tr><td style="padding:24px"><p style="margin:0 0 10px;color:#C9A84C;font-size:20px">${esc(aviso.titulo)}</p>
<p style="margin:0 0 20px;color:#d6cfc2;font-size:15px;line-height:1.6">${esc(aviso.corpo.replace(' Toque para ver na Agenda.', '').replace(' Toque para ver.', ''))}</p>
<a href="${esc(link)}" style="display:inline-block;background:#C9A84C;color:#000;padding:12px 22px;font-family:Arial,sans-serif;font-weight:bold;text-decoration:none">Abrir o painel</a></td></tr></table></body></html>`;
  return { assunto: aviso.titulo.replace(/^\S+\s/, '') + ' · LauSemijoias', html, texto: `${aviso.titulo}\n${aviso.corpo}\n${link}` };
}

// Avisa a Lau no celular e por e-mail. Nunca lança: o pedido ou a visita já estão salvos.
async function avisarLau(dados) {
  const aviso = montarAviso(dados);
  const tarefas = [];
  let aparelhos = 0;
  if (process.env.VAPID_PRIVATE_KEY) {
    tarefas.push(db('push_inscricoes?select=endpoint,p256dh,auth').then(lista =>
      Promise.allSettled(lista.map(i => enviarPush(i, aviso))).then(rs => rs.forEach(r => {
        if (r.status === 'rejected') console.error('push', r.reason); else aparelhos++;
      }))));
  }
  if (process.env.RESEND_API_KEY) tarefas.push(enviarEmail({ para: EMAIL_RESPOSTA, ...emailAviso(aviso, process.env.SITE_URL) }));
  const rs = await Promise.allSettled(tarefas);
  rs.forEach(r => r.status === 'rejected' && console.error('avisarLau', r.reason));
  return { aparelhos };
}

module.exports = { VAPID_PUBLICA, cifrar, jwtVapid, montarAviso, avisarLau };
