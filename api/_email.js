// E-mail para a cliente quando o pagamento é confirmado (enviado pelo Resend).
// Sem RESEND_API_KEY configurada, nada é enviado e o resto do site funciona igual.
const { db, isUuid, digits, LOJA_WHATSAPP, EMAIL_RESPOSTA, EMAIL_REMETENTE } = require('./_lib');

const OURO = '#c9a24a';
const PRETO = '#0b0b0b';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const brl = (n) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
  .format(Number(n) || 0).replace(/\s/g, ' ');
const primeiroNome = (s) => String(s || '').trim().split(/\s+/)[0] || '';
const cep = (s) => { const d = digits(s); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };

// Linhas do endereço de entrega; vazio na entrega local, que é combinada pelo WhatsApp.
function enderecoLinhas(e = {}) {
  if (!e.rua) return [];
  const l1 = [e.rua, e.numero].filter(Boolean).join(', ') + (e.complemento ? ` — ${e.complemento}` : '');
  const l2 = [e.bairro, [e.cidade, e.uf].filter(Boolean).join('/')].filter(Boolean).join(', ');
  return [l1, l2, e.cep ? `CEP ${cep(e.cep)}` : ''].filter(Boolean);
}

function montarEmail(pedido, tipo, siteUrl) {
  const n = pedido.numero;
  const conflito = tipo === 'conflito';
  const itens = pedido.pedido_itens || [];
  const entrega = pedido.entrega || {};
  const retirada = entrega.servico === 'retirada';
  const end = retirada ? [] : enderecoLinhas(entrega);
  const nome = primeiroNome(pedido.cliente_nome);
  const wa = `https://wa.me/${LOJA_WHATSAPP}?text=${encodeURIComponent(`Olá, Lau! Meu pedido é o nº ${n}.`)}`;
  const base = String(siteUrl || '').replace(/\/$/, '');
  const acompanhar = `${base}/pedido?id=${pedido.id}`;
  const agendar = `${base}/agendar?pedido=${pedido.id}`;
  const podeAgendar = retirada && !conflito && pedido.id;

  const assunto = conflito
    ? `Pedido nº ${n}: uma peça não está mais disponível`
    : `Recebemos seu pedido nº ${n} · LauSemijoias`;
  const intro = conflito
    ? `Recebemos o seu pagamento, mas uma das peças do pedido não está mais disponível (ela foi vendida um pouco antes). A Lau vai entrar em contato para devolver o valor ou combinar uma troca.`
    : `Seu pagamento foi confirmado e a Lau já está separando suas peças com carinho.`;
  const ajuda = `Se precisar de alguma coisa, fale com a Lau e informe o código do pedido: nº ${n}.`;

  const linhaItem = (i) => `<tr>
      <td style="padding:10px 0;border-bottom:1px solid #2a2a2a;color:#f3efe6;font-size:15px">${esc(i.nome)}<br><span style="color:#8d8577;font-size:12px">Cód. ${esc(i.codigo)}</span></td>
      <td style="padding:10px 0;border-bottom:1px solid #2a2a2a;color:#f3efe6;font-size:15px;text-align:right;white-space:nowrap">${brl(i.preco)}</td>
    </tr>`;
  const linhaValor = (rotulo, v, forte) => `<tr>
      <td style="padding:4px 0;color:${forte ? OURO : '#b8b0a2'};font-size:${forte ? 17 : 14}px;${forte ? 'font-weight:bold' : ''}">${rotulo}</td>
      <td style="padding:4px 0;color:${forte ? OURO : '#b8b0a2'};font-size:${forte ? 17 : 14}px;text-align:right;${forte ? 'font-weight:bold' : ''}">${brl(v)}</td>
    </tr>`;

  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(assunto)}</title></head>
