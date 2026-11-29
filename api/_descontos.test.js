const test = require('node:test');
const assert = require('node:assert');
const { conferirCupom, calcularTotais, normalizarCodigo } = require('./_descontos');

const HOJE = '2026-11-28';
const pct = { codigo: 'LAU10', tipo: 'pct', valor: 10, minimo: 0, valido_ate: null, limite_usos: null, ativo: true };

test('normalizarCodigo: maiúsculas, sem espaços nem símbolos', () => {
  assert.strictEqual(normalizarCodigo(' lau-10 '), 'LAU10');
});

test('cupom de porcentagem e de valor fixo', () => {
  assert.deepStrictEqual(conferirCupom(pct, 200, 0, HOJE), { desconto: 20, descricao: '10% de desconto' });
  assert.deepStrictEqual(conferirCupom({ ...pct, tipo: 'valor', valor: 15 }, 200, 0, HOJE), { desconto: 15, descricao: 'R$ 15,00 de desconto' });
});

test('cupom recusado: inexistente, desligado, vencido, abaixo do mínimo, esgotado', () => {
  assert.match(conferirCupom(null, 200, 0, HOJE).erro, /não encontrado/);
  assert.match(conferirCupom({ ...pct, ativo: false }, 200, 0, HOJE).erro, /não encontrado/);
  assert.match(conferirCupom({ ...pct, valido_ate: '2026-11-27' }, 200, 0, HOJE).erro, /venceu/);
  assert.ok(!conferirCupom({ ...pct, valido_ate: '2026-11-28' }, 200, 0, HOJE).erro, 'vale até o fim do último dia');
  assert.match(conferirCupom({ ...pct, minimo: 250 }, 200, 0, HOJE).erro, /a partir de R\$ 250,00/);
  assert.match(conferirCupom({ ...pct, limite_usos: 3 }, 200, 3, HOJE).erro, /esgot/);
});

test('totais: cupom primeiro, Pix sobre o que sobrou, frete sem desconto', () => {
  const t = calcularTotais({ subtotal: 200, frete: 25, descontoCupom: 20, pixPct: 5, pagamento: 'pix' });
  assert.deepStrictEqual(t, { descontoCupom: 20, descontoPix: 9, desconto: 29, pecas: 171, total: 196 });
  const c = calcularTotais({ subtotal: 200, frete: 25, descontoCupom: 20, pixPct: 5, pagamento: 'cartao' });
  assert.deepStrictEqual(c, { descontoCupom: 20, descontoPix: 0, desconto: 20, pecas: 180, total: 205 });
});

test('totais: desconto nunca deixa as peças abaixo de R$ 1,00', () => {
  const t = calcularTotais({ subtotal: 40, frete: 0, descontoCupom: 50, pixPct: 5, pagamento: 'pix' });
  assert.strictEqual(t.pecas, 1);
  assert.strictEqual(t.total, 1);
  assert.strictEqual(t.desconto, 39);
});

test('precoFinal: promoção nos centavos, sem promoção = preço cheio', () => {
  const { precoFinal } = require('./_descontos');
  assert.strictEqual(precoFinal(89.9, 8), 82.71);
  assert.strictEqual(precoFinal(100, 10), 90);
  assert.strictEqual(precoFinal(100, null), 100);
  assert.strictEqual(precoFinal('59.90', 5), 56.91);
  assert.strictEqual(precoFinal(100, 0), 100);
  assert.strictEqual(precoFinal(100, 95), 100);
  assert.strictEqual(precoFinal(100, 7.5), 100);
});
