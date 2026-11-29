// GET /peca/CODIGO   (vercel.json → /api/peca?codigo=CODIGO)  →  a loja com a prévia e os dados da peça (ver api/_peca.js)
// GET /sitemap.xml   (vercel.json → /api/peca?sitemap=1)       →  sitemap com a página inicial e as peças à venda
const fs = require('fs');
const path = require('path');
const { db, lerProdutos } = require('./_lib');
const { paginaPeca, sitemap } = require('./_peca');

// Só colunas públicas: nunca o custo.
const CAMPOS = 'codigo,nome,tipo,material,descricao,preco,fotos,status,atualizado_em';
const ehVisivel = (p) => p.status !== 'vendido' || Date.now() - new Date(p.atualizado_em).getTime() < 60 * 864e5;

let loja = null;
async function indexHtml() {
  if (loja) return loja;
  try {
    loja = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8'); // incluído pela Vercel (vercel.json → functions)
  } catch {
    const r = await fetch(`${String(process.env.SITE_URL || 'https://www.lausemijoias.com.br').replace(/\/$/, '')}/`);
    if (!r.ok) throw new Error(`index ${r.status}`);
    loja = await r.text();
  }
  return loja;
}

module.exports = async (req, res) => {
  const q = new URL(req.url, 'http://x').searchParams;
  try {
    if (q.get('sitemap')) {
      const pecas = await db(`produtos?status=in.(disponivel,reservado)&select=codigo,atualizado_em&order=atualizado_em.desc&limit=2000`);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
      return res.end(sitemap(pecas, process.env.SITE_URL));
    }

    const codigo = String(q.get('codigo') || '').trim().slice(0, 60);
    const achadas = codigo ? await lerProdutos(`codigo=eq.${encodeURIComponent(codigo)}`, CAMPOS) : [];
    const p = achadas[0];
    if (!p || !ehVisivel(p)) {
      res.statusCode = 302;
      res.setHeader('Location', '/#colecao');
      return res.end();
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=86400');
    return res.end(paginaPeca(await indexHtml(), p, process.env.SITE_URL));
  } catch (e) {
    console.error('peca', e);
    if (q.get('sitemap')) { res.statusCode = 503; return res.end(); }
    res.statusCode = 302;
    res.setHeader('Location', '/');
    return res.end();
  }
};