<body style="margin:0;padding:0;background:${PRETO}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PRETO}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141414;border:1px solid #2a2a2a;font-family:Georgia,'Times New Roman',serif">
  <tr><td style="padding:28px 28px 8px;text-align:center;border-bottom:1px solid ${OURO}">
    <div style="color:${OURO};font-size:26px;letter-spacing:2px">LauSemijoias</div>
    <div style="color:#8d8577;font-size:12px;letter-spacing:3px;padding:6px 0 18px">PRATA 925 · SEMIJOIAS</div>
  </td></tr>
  <tr><td style="padding:28px">
    <p style="margin:0 0 6px;color:#8d8577;font-size:12px;letter-spacing:2px">CÓDIGO DO PEDIDO</p>
    <p style="margin:0 0 20px;color:${OURO};font-size:30px">nº ${esc(n)}</p>
    <p style="margin:0 0 12px;color:#f3efe6;font-size:16px">${nome ? `Olá, ${esc(pedido.cliente_nome)}!` : 'Olá!'}</p>
    <p style="margin:0 0 24px;color:#d6cfc2;font-size:15px;line-height:1.6">${esc(intro)}</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itens.map(linhaItem).join('')}</table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">
      ${linhaValor('Subtotal', pedido.subtotal)}${Number(pedido.desconto) > 0 ? linhaValor(`Desconto${pedido.cupom ? ` (cupom ${pedido.cupom})` : ''}`, -Number(pedido.desconto)) : ''}${linhaValor('Frete', pedido.frete)}${linhaValor('Total', pedido.total, true)}
    </table>
    <p style="margin:24px 0 4px;color:#8d8577;font-size:12px;letter-spacing:2px">ENTREGA</p>
    <p style="margin:0;color:#d6cfc2;font-size:14px;line-height:1.6">${[entrega.nome, entrega.prazo, ...end].filter(Boolean).map(esc).join('<br>')}</p>
    ${podeAgendar ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 0"><tr><td style="border:1px solid ${OURO};border-radius:2px">
      <a href="${esc(agendar)}" style="display:inline-block;padding:12px 22px;color:${OURO};font-family:Arial,sans-serif;font-size:14px;font-weight:bold;text-decoration:none">Agendar a retirada</a>
    </td></tr></table>` : ''}
    <p style="margin:28px 0 12px;color:#d6cfc2;font-size:14px;line-height:1.6">${esc(ajuda)}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto"><tr><td style="background:${OURO};border-radius:2px">
      <a href="${esc(wa)}" style="display:inline-block;padding:14px 26px;color:${PRETO};font-family:Arial,sans-serif;font-size:14px;font-weight:bold;text-decoration:none">Falar com a Lau no WhatsApp</a>
    </td></tr></table>
    ${pedido.id ? `<p style="margin:18px 0 0;text-align:center"><a href="${esc(acompanhar)}" style="color:${OURO};font-size:13px">Acompanhar o pedido</a></p>` : ''}
  </td></tr>
  <tr><td style="padding:18px 28px;border-top:1px solid #2a2a2a;color:#6f685d;font-size:12px;text-align:center;line-height:1.6">
    LauSemijoias · Brumadinho (MG)<br>Responda este e-mail ou escreva para ${esc(EMAIL_RESPOSTA)}
  </td></tr>
</table>
</td></tr></table>
</body></html>`;

  const texto = [
    'LauSemijoias',
    '',
    `Pedido nº ${n}`,
    '',
    nome ? `Olá, ${pedido.cliente_nome}!` : 'Olá!',
    intro,
    '',
    ...itens.map(i => `- ${i.nome} (cód. ${i.codigo}): ${brl(i.preco)}`),
    '',
    `Subtotal: ${brl(pedido.subtotal)}`,
    ...(Number(pedido.desconto) > 0 ? [`Desconto${pedido.cupom ? ` (cupom ${pedido.cupom})` : ''}: -${brl(Number(pedido.desconto))}`] : []),
    `Frete: ${brl(pedido.frete)}`,
    `Total: ${brl(pedido.total)}`,
    '',
    'Entrega:',
    ...[entrega.nome, entrega.prazo, ...end].filter(Boolean),
    podeAgendar ? `Agendar a retirada: ${agendar}` : '',
    '',
    ajuda,
    `WhatsApp: ${wa}`,
    pedido.id ? `Acompanhar o pedido: ${acompanhar}` : '',
    `E-mail: ${EMAIL_RESPOSTA}`,
  ].join('\n');

  return { assunto, html, texto };
}

