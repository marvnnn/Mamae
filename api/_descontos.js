// Regras de desconto da loja online: cupom criado pela Lau no painel e desconto no Pix.
// O desconto vale só para as peças (o frete não tem desconto) e as peças nunca ficam abaixo de R$ 1,00.
const round2 = (n) => Math.round(n * 100) / 100;
const brl = (n) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n).replace(/ /g, ' ');

const normalizarCodigo = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

// Dia de hoje em Brasília (AAAA-MM-DD), para comparar com a validade do cupom.
const hojeBrasilia = (agora = Date.now()) => new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);

// cupom: linha da tabela cupons (ou null). usos: pedidos pagos ou reservados com esse cupom.
function conferirCupom(cupom, subtotal, usos, hoje) {
  if (!cupom || !cupom.ativo) return { erro: 'Cupom não encontrado. Confira as letras e os números.' };
  if (cupom.valido_ate && hoje > cupom.valido_ate) return { erro: 'Este cupom venceu.' };
  if (cupom.limite_usos && usos >= cupom.limite_usos) return { erro: 'Este cupom esgotou.' };
  const minimo = Number(cupom.minimo) || 0;
  if (subtotal < minimo) return { erro: `Este cupom vale para compras a partir de ${brl(minimo)} em peças.` };
  const valor = Number(cupom.valor);
  if (cupom.tipo === 'pct') return { desconto: round2(subtotal * valor / 100), descricao: `${String(valor).replace('.', ',')}% de desconto` };
  return { desconto: round2(Math.min(valor, subtotal)), descricao: `${brl(valor)} de desconto` };
}

// Preço da peça em promoção: preco com promo_pct % de desconto, nos centavos. Sem promoção (ou valor estranho), o preço cheio.
function precoFinal(preco, promoPct) {
  const v = Number(preco) || 0, pct = Number(promoPct);
  return Number.isInteger(pct) && pct >= 1 && pct <= 90 ? round2(v * (100 - pct) / 100) : round2(v);
}

function calcularTotais({ subtotal, frete, descontoCupom = 0, pixPct = 0, pagamento }) {
  const cupom = round2(Math.min(descontoCupom, Math.max(subtotal - 1, 0)));
  const pix = pagamento === 'pix' ? round2(Math.min((subtotal - cupom) * (Number(pixPct) || 0) / 100, Math.max(subtotal - cupom - 1, 0))) : 0;
  const desconto = round2(cupom + pix);
  const pecas = round2(subtotal - desconto);
  return { descontoCupom: cupom, descontoPix: pix, desconto, pecas, total: round2(pecas + frete) };
}

// ---------- Leitura no banco (usada por api/cupom.js e api/checkout.js) ----------
async function pixDesconto() {
  const { db } = require('./_lib');
  const [r] = await db('ajustes_loja?chave=eq.pix_desconto&select=valor');
  const n = Number(r && r.valor);
  return Number.isFinite(n) && n > 0 && n <= 30 ? n : 0;
}

// Confere o cupom para estas peças. Devolve { codigo, desconto, descricao } ou { erro }.
async function cupomParaPedido(codigoDigitado, subtotal) {
  const { db } = require('./_lib');
  const codigo = normalizarCodigo(codigoDigitado);
  if (!codigo) return { erro: 'Digite o código do cupom.' };
  const [cupom] = await db(`cupons?codigo=eq.${codigo}&select=*`);
  let usos = 0;
  if (cupom && cupom.limite_usos) {
    const agora = new Date().toISOString();
    const usados = await db(`pedidos?cupom=eq.${codigo}&or=(status.in.(pago,enviado,entregue,problema),and(status.eq.aguardando_pagamento,expira_em.gt.${agora}))&select=id`);
    usos = usados.length;
  }
  const r = conferirCupom(cupom, subtotal, usos, hojeBrasilia());
  return r.erro ? r : { codigo, ...r };
}

module.exports = { precoFinal, conferirCupom, calcularTotais, normalizarCodigo, hojeBrasilia, pixDesconto, cupomParaPedido };
