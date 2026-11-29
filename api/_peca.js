// Página de compartilhamento de cada peça (/peca/CODIGO) e o sitemap. Puro: sem banco, sem rede.
// A página é a própria loja (index.html) com título, descrição, foto e dados da peça no <head>:
// WhatsApp, Instagram e Facebook leem esses dados para montar a prévia do link, e o Google lê o JSON-LD.
// No navegador, um script troca o endereço para /#peca-CODIGO e a loja abre a ficha da peça.

const SITE = 'https://www.lausemijoias.com.br';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// JSON dentro de <script>: "<" escapado para nenhum texto fechar a tag.
const jsonScript = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const brl = (n) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0).replace(/\s/g, ' ');
const base = (siteUrl) => String(siteUrl || SITE).replace(/\/$/, '');
const linkPeca = (codigo, siteUrl) => `${base(siteUrl)}/peca/${encodeURIComponent(codigo)}`;

const vendida = (p) => p.status === 'vendido';

function descricaoCurta(p) {
  const d = String(p.descricao || '').replace(/\s+/g, ' ').trim();
  const promo = !vendida(p) && p.promo_pct && Number(p.preco_cheio) > Number(p.preco)
    ? `Em promoção: de ${brl(p.preco_cheio)} por ${brl(p.preco)} (${p.promo_pct}% off). ` : '';
  const pre = vendida(p) ? 'Peça vendida.' : `${promo}${brl(p.preco)} no Pix ou em até 6x no cartão.`;
  return `${p.tipo} em ${p.material}. ${pre}${d ? ` ${d.length > 140 ? d.slice(0, 137) + '…' : d}` : ''} Peça única, escolhida pela Lau em Brumadinho.`;
}

function dadosProduto(p, siteUrl) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.nome,
    sku: p.codigo,
    category: p.tipo,
    material: p.material,
    description: String(p.descricao || '').trim() || `${p.tipo} em ${p.material}.`,
    image: (p.fotos || []).slice(0, 6),
    brand: { '@type': 'Brand', name: 'LauSemijoias' },
    offers: {
      '@type': 'Offer',
      url: linkPeca(p.codigo, siteUrl),
      price: Number(p.preco).toFixed(2),
      priceCurrency: 'BRL',
      itemCondition: 'https://schema.org/NewCondition',
      availability: vendida(p) ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock',
      seller: { '@type': 'Organization', name: 'LauSemijoias' },
    },
  };
}

// Troca o <head> da loja pelos dados da peça. indexHtml é o index.html publicado.
function paginaPeca(indexHtml, p, siteUrl) {
  const url = linkPeca(p.codigo, siteUrl);
  const titulo = `${p.nome}${vendida(p) ? ' (vendida)' : ` · ${brl(p.preco)}`} · LauSemijoias`;
  const desc = descricaoCurta(p);
  const foto = (p.fotos || [])[0];
  const troca = (re, novo) => { indexHtml = indexHtml.replace(re, novo); };

  troca(/<title>[\s\S]*?<\/title>/, `<title>${esc(titulo)}</title>`);
  troca(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`);
  troca(/<meta property="og:type" content="[^"]*">/, '<meta property="og:type" content="product">');
  troca(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${esc(url)}">`);
  troca(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(titulo)}">`);
  troca(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`);
  troca(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(url)}">`);
  // Dados da loja (JSON-LD da página inicial) saem: aqui o assunto é a peça.
  troca(/<script type="application\/ld\+json" id="ldLoja">[\s\S]*?<\/script>/, '');
  if (foto) {
    // Foto da peça no lugar da imagem da loja (tamanho, tipo e texto alternativo também mudam).
    troca(/<meta property="og:image:(type|width|height)" content="[^"]*">\s*/g, '');
    troca(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${esc(foto)}">`);
    troca(/<meta property="og:image:secure_url" content="[^"]*">/, `<meta property="og:image:secure_url" content="${esc(foto)}">`);
    troca(/<meta property="og:image:alt" content="[^"]*">/, `<meta property="og:image:alt" content="${esc(p.nome)}">`);
    troca(/<meta name="twitter:image" content="[^"]*">/, `<meta name="twitter:image" content="${esc(foto)}">`);
  }
  const extra = [
    // A página é servida em /peca/CODIGO: com a base em "/", imagens e scripts relativos continuam achando os arquivos.
    '<base href="/">',
    `<meta property="product:price:amount" content="${Number(p.preco).toFixed(2)}">`,
    '<meta property="product:price:currency" content="BRL">',
    `<meta property="product:availability" content="${vendida(p) ? 'out of stock' : 'in stock'}">`,
    `<script type="application/ld+json">${jsonScript(dadosProduto(p, siteUrl))}</script>`,
    // Antes de a loja carregar, o endereço vira /#peca-CODIGO: é por ele que a loja abre a ficha.
    `<script>history.replaceState(null, '', '/#peca-' + encodeURIComponent(${jsonScript(String(p.codigo))}));</script>`,
  ].join('\n  ');
  troca(/<meta charset="UTF-8">/, `<meta charset="UTF-8">\n  ${extra}`);
  return indexHtml;
}

// Sitemap: página inicial e uma página por peça à venda.
function sitemap(pecas, siteUrl) {
  const b = base(siteUrl);
  const url = (loc, mod) => `  <url><loc>${esc(loc)}</loc>${mod ? `<lastmod>${String(mod).slice(0, 10)}</lastmod>` : ''}</url>`;
  const recente = pecas.reduce((m, p) => (p.atualizado_em > m ? p.atualizado_em : m), '');
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    url(`${b}/`, recente),
    url(`${b}/agendar`),
    ...pecas.map(p => url(linkPeca(p.codigo, siteUrl), p.atualizado_em)),
    '</urlset>', ''].join('\n');
}

module.exports = { paginaPeca, sitemap, linkPeca, dadosProduto, jsonScript };