async function enviarEmail({ para, assunto, html, texto }) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: EMAIL_REMETENTE, to: [para], reply_to: EMAIL_RESPOSTA, subject: assunto, html, text: texto }),
    signal: AbortSignal.timeout(5000), // o webhook não pode passar do limite da Vercel
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text().catch(() => '')).slice(0, 300)}`);
}

// Chamada pelo webhook depois de confirmar_pagamento. Nunca lança: o pedido já está confirmado.
async function notificarCliente(pedidoId, resultado) {
  if (resultado !== 'ok' && resultado !== 'conflito') return;
  if (!process.env.RESEND_API_KEY || !isUuid(pedidoId)) return;
  try {
    const rows = await db(`pedidos?id=eq.${pedidoId}&select=id,numero,cliente_nome,cliente_email,subtotal,frete,total,desconto,cupom,entrega,pedido_itens(codigo,nome,preco)`);
    const pedido = rows && rows[0];
    if (!pedido || !pedido.cliente_email) return;
    const email = montarEmail(pedido, resultado, process.env.SITE_URL);
    await enviarEmail({ para: pedido.cliente_email, ...email });
  } catch (e) {
    console.error('email', e);
  }
}

// Lembrete enviado na véspera da visita (retirada ou para ver as peças).
function montarLembrete(v) {
  const SP = { timeZone: 'America/Sao_Paulo' };
  const quando = new Date(v.inicio).toLocaleDateString('pt-BR', { ...SP, weekday: 'long', day: 'numeric', month: 'numeric' });
  const hora = new Date(v.inicio).toLocaleTimeString('pt-BR', { ...SP, hour: '2-digit', minute: '2-digit' }).replace(':00', 'h');
  const oque = v.pedidos && v.pedidos.numero ? `retirada do pedido nº ${v.pedidos.numero}` : 'visita';
  const nome = primeiroNome(v.nome);
  const wa = `https://wa.me/${LOJA_WHATSAPP}?text=${encodeURIComponent(`Olá, Lau! Tenho uma ${oque} amanhã (${quando}), às ${hora}. Pode me mandar o endereço?`)}`;
  const assunto = `Lembrete: sua ${oque} é amanhã, às ${hora} · LauSemijoias`;
  const corpo = `Passando para lembrar da sua ${oque} com a Lau, em Brumadinho: amanhã, ${quando}, às ${hora}.${v.peca ? ` A Lau vai separar a peça ${v.peca} para você ver (se ela não tiver sido vendida até lá).` : ''}`;
  const dica = 'Ainda não tem o endereço, ou precisa mudar o horário? Fale com a Lau pelo WhatsApp.';
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(assunto)}</title></head>
<body style="margin:0;padding:0;background:${PRETO}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PRETO}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141414;border:1px solid #2a2a2a;font-family:Georgia,'Times New Roman',serif">
  <tr><td style="padding:28px 28px 8px;text-align:center;border-bottom:1px solid ${OURO}">
    <div style="color:${OURO};font-size:26px;letter-spacing:2px">LauSemijoias</div>
    <div style="color:#8d8577;font-size:12px;letter-spacing:3px;padding:6px 0 18px">PRATA 925 · SEMIJOIAS</div>
  </td></tr>
  <tr><td style="padding:28px">
    <p style="margin:0 0 6px;color:#8d8577;font-size:12px;letter-spacing:2px">AMANHÃ</p>
    <p style="margin:0 0 20px;color:${OURO};font-size:26px;text-transform:capitalize">${esc(quando)}, às ${esc(hora)}</p>
    <p style="margin:0 0 12px;color:#f3efe6;font-size:16px">${nome ? `Olá, ${esc(v.nome)}!` : 'Olá!'}</p>
    <p style="margin:0 0 20px;color:#d6cfc2;font-size:15px;line-height:1.6">${esc(corpo)}</p>
    <p style="margin:0 0 20px;color:#d6cfc2;font-size:14px;line-height:1.6">${esc(dica)}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto"><tr><td style="background:${OURO};border-radius:2px">
      <a href="${esc(wa)}" style="display:inline-block;padding:14px 26px;color:${PRETO};font-family:Arial,sans-serif;font-size:14px;font-weight:bold;text-decoration:none">Falar com a Lau no WhatsApp</a>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding:18px 28px;border-top:1px solid #2a2a2a;color:#6f685d;font-size:12px;text-align:center;line-height:1.6">
    LauSemijoias · Brumadinho (MG)<br>Responda este e-mail ou escreva para ${esc(EMAIL_RESPOSTA)}
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
  const texto = ['LauSemijoias', '', nome ? `Olá, ${v.nome}!` : 'Olá!', corpo, '', dica, `WhatsApp: ${wa}`, `E-mail: ${EMAIL_RESPOSTA}`].join('\n');
  return { assunto, html, texto };
}

