// Regras dos e-mails de "me avise de peças parecidas" e de sacola esquecida. Puro: sem banco, sem rede.

// Peça à venda: disponível, ou reservada por um Pix que venceu.
const aVenda = (p, agora = new Date()) => p.status === 'disponivel' || (p.status === 'reservado' && new Date(p.reservado_ate) < agora);

// Junta os pedidos de aviso por e-mail: para cada um, as peças novas (cadastradas depois do pedido) do mesmo tipo.
// Devolve [{ email, avisos: [ids], pecas: [até 4 peças, mais novas primeiro] }], só para quem tem peça nova.
function avisosPorEmail(avisos, novas) {
  const porEmail = new Map();
  for (const a of avisos) {
    const achadas = novas.filter(p => p.tipo === a.tipo && new Date(p.criado_em) > new Date(a.criado_em));
    if (!achadas.length) continue;
    const g = porEmail.get(a.email) || { email: a.email, avisos: [], pecas: [] };
    g.avisos.push(a.id);
    for (const p of achadas) if (!g.pecas.some(x => x.id === p.id)) g.pecas.push(p);
    porEmail.set(a.email, g);
  }
  return [...porEmail.values()].map(g => ({
    ...g, pecas: g.pecas.sort((x, y) => String(y.criado_em).localeCompare(String(x.criado_em))).slice(0, 4),
  }));
}

// Janela do lembrete da sacola: a partir de 20 horas sem mexer, até 4 dias (depois disso não vale mais lembrar).
function janelaSacola(agora = new Date()) {
  return { ate: new Date(agora - 20 * 3600e3).toISOString(), de: new Date(agora - 4 * 864e5).toISOString() };
}

module.exports = { aVenda, avisosPorEmail, janelaSacola };
