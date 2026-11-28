const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { cifrar, jwtVapid, montarAviso } = require('./_push');

const b64u = (b) => Buffer.from(b).toString('base64url');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

// Lado do celular (RFC 8291): decifra o que o servidor mandou.
function decifrar(corpo, uaEcdh, auth) {
  const salt = corpo.subarray(0, 16);
  const idlen = corpo[20];
  const asPub = corpo.subarray(21, 21 + idlen);
  const cifrado = corpo.subarray(21 + idlen);
  const shared = uaEcdh.computeSecret(asPub);
  const prkKey = hmac(auth, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cifrado.subarray(cifrado.length - 16));
  const claro = Buffer.concat([d.update(cifrado.subarray(0, cifrado.length - 16)), d.final()]);
  assert.strictEqual(claro[claro.length - 1], 2, 'delimitador do último registro');
  return claro.subarray(0, claro.length - 1).toString('utf8');
}

test('cifrar: o celular consegue decifrar a mensagem', () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const msg = JSON.stringify({ titulo: 'Pedido nº 3 pago', corpo: 'R$ 89,00 · ação' });
  const corpo = cifrar(msg, b64u(ua.getPublicKey()), b64u(auth));
  assert.strictEqual(decifrar(corpo, ua, auth), msg);
});

test('jwtVapid: assinatura ES256 válida para a chave pública', () => {
  const k = crypto.createECDH('prime256v1'); k.generateKeys();
  const pub = b64u(k.getPublicKey());
  const jwt = jwtVapid('https://fcm.googleapis.com/fcm/send/abc', pub, b64u(k.getPrivateKey()), 1800000000);
  const [h, c, s] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.strictEqual(claims.aud, 'https://fcm.googleapis.com');
  assert.strictEqual(claims.exp, 1800000000 + 12 * 3600);
  assert.match(claims.sub, /^mailto:/);
  const p = k.getPublicKey();
  const chave = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: chave, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
});

test('montarAviso: pedido pago e visita marcada', () => {
  const p = montarAviso({ tipo: 'pedido', numero: 3, total: 89, servico: 'retirada', entrega: 'Retirar com a Lau em Brumadinho' });
  assert.match(p.titulo, /Pedido nº 3 pago/);
  assert.match(p.corpo, /R\$\s?89,00/);
  assert.match(p.corpo, /Retirar/);
  assert.strictEqual(p.url, '/painel.html#pedidos');
  const v = montarAviso({ tipo: 'visita', inicio: '2026-12-01T13:00:00.000Z', nome: 'Ana', pedidoNumero: null });
  assert.match(v.titulo, /Visita marcada/);
  assert.match(v.corpo, /terça/);
  assert.match(v.corpo, /10h/);
  assert.match(v.corpo, /Ana/);
  assert.strictEqual(v.url, '/painel.html#agenda');
  const r = montarAviso({ tipo: 'visita', inicio: '2026-12-01T13:00:00.000Z', nome: 'Bia', pedidoNumero: 4 });
  assert.match(r.titulo, /Retirada marcada/);
  assert.match(r.corpo, /pedido nº 4/);
  assert.match(montarAviso({ tipo: 'teste' }).titulo, /Teste/);
  const a = montarAviso({ tipo: 'avaliacao', nota: 4, nome: 'Carla', numero: 9 });
  assert.match(a.titulo, /avaliação/i);
  assert.match(a.corpo, /★★★★☆/);
  assert.match(a.corpo, /Carla/);
  assert.strictEqual(a.url, '/painel.html#resumo');
});