// Convite para avaliar a compra, enviado depois que o pedido chega (api/lembretes.js).
function montarConviteAvaliacao(p, siteUrl) {
  const base = String(siteUrl || 'https://www.lausemijoias.com.br').replace(/\/$/, '');
  const link = `${base}/avaliar?pedido=${p.id}`;
  const nome = primeiroNome(p.cliente_nome);
  const pecas = (p.pedido_itens || []).map(i => i.nome).filter(Boolean);
  const assunto = `Como ficaram suas joias? Avalie o pedido nº ${p.numero} · LauSemijoias`;
  const corpo = 'Esperamos que você esteja amando suas peças! Conta pra gente como foi: sua avaliação leva menos de um minuto e ajuda outras clientes a escolher.';
  const estrelas = [1, 2, 3, 4, 5].map(n => `<a href="${esc(link)}&amp;nota=${n}" style="color:${OURO};font-size:30px;text-decoration:none;padding:0 3px">★</a>`).join('');
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(assunto)}</title></head>
<body style="margin:0;padding:0;background:${PRETO}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PRETO}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141414;border:1px solid #2a2a2a;font-family:Georgia,'Times New Roman',serif">
  <tr><td style="padding:28px 28px 8px;text-align:center;border-bottom:1px solid ${OURO}">
    <div style="color:${OURO};font-size:26px;letter-spacing:2px">LauSemijoias</div>
    <div style="color:#8d8577;font-size:12px;letter-spacing:3px;padding:6px 0 18px">PRATA 925 · SEMIJOIAS</div>
  </td></tr>
  <tr><td style="padding:28px;text-align:center">
    <p style="margin:0 0 12px;color:#f3efe6;font-size:18px">${nome ? `Olá, ${esc(nome)}!` : 'Olá!'}</p>
    <p style="margin:0 0 18px;color:#d6cfc2;font-size:15px;line-height:1.6">${esc(corpo)}</p>
    ${pecas.length ? `<p style="margin:0 0 18px;color:#8d8577;font-size:13px">Pedido nº ${esc(p.numero)}: ${esc(pecas.join(', '))}</p>` : ''}
    <p style="margin:0 0 6px;color:#8d8577;font-size:12px;letter-spacing:2px">QUANTAS ESTRELAS?</p>
    <div style="margin:0 0 22px">${estrelas}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto"><tr><td style="background:${OURO};border-radius:2px">
      <a href="${esc(link)}" style="display:inline-block;padding:14px 26px;color:${PRETO};font-family:Arial,sans-serif;font-size:14px;font-weight:bold;text-decoration:none">Avaliar minha compra</a>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding:18px 28px;border-top:1px solid #2a2a2a;color:#6f685d;font-size:12px;text-align:center;line-height:1.6">
    LauSemijoias · Brumadinho (MG)<br>Algum problema com o pedido? Responda este e-mail ou escreva para ${esc(EMAIL_RESPOSTA)}
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
  const texto = ['LauSemijoias', '', nome ? `Olá, ${nome}!` : 'Olá!', corpo, '', `Avaliar o pedido nº ${p.numero}: ${link}`, `Algum problema? ${EMAIL_RESPOSTA}`].join('\n');
  return { assunto, html, texto };
}

// Moldura preta e dourada dos e-mails novos (aviso de peça nova e sacola esquecida).
function moldura(assunto, miolo, rodape) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(assunto)}</title></head>
<body style="margin:0;padding:0;background:${PRETO}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PRETO}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141414;border:1px solid #2a2a2a;font-family:Georgia,'Times New Roman',serif">
  <tr><td style="padding:28px 28px 8px;text-align:center;border-bottom:1px solid ${OURO}">
    <div style="color:${OURO};font-size:26px;letter-spacing:2px">LauSemijoias</div>
    <div style="color:#8d8577;font-size:12px;letter-spacing:3px;padding:6px 0 18px">PRATA 925 · SEMIJOIAS</div>
  </td></tr>
  <tr><td style="padding:28px">${miolo}</td></tr>
  <tr><td style="padding:18px 28px;border-top:1px solid #2a2a2a;color:#6f685d;font-size:12px;text-align:center;line-height:1.6">
    LauSemijoias · Brumadinho (MG)<br>${esc(rodape)}
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

// Cartões das peças (foto, nome, preço), cada um com link para a peça na loja.
function cartoesPecas(pecas, link) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${pecas.map(p => `<tr>
      <td width="76" style="padding:10px 12px 10px 0;border-bottom:1px solid #2a2a2a;vertical-align:middle">${(p.fotos || [])[0]
        ? `<a href="${esc(link(p))}"><img src="${esc(p.fotos[0])}" width="64" height="64" alt="" style="display:block;width:64px;height:64px;object-fit:cover;border:1px solid #2a2a2a"></a>`
        : `<div style="width:64px;height:64px;border:1px solid #2a2a2a"></div>`}</td>
      <td style="padding:10px 0;border-bottom:1px solid #2a2a2a;vertical-align:middle"><a href="${esc(link(p))}" style="color:#f3efe6;font-size:15px;text-decoration:none">${esc(p.nome)}</a><br><span style="color:#8d8577;font-size:12px">Cód. ${esc(p.codigo)}</span></td>
      <td style="padding:10px 0;border-bottom:1px solid #2a2a2a;color:${OURO};font-size:15px;text-align:right;white-space:nowrap;vertical-align:middle">${brl(p.preco)}</td>
    </tr>`).join('')}</table>`;
}

const botao = (href, texto) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px auto 0"><tr><td style="background:${OURO};border-radius:2px">
      <a href="${esc(href)}" style="display:inline-block;padding:14px 26px;color:${PRETO};font-family:Arial,sans-serif;font-size:14px;font-weight:bold;text-decoration:none">${esc(texto)}</a>
    </td></tr></table>`;

