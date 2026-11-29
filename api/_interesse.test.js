// Testes das regras do "me avise" e da sacola esquecida. Rodar com: node --test api/
const test = require('node:test');
const assert = require('node:assert');
const { aVenda, avisosPorEmail, janelaSacola } = require('./_interesse');
const { montarAvisoPeca, montarLembreteSacola } = require('./_email');

test('peça à venda: disponível ou com reserva vencida', () => {
  const agora = new Date('2026-11-29T12:00:00Z');
  assert.ok(aVenda({ status: 'disponivel' }, agora));
  assert.ok(aVenda({ status: 'reservado', reservado_ate: '2026-11-29T11:00:00Z' }, agora));
  assert.ok(!aVenda({ status: 'reservado', reservado_ate: '2026-11-29T13:00:00Z' }, agora));
  assert.ok(!aVenda({ status: 'vendido' }, agora));
});

test('avisa só com peça nova do mesmo tipo, cadastrada depois do pedido, um e-mail por cliente', () => {
  const avisos = [
    { id: 'a1', email: 'ana@x.com', tipo: 'Anel', criado_em: '2026-11-10T00:00:00Z' },
    { id: 'a2', email: 'ana@x.com', tipo: 'Colar', criado_em: '2026-11-10T00:00:00Z' },
    { id: 'a3', email: 'bia@x.com', tipo: 'Anel', criado_em: '2026-11-25T00:00:00Z' },
    { id: 'a4', email: 'cris@x.com', tipo: 'Brinco', criado_em: '2026-11-01T00:00:00Z' },
  ];
  const novas = [
    { id: 'p1', tipo: 'Anel', criado_em: '2026-11-20T00:00:00Z' },
    { id: 'p2', tipo: 'Colar', criado_em: '2026-11-21T00:00:00Z' },
  ];
  const r = avisosPorEmail(avisos, novas);
  assert.strictEqual(r.length, 1);
  assert.deepStrictEqual(r[0].avisos, ['a1', 'a2']);
  assert.deepStrictEqual(r[0].pecas.map(p => p.id), ['p2', 'p1']);
});

test('janela da sacola: entre 20 horas e 4 dias', () => {
  const j = janelaSacola(new Date('2026-11-29T13:00:00Z'));
  assert.strictEqual(j.ate, '2026-11-28T17:00:00.000Z');
  assert.strictEqual(j.de, '2026-11-25T13:00:00.000Z');
});

const PECAS = [{ id: '11111111-1111-1111-1111-111111111111', codigo: 'AN-1', nome: 'Anel <Lua>', preco: 120, fotos: ['https://f/a.jpg'] }];

test('e-mail de peça nova: link da peça e texto escapado', () => {
  const m = montarAvisoPeca(PECAS, 'https://loja.com/');
  assert.match(m.assunto, /Chegou: Anel <Lua>/);
  assert.match(m.html, /https:\/\/loja\.com\/peca\/AN-1/);
  assert.match(m.html, /Anel &lt;Lua&gt;/);
  assert.ok(!m.html.includes('<Lua>'));
  assert.match(m.texto, /único aviso/);
});

test('e-mail da sacola: link devolve as peças para a sacola', () => {
  const m = montarLembreteSacola({ nome: 'Maria Souza' }, PECAS, 'https://loja.com');
  assert.match(m.html, /Olá, Maria!/);
  assert.match(m.html, /https:\/\/loja\.com\/#sacola=11111111-1111-1111-1111-111111111111/);
  assert.match(m.texto, /único lembrete/);
});
