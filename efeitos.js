/* Efeitos visuais da loja: surgir ao rolar, topo com movimento e brilho, cartões que reagem ao mouse.
   Tudo é enfeite: se este arquivo falhar, a loja funciona igual. Respeita "reduzir animações" do aparelho. */
(function () {
  var raiz = document.documentElement;
  var calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (calmo || !('IntersectionObserver' in window)) return;
  raiz.classList.add('fx');

  // ---------- Surgir ao rolar ----------
  var vistos = new Set(); // cartões que já apareceram não animam de novo quando a grade é redesenhada
  var obs = new IntersectionObserver(function (entradas) {
    entradas.forEach(function (e) {
      if (!e.isIntersecting) return;
      e.target.classList.add('fx-in');
      obs.unobserve(e.target);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });

  function marcar(el, atraso) {
    if (!el || el.classList.contains('fx-rv')) return;
    el.classList.add('fx-rv');
    if (atraso) el.style.setProperty('--fx-d', atraso + 'ms');
    obs.observe(el);
  }
  function grupo(sel, passo) {
    document.querySelectorAll(sel).forEach(function (el, i) { marcar(el, i * (passo || 0)); });
  }
  grupo('.facts > div', 110);
  grupo('.col-head', 0);
  grupo('.how h2', 0);
  grupo('.how li', 140);
  grupo('.quote img, .quote > div', 160);
  grupo('.medida h2, .medida .sub', 0);
  grupo('.med-passo', 120);
  grupo('.faq h2, .faq .sub', 0);
  grupo('.faq details', 70);
  grupo('.foot-grid > *', 90);
  window.lauFx = { grupo: grupo }; // a seção de avaliações chega depois, pelo servidor

  // Cartões das peças (a loja redesenha a grade ao filtrar e ao pôr na sacola)
  var grade = document.getElementById('grid');
  function cartoes() {
    var novos = 0;
    grade.querySelectorAll('.piece').forEach(function (c) {
      var b = c.querySelector('[data-open]');
      var id = b && b.getAttribute('data-open');
      if (id && vistos.has(id)) { c.classList.add('fx-rv', 'fx-in'); return; }
      if (id) vistos.add(id);
      marcar(c, (novos++ % 4) * 90);
    });
  }
  if (grade) { new MutationObserver(cartoes).observe(grade, { childList: true }); cartoes(); }

  // ---------- Topo: foto que desliza mais devagar que a página ----------
  var topo = document.querySelector('.top');
  var fotoTopo = document.querySelector('.hero.photo .bg');
  var conteudoTopo = document.querySelector('.hero.photo .wrap');
  var pedido = false;
  function aoRolar() {
    pedido = false;
    var y = window.scrollY;
    if (topo) topo.classList.toggle('fx-rolou', y > 8);
    if (fotoTopo && y < innerHeight * 1.2) {
      fotoTopo.style.transform = 'translate3d(0,' + (y * 0.18).toFixed(1) + 'px,0)';
      if (conteudoTopo) conteudoTopo.style.opacity = Math.max(0, 1 - y / (innerHeight * 0.75)).toFixed(3);
    }
  }
  addEventListener('scroll', function () { if (!pedido) { pedido = true; requestAnimationFrame(aoRolar); } }, { passive: true });
  aoRolar();

  // ---------- Pontinhos de brilho dourado no topo ----------
  var hero = document.querySelector('.hero.photo');
  if (hero) {
    var caixa = document.createElement('div');
    caixa.className = 'fx-brilhos';
    caixa.setAttribute('aria-hidden', 'true');
    // posições pensadas para cair sobre a foto (lado direito) e algumas perto da marca
    var pontos = [[62, 18], [71, 34], [83, 22], [90, 48], [66, 62], [78, 74], [94, 12], [58, 44], [12, 22], [30, 12], [86, 86]];
    pontos.forEach(function (p, i) {
      var s = document.createElement('span');
      s.style.left = p[0] + '%';
      s.style.top = p[1] + '%';
      s.style.setProperty('--fx-d', (i * 0.73 % 5).toFixed(2) + 's');
      s.style.setProperty('--fx-s', (0.6 + (i % 3) * 0.25).toFixed(2));
      caixa.appendChild(s);
    });
    hero.appendChild(caixa);
  }

  // ---------- Cartões que inclinam e refletem a luz (só com mouse) ----------
  if (matchMedia('(hover: hover) and (pointer: fine)').matches && grade) {
    var atual = null;
    grade.addEventListener('pointermove', function (e) {
      var c = e.target.closest && e.target.closest('.case');
      if (atual && atual !== c) soltar(atual);
      if (!c) return;
      atual = c;
      var r = c.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      c.style.setProperty('--fx-mx', (x * 100).toFixed(1) + '%');
      c.style.setProperty('--fx-my', (y * 100).toFixed(1) + '%');
      c.style.transform = 'perspective(900px) rotateX(' + ((0.5 - y) * 7).toFixed(2) + 'deg) rotateY(' + ((x - 0.5) * 9).toFixed(2) + 'deg)';
    });
    grade.addEventListener('pointerleave', function () { if (atual) soltar(atual); });
    function soltar(c) { c.style.transform = ''; atual = null; }
  }
})();
