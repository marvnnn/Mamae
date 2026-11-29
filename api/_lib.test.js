// Rodar com: node --test api/
const test = require('node:test');
const assert = require('node:assert');

process.env.SUPABASE_URL = 'https://x.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
const { lerProdutos } = require('./_lib');

const resposta = (status, corpo) => ({ ok: status < 400, status, text: async () => JSON.stringify(corpo) });

test('lerProdutos: aplica a promoção e guarda o preço cheio', async (t) => {
  t.mock.method(global, 'fetch', async () => resposta(200, [{ id: 'a', preco: '100.00', promo_pct: 7 }, { id: 'b', preco: '50.00', promo_pct: null }]));
  const [a, b] = await lerProdutos('id=in.(a,b)', 'id,preco');
  assert.deepStrictEqual([a.preco, a.preco_cheio, a.promo_pct], [93, 100, 7]);
  assert.deepStrictEqual([b.preco, b.preco_cheio, b.promo_pct], [50, 50, null]);
});

test('lerProdutos: sem a coluna promo_pct no banco, lê sem promoção', async (t) => {
  const urls = [];
  t.mock.method(global, 'fetch', async (url) => {
    urls.push(url);
    return /promo_pct/.test(url) ? resposta(400, { message: 'column produtos.promo_pct does not exist' }) : resposta(200, [{ id: 'a', preco: 80 }]);
  });
  const [a] = await lerProdutos('id=in.(a)', 'id,preco');
  assert.strictEqual(a.preco, 80);
  assert.strictEqual(urls.length, 2);
});

test('lerProdutos: outro erro do banco não é escondido', async (t) => {
  t.mock.method(global, 'fetch', async () => resposta(500, { message: 'fora do ar' }));
  await assert.rejects(lerProdutos('id=in.(a)', 'id,preco'), /fora do ar/);
});
