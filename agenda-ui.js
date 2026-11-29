/* Agenda de visitas à Lau: escolhe dia, horário e dados, e marca pela API /agenda.
   Usada na página /agendar (retirada do pedido) e na janela "Agendar visita" da loja.
   window.lauAgenda(el, { pedido, titulo, voltar }) monta a agenda dentro de el. */
(function () {
  window.lauAgenda = function (out, opts) {
    opts = opts || {};
    const CFG = window.LOJA_CONFIG || {};
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const digits = (s) => String(s || '').replace(/\D/g, '');
    const pedido = opts.pedido || '';
    const peca = pedido ? '' : String(opts.peca || '').slice(0, 120); // "CÓDIGO · Nome", quando vem da ficha da peça
    const H = opts.titulo || 'h1';
    const FORM_KEY = 'lauSemijoiasCliente';
    const salvo = (() => { try { return JSON.parse(localStorage.getItem(FORM_KEY)) || {}; } catch { return {}; } })();
    const S = { dias: [], dia: null, hora: null, nome: salvo.nome || '', whatsapp: salvo.whatsapp || '', email: salvo.email || '', enviando: false, erro: '' };
    out.classList.add('agenda');

    // Datas sempre no horário de Brasília (UTC-3).
    const dataDe = (dia) => new Date(`${dia}T12:00:00-03:00`);
    const semana = (dia) => dataDe(dia).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'America/Sao_Paulo' }).replace('.', '');
    const diaMes = (dia) => dataDe(dia).toLocaleDateString('pt-BR', { day: 'numeric', timeZone: 'America/Sao_Paulo' });
    const extenso = (dia) => dataDe(dia).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'America/Sao_Paulo' });
    const horaTxt = (h) => h.replace(':00', 'h');

    function whatsBtn(msg) {
      return CFG.whatsapp ? `<a class="btn" href="https://wa.me/${digits(CFG.whatsapp)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Falar com a Lau no WhatsApp</a>` : '';
    }

    function render() {
      if (!S.dias.length) {
        out.innerHTML = `<${H} class="ag-tit">Agenda cheia</${H}><p class="ag-lead">Não há horários livres nos próximos dias. Fale com a Lau pelo WhatsApp para combinar.</p>${whatsBtn('Olá, Lau! Quero marcar uma visita.')}`;
        return;
      }
      const dia = S.dias.find(d => d.dia === S.dia) || S.dias[0];
      S.dia = dia.dia;
      out.innerHTML = `
        ${pedido ? '<p class="ag-num">Retirada do pedido</p>' : ''}
        <${H} class="ag-tit" id="agendaTitulo">${pedido ? 'Agendar a retirada' : 'Agendar visita'}</${H}>
        <p class="ag-lead">${pedido ? 'Escolha quando vai buscar suas peças com a Lau, em Brumadinho.' : 'Venha ver as peças de perto com a Lau, em Brumadinho.'} Cada visita dura 1 hora. O endereço chega pelo WhatsApp.</p>
        ${peca ? `<div class="box ag-peca">A Lau separa para você ver: <b>${esc(peca)}</b><br><small>A visita não reserva a peça. Ela continua à venda na loja até alguém comprar.</small></div>` : ''}
        <h3 class="ag-sec">Dia</h3>
        <div class="days" role="group" aria-label="Dias disponíveis">${S.dias.map(d => `<button type="button" class="day" data-dia="${d.dia}" aria-pressed="${d.dia === S.dia}"><small>${semana(d.dia)}</small><b>${diaMes(d.dia)}</b></button>`).join('')}</div>
        <h3 class="ag-sec">Horário</h3>
        <div class="hours" role="group" aria-label="Horários livres">${dia.horas.map(h => `<button type="button" class="hour" data-hora="${h}" aria-pressed="${h === S.hora}">${horaTxt(h)}</button>`).join('')}</div>
        <h3 class="ag-sec">Seus dados</h3>
        <div class="field"><label for="agNome">Nome</label><input id="agNome" autocomplete="name" value="${esc(S.nome)}"></div>
        <div class="field"><label for="agWhats">WhatsApp</label><input id="agWhats" type="tel" inputmode="tel" autocomplete="tel" placeholder="(31) 99999-9999" value="${esc(S.whatsapp)}"></div>
        <div class="field"><label for="agEmail">E-mail</label><input id="agEmail" type="email" autocomplete="email" value="${esc(S.email)}"><p class="ag-nota">Na véspera, você recebe um lembrete por e-mail.</p></div>
        ${S.erro ? `<p class="notice warn" role="alert">${esc(S.erro)}</p>` : ''}
        <p class="ag-priv">Usamos seu nome, WhatsApp e e-mail só para combinar a visita e mandar o lembrete. Veja a <a href="/privacidade" target="_blank">política de privacidade</a>.</p>
        <button type="button" class="btn" data-marcar ${S.hora && !S.enviando ? '' : 'disabled'}>${S.enviando ? 'Marcando…' : S.hora ? `Marcar ${extenso(S.dia)}, às ${horaTxt(S.hora)}` : 'Escolha um horário'}</button>`;
    }

    async function marcar() {
      S.erro = '';
      if (S.nome.trim().length < 2) { S.erro = 'Informe seu nome.'; return render(); }
      if (digits(S.whatsapp).length < 10) { S.erro = 'Informe o WhatsApp com DDD.'; return render(); }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(S.email.trim())) { S.erro = 'Confira o e-mail: o lembrete da visita chega por ele.'; return render(); }
      S.enviando = true; render();
      try {
        const inicio = `${S.dia}T${S.hora}:00-03:00`;
        const r = await fetch(`${CFG.apiBase || '/api'}/agenda`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inicio, nome: S.nome.trim(), whatsapp: digits(S.whatsapp), email: S.email.trim(), pedido, peca }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (Array.isArray(d.dias)) { S.dias = d.dias; S.hora = null; }
          throw new Error(d.erro || 'Não foi possível marcar agora.');
        }
        localStorage.setItem(FORM_KEY, JSON.stringify({ ...salvo, nome: S.nome.trim(), whatsapp: S.whatsapp, email: S.email.trim() }));
        confirmado();
      } catch (e) {
        S.enviando = false; S.erro = e.message; render();
      }
    }

    function confirmado() {
      const quando = `${extenso(S.dia)}, às ${horaTxt(S.hora)}`;
      const msg = `Olá, Lau! Marquei uma ${pedido ? 'retirada do meu pedido' : 'visita'} para ${quando}.${peca ? ` Quero ver a peça ${peca}.` : ''} Sou ${S.nome.trim()}. Pode me mandar o endereço?`;
      const link = `https://wa.me/${digits(CFG.whatsapp)}?text=${encodeURIComponent(msg)}`;
      out.innerHTML = `
        <${H} class="ag-tit">Horário reservado</${H}>
        <div class="box"><b>${esc(quando)}</b><br>${pedido ? 'Retirada do pedido' : 'Visita'} com a Lau, em Brumadinho.${peca ? `<br>Peça: ${esc(peca)}` : ''}</div>
        <p class="ag-lead">Falta um passo: envie a mensagem para a Lau no WhatsApp. Ela responde com o endereço.</p>
        <a class="btn" href="${link}" target="_blank" rel="noopener">Enviar mensagem para a Lau</a>
        ${opts.voltar ? `<button type="button" class="btn ghost" data-voltar>Voltar para a loja</button>` : '<a class="btn ghost" href="/">Voltar para a loja</a>'}`;
      // Na janela da loja, abre o WhatsApp em outra aba para a cliente não perder a loja.
      if (opts.voltar) window.open(link, '_blank', 'noopener');
      else location.href = link;
    }

    out.addEventListener('input', (e) => {
      if (e.target.id === 'agNome') S.nome = e.target.value;
      else if (e.target.id === 'agWhats') S.whatsapp = e.target.value;
      else if (e.target.id === 'agEmail') S.email = e.target.value;
    });
    out.addEventListener('click', (e) => {
      const d = e.target.closest('[data-dia]');
      const h = e.target.closest('[data-hora]');
      if (d) { S.dia = d.dataset.dia; S.hora = null; S.erro = ''; render(); out.querySelector(`[data-dia="${S.dia}"]`).focus(); }
      else if (h) { S.hora = h.dataset.hora; S.erro = ''; render(); out.querySelector(`[data-hora="${S.hora}"]`).focus(); }
      else if (e.target.closest('[data-marcar]')) marcar();
      else if (e.target.closest('[data-voltar]') && opts.voltar) opts.voltar();
    });

    out.innerHTML = `<${H} class="ag-tit">Carregando a agenda…</${H}>`;
    (async () => {
      try {
        const r = await fetch(`${CFG.apiBase || '/api'}/agenda`);
        if (!r.ok) throw new Error();
        S.dias = (await r.json()).dias || [];
        render();
      } catch {
        out.innerHTML = `<${H} class="ag-tit">Agenda indisponível</${H}><p class="ag-lead">Não conseguimos abrir a agenda agora. Fale com a Lau pelo WhatsApp para marcar.</p>${whatsBtn('Olá, Lau! Quero marcar uma visita.')}`;
      }
    })();
  };
})();
