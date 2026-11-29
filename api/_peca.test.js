// Testes da página de compartilhamento da peça e do sitemap. Rodar com: node --test api/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { paginaPeca, sitemap, linkPeca } = require('./_peca');

const INDEX = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const PECA = { codigo: 'BR-12', nome: 'Brinco "Gota" <Prata>', tipo: 'Brinco', material: 'Prata 925', descricao: 'Leve.', preco: 89.9, fotos: ['https://x.supabase.co/storage/v1/object/public/fotos/a.jpg'], status: 'disponivel', atualizado_em: '2026-11-20T10:00:00Z' };

test('troca título, descrição e foto da prévia pela peça', () => {
  const h = paginaPeca(INDEX, PECA, 'https://www.lausemijoias.com.br');
  assert.match(h, /<title>Brinco &quot;Gota&quot; &lt;Prata&gt; · R\$ 89,90 · LauSemijoias<\/title>/);
  assert.match(h, /<meta property="og:image" content="https:\/\/x\.supabase\.co\/storage\/v1\/object\/public\/fotos\/a\.jpg">/);
  assert.match(h, /<meta property="og:url" content="https:\/\/www\.lausemijoias\.com\.br\/peca\/BR-12">/);
  assert.match(h, /<link rel="canonical" href="https:\/\/www\.lausemijoias\.com\.br\/peca\/BR-12">/);
  assert.match(h, /<meta property="og:type" content="product">/);
  assert.doesNotMatch(h, /og:image:width/);
  assert.doesNotMatch(h, /id="ldLoja"/);
  assert.match(h, /<base href="\/">/);
  assert.ok(!h.includes('lausemijoias-link.jpg" >'));
});

test('JSON-LD não fecha a tag <script> e marca a disponibilidade', () => {
  const h = paginaPeca(INDEX, { ...PECA, nome: '</script><script>alert(1)</script>' }, '');
  const ld = h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
  assert.ok(!ld.includes('</script'));
  const o = JSON.parse(ld);
  assert.strictEqual(o['@type'], 'Product');
  assert.strictEqual(o.offers.availability, 'https://schema.org/InStock');
  assert.strictEqual(o.offers.price, '89.90');
  const vendida = JSON.parse(paginaPeca(INDEX, { ...PECA, status: 'vendido' }, '').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.strictEqual(vendida.offers.availability, 'https://schema.org/SoldOut');
});

test('sem foto, mantém a imagem da loja', () => {
  const h = paginaPeca(INDEX, { ...PECA, fotos: [] }, '');
  assert.match(h, /lausemijoias-link\.jpg/);
});

test('o código vai codificado no link e no script', () => {
  assert.strictEqual(linkPeca('A B/1', 'https://s.com/'), 'https://s.com/peca/A%20B%2F1');
  const h = paginaPeca(INDEX, { ...PECA, codigo: "x');alert(1)//" }, '');
  assert.match(h, /encodeURIComponent\("x'\);alert\(1\)\/\/"\)/);
});

test('sitemap com a loja e as peças', () => {
  const x = sitemap([{ codigo: 'BR-12', atualizado_em: '2026-11-20T10:00:00Z' }, { codigo: 'A&B', atualizado_em: '2026-11-21T10:00:00Z' }], 'https://www.lausemijoias.com.br');
  assert.match(x, /<loc>https:\/\/www\.lausemijoias\.com\.br\/<\/loc><lastmod>2026-11-21<\/lastmod>/);
  assert.match(x, /<loc>https:\/\/www\.lausemijoias\.com\.br\/peca\/BR-12<\/loc><lastmod>2026-11-20<\/lastmod>/);
  assert.match(x, /\/peca\/A%26B/);
});

test('peça em promoção: título com o preço da promoção e descrição com o preço cheio', () => {
  const h = paginaPeca(INDEX, { ...PECA, preco: 82.71, preco_cheio: 89.9, promo_pct: 8 }, 'https://www.lausemijoias.com.br');
  assert.match(h, /<title>[^<]*R\$ 82,71 · LauSemijoias<\/title>/);
  assert.match(h, /Em promoção: de R\$ 89,90 por R\$ 82,71 \(8% off\)/);
  assert.match(h, /"price":"82.71"/);
});