// "Me avise de peças parecidas": chegou peça nova do tipo que a cliente pediu. Enviado uma vez (api/lembretes.js).
function montarAvisoPeca(pecas, siteUrl) {
  const base = String(siteUrl || 'https://www.lausemijoias.com.br').replace(/\/$/, '');
  const link = (p) => `${base}/peca/${encodeURIComponent(p.codigo)}`;
  const assunto = pecas.length === 1 ? `Chegou: ${pecas[0].nome} · LauSemijoias` : `Chegaram ${pecas.length} peças novas para você · LauSemijoias`;
  const corpo = 'Você pediu para a gente avisar quando chegasse uma peça parecida com a que já tinha sido vendida. A Lau acabou de cadastrar:';
  const fim = 'Cada peça é única: quando alguém compra, ela sai da vitrine. Este é o único aviso que você recebe sobre esse pedido.';
  const miolo = `
    <p style="margin:0 0 18px;color:#d6cfc2;font-size:15px;line-height:1.6">${esc(corpo)}</p>
    ${cartoesPecas(pecas, link)}
    ${botao(pecas.length === 1 ? link(pecas[0]) : `${base}/#colecao`, pecas.length === 1 ? 'Ver a peça' : 'Ver as peças')}
    <p style="margin:22px 0 0;color:#8d8577;font-size:13px;line-height:1.6;text-align:center">${esc(fim)}</p>`;
  const html = moldura(assunto, miolo, `Dúvidas? Responda este e-mail ou escreva para ${EMAIL_RESPOSTA}`);
  const texto = ['LauSemijoias', '', corpo, '', ...pecas.map(p => `- ${p.nome} (cód. ${p.codigo}): ${brl(p.preco)} · ${link(p)}`), '', fim].join('\n');
  return { assunto, html, texto };
}

// Sacola esquecida: a cliente digitou o e-mail na finalização e não pagou. Enviado uma vez (api/lembretes.js).
function montarLembreteSacola(sacola, pecas, siteUrl) {
  const base = String(siteUrl || 'https://www.lausemijoias.com.br').replace(/\/$/, '');
  const voltar = `${base}/#sacola=${pecas.map(p => p.id).join(',')}`;
  const link = (p) => `${base}/peca/${encodeURIComponent(p.codigo)}`;
  const nome = primeiroNome(sacola.nome);
  const assunto = pecas.length === 1 ? `${pecas[0].nome} ainda está esperando por você · LauSemijoias` : 'Suas peças ainda estão na sacola · LauSemijoias';
  const corpo = `${pecas.length === 1 ? 'A peça que você escolheu ainda está' : 'As peças que você escolheu ainda estão'} à venda, mas a sacola não reserva: cada peça é única e sai da vitrine quando alguém compra.`;
  const fim = 'Este é o único lembrete que mandamos sobre esta sacola.';
  const miolo = `
    <p style="margin:0 0 12px;color:#f3efe6;font-size:16px">${nome ? `Olá, ${esc(nome)}!` : 'Olá!'}</p>
    <p style="margin:0 0 18px;color:#d6cfc2;font-size:15px;line-height:1.6">${esc(corpo)}</p>
    ${cartoesPecas(pecas, link)}
    ${botao(voltar, 'Voltar para a sacola')}
    <p style="margin:22px 0 0;color:#8d8577;font-size:13px;line-height:1.6;text-align:center">${esc(fim)}</p>`;
  const html = moldura(assunto, miolo, `Ficou alguma dúvida? Responda este e-mail ou escreva para ${EMAIL_RESPOSTA}`);
  const texto = ['LauSemijoias', '', nome ? `Olá, ${nome}!` : 'Olá!', corpo, '', ...pecas.map(p => `- ${p.nome} (cód. ${p.codigo}): ${brl(p.preco)}`), '', `Voltar para a sacola: ${voltar}`, '', fim].join('\n');
  return { assunto, html, texto };
}

module.exports = { montarEmail, enviarEmail, notificarCliente, montarLembrete, montarConviteAvaliacao, montarAvisoPeca, montarLembreteSacola };
