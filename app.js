(function () {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  var OFFER_GROUPS = [
    { key: "sub", label: "Abonament", types: [0], title: "W abonamencie" },
    { key: "free", label: "Darmowe", types: [1, 2], title: "Za darmo (także z reklamami)" },
    { key: "rent", label: "Wypożyczenie", types: [3], title: "Do wypożyczenia" },
    { key: "buy", label: "Zakup", types: [4], title: "Do kupienia" }
  ];
  var TYPE_LABEL = ["abonament", "za darmo", "z reklamami", "wypożyczenie", "zakup"];
  var S = { items: [], providers: [], q: "", kind: "all", offers: new Set(), provs: new Set(), sort: "pop", limit: 60, showAllProv: false };
  var chunkCache = {};
  var ALL_FILTER_TYPES = [0, 1, 2, 3, 4];

  function norm(s) {
    return String(s || "").toLowerCase().replace(/ł/g, "l").replace(/ø/g, "o").replace(/ß/g, "ss").replace(/đ/g, "d")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function poster(p, w) { return p ? "https://images.justwatch.com/poster/" + p + "/s" + (w || 166) + "/p.webp" : ""; }
  function provName(i) { return S.providers[i].name; }
  function fmtDate(iso) {
    var d = new Date(iso); if (isNaN(d)) return "";
    return d.toLocaleString("pl-PL", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" });
  }

  // ---------- dane ----------
  fetch("data/index.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
    S.providers = d.providers;
    S.items = d.items.map(function (a) {
      return { id: (a[4] ? "ts" : "tm") + a[0], title: a[1], orig: a[2], year: a[3], type: a[4], poster: a[5], imdb: a[6], date: a[7], chunk: a[0] % d.chunks, offers: a[8],
        n: norm(a[1] + " " + a[2]), nt: norm(a[1]), no: norm(a[2]) };
    });
    S.items.forEach(function (it, i) { it.rank = i; });
    $("#meta").innerHTML = "Katalog zaktualizowano: <strong>" + esc(fmtDate(d.updated)) + "</strong> (czas polski) • " + d.count.toLocaleString("pl-PL") + " tytułów • źródło: JustWatch";
    S.today = (function () { var n = new Date(); return n.getFullYear() * 10000 + (n.getMonth() + 1) * 100 + n.getDate(); })();
    buildFilters();
    readHash();
    render();
    window.addEventListener("hashchange", readHash);
  }).catch(function (e) {
    $("#meta").textContent = "Nie udało się wczytać katalogu. Odśwież stronę.";
    console.error(e);
  });

  // ---------- filtry ----------
  function chip(label, pressed, onclick, extra) {
    var b = document.createElement("button"); b.type = "button"; b.className = "chip" + (extra ? " " + extra : "");
    b.setAttribute("aria-pressed", pressed ? "true" : "false"); b.innerHTML = label; b.addEventListener("click", onclick); return b;
  }
  function provCounts() {
    var c = {};
    S.items.forEach(function (it) { var seen = {}; it.offers.forEach(function (o) { var p = o >> 3; if (!seen[p]) { seen[p] = 1; c[p] = (c[p] || 0) + 1; } }); });
    return c;
  }
  function buildFilters() {
    var f = $("#f-type"); f.innerHTML = "";
    [["all", "Filmy i seriale"], ["0", "Filmy"], ["1", "Seriale"]].forEach(function (k) {
      f.appendChild(chip(k[1], S.kind === k[0], function () { S.kind = k[0]; S.limit = 60; buildFilters(); render(); }));
    });
    var o = $("#f-offer"); o.innerHTML = "";
    OFFER_GROUPS.forEach(function (g) {
      o.appendChild(chip(g.label, S.offers.has(g.key), function () { S.offers.has(g.key) ? S.offers.delete(g.key) : S.offers.add(g.key); S.limit = 60; buildFilters(); render(); }));
    });
    var p = $("#f-prov"); p.innerHTML = "";
    if (!S.pc) { S.pc = provCounts(); S.porder = Object.keys(S.pc).map(Number).sort(function (a, b) { return S.pc[b] - S.pc[a]; }); }
    var shown = S.showAllProv ? S.porder : S.porder.slice(0, 12);
    shown.forEach(function (pi) {
      p.appendChild(chip(esc(provName(pi)) + " <small>" + S.pc[pi] + "</small>", S.provs.has(pi), function () { S.provs.has(pi) ? S.provs.delete(pi) : S.provs.add(pi); S.limit = 60; buildFilters(); render(); }));
    });
    S.provs.forEach(function (pi) { if (shown.indexOf(pi) < 0) p.appendChild(chip(esc(provName(pi)), true, function () { S.provs.delete(pi); buildFilters(); render(); })); });
    if (S.porder.length > 12) p.appendChild(chip(S.showAllProv ? "Mniej serwisów" : "Więcej serwisów (" + (S.porder.length - 12) + ")", false, function () { S.showAllProv = !S.showAllProv; buildFilters(); }, "more-prov"));
    $("#sort").value = S.sort;
    $("#reset").hidden = !hasFilters();
  }
  function hasFilters() { return S.kind !== "all" || S.offers.size || S.provs.size || S.sort !== "pop"; }
  $("#sort").addEventListener("change", function (e) { S.sort = e.target.value; S.limit = 60; buildFilters(); render(); });
  $("#reset").addEventListener("click", function () { S.kind = "all"; S.offers.clear(); S.provs.clear(); S.sort = "pop"; S.limit = 60; buildFilters(); render(); });

  function allowedTypes() {
    if (!S.offers.size) return null;
    var t = {}; OFFER_GROUPS.forEach(function (g) { if (S.offers.has(g.key)) g.types.forEach(function (x) { t[x] = 1; }); }); return t;
  }
  function matchesFilters(it) {
    if (S.kind !== "all" && String(it.type) !== S.kind) return false;
    var at = allowedTypes(), hasP = S.provs.size > 0;
    if (!at && !hasP) return true;
    for (var i = 0; i < it.offers.length; i++) {
      var o = it.offers[i], p = o >> 3, t = o & 7;
      if (at && !at[t]) continue;
      if (hasP && !S.provs.has(p)) continue;
      return true;
    }
    return false;
  }
  function relevantOffers(it) {
    var at = allowedTypes(), hasP = S.provs.size > 0;
    return it.offers.filter(function (o) { return (!at || at[o & 7]) && (!hasP || S.provs.has(o >> 3)); });
  }

  // ---------- szukanie ----------
  function search(q, limit, filtered) {
    var toks = norm(q).split(" ").filter(Boolean);
    var res = [];
    for (var i = 0; i < S.items.length; i++) {
      var it = S.items[i];
      if (filtered && !matchesFilters(it)) continue;
      var score = 0, ok = true;
      for (var k = 0; k < toks.length; k++) {
        var t = toks[k], s = 0;
        if (it.nt === toks.join(" ")) s = 100;
        else if (it.nt.indexOf(t) === 0) s = 60;
        else if (it.n.indexOf(" " + t) >= 0 || it.n.indexOf(t) === 0) s = 40;
        else if (t.length >= 3 && it.n.indexOf(t) >= 0) s = 10;
        else { ok = false; break; }
        score += s;
      }
      if (ok) res.push([score, it]);
    }
    res.sort(function (a, b) { return b[0] - a[0] || a[1].rank - b[1].rank; });
    return limit ? res.slice(0, limit).map(function (r) { return r[1]; }) : res.map(function (r) { return r[1]; });
  }

  // ---------- widok ----------
  function badges(it, max) {
    var offs = relevantOffers(it);
    if (!offs.length) offs = it.offers;
    var seen = {}, out = [];
    offs.slice().sort(function (a, b) { return (a & 7) - (b & 7) || (a >> 3) - (b >> 3); }).forEach(function (o) {
      var p = o >> 3; if (seen[p]) return; seen[p] = 1; out.push(o);
    });
    var html = out.slice(0, max).map(function (o) { return '<span class="b t' + (o & 7) + '" title="' + TYPE_LABEL[o & 7] + '">' + esc(provName(o >> 3)) + "</span>"; }).join("");
    if (out.length > max) html += '<span class="b" style="border-color:#ccc;color:#555">+' + (out.length - max) + "</span>";
    return html || '<div class="none">brak ofert online</div>';
  }
  function card(it) {
    var img = it.poster ? '<img loading="lazy" decoding="async" alt="" src="' + poster(it.poster, 166) + '">' : '<div class="noposter">' + esc(it.title) + "</div>";
    return '<button type="button" class="card" data-id="' + esc(it.id) + '"><div class="poster">' + img +
      '<span class="kind">' + (it.type ? "serial" : "film") + "</span>" + (it.imdb ? '<span class="score">★ ' + it.imdb.toFixed(1) + "</span>" : "") + "</div>" +
      "<h3>" + esc(it.title) + '</h3><div class="sub">' + esc(it.year || "") + (it.orig ? " • " + esc(it.orig) : "") + '</div><div class="badges">' + badges(it, 3) + "</div></button>";
  }
  function sortItems(arr) {
    var a = arr.slice();
    if (S.sort === "new") {
      var key = function (x) { var k = x.date || x.year * 10000 + 101; return k > S.today ? 0 : k; };
      a.sort(function (x, y) { return key(y) - key(x) || x.rank - y.rank; });
    }
    else if (S.sort === "imdb") a.sort(function (x, y) { return (y.imdb || 0) - (x.imdb || 0) || x.rank - y.rank; });
    else if (S.sort === "az") a.sort(function (x, y) { return x.nt < y.nt ? -1 : x.nt > y.nt ? 1 : 0; });
    return a;
  }
  function render() {
    var app = $("#app"); $("#reset").hidden = !hasFilters();
    var q = S.q.trim();
    if (!q && !hasFilters()) return renderHome(app);
    var list = q ? search(q, 0, true) : S.items.filter(matchesFilters);
    if (!q || S.sort !== "pop") list = sortItems(list);
    var html = '<p class="count">' + (q ? "Wyniki dla „" + esc(q) + "”: " : "Znaleziono: ") + "<strong>" + list.length.toLocaleString("pl-PL") + "</strong></p>";
    if (!list.length) html += '<p class="empty">Nic nie znaleziono. Spróbuj innego tytułu albo wyczyść filtry' + (q ? ". Szukamy w katalogu najpopularniejszych tytułów – bardzo niszowego filmu może w nim nie być." : ".") + "</p>";
    else {
      html += '<div class="grid">' + list.slice(0, S.limit).map(card).join("") + "</div>";
      if (list.length > S.limit) html += '<button type="button" class="showmore" id="more">Pokaż więcej (' + (list.length - S.limit).toLocaleString("pl-PL") + ")</button>";
    }
    app.innerHTML = html;
    var m = $("#more"); if (m) m.addEventListener("click", function () { S.limit += 60; render(); });
  }
  function section(title, items, action) {
    return "<h2><span>" + title + "</span>" + (action ? '<button type="button" data-act="' + action + '">Zobacz wszystkie</button>' : "") + '</h2><div class="grid">' + items.map(card).join("") + "</div>";
  }
  function renderHome(app) {
    var recentFrom = (function () { var d = new Date(); d.setDate(d.getDate() - 120); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); })();
    var fresh = S.items.filter(function (it) { return it.date && it.date >= recentFrom && it.date <= S.today && it.offers.some(function (o) { return (o & 7) <= 2; }); }).slice(0, 12);
    var movies = S.items.filter(function (it) { return it.type === 0; }).slice(0, 12);
    var shows = S.items.filter(function (it) { return it.type === 1; }).slice(0, 12);
    app.innerHTML = (fresh.length ? section("Nowości w serwisach", fresh, "new") : "") + section("Popularne filmy", movies, "movies") + section("Popularne seriale", shows, "shows");
    app.querySelectorAll("[data-act]").forEach(function (b) {
      b.addEventListener("click", function () {
        var a = b.getAttribute("data-act");
        if (a === "new") { S.sort = "new"; S.offers = new Set(["sub", "free"]); }
        else S.kind = a === "movies" ? "0" : "1";
        S.limit = 60; buildFilters(); render(); window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }
  $("#app").addEventListener("click", function (e) {
    var c = e.target.closest(".card"); if (c) openTitle(c.getAttribute("data-id"));
  });

  // ---------- podpowiedzi ----------
  var sugg = $("#sugg"), qi = $("#q"), suggItems = [], suggSel = -1, timer = null;
  function closeSugg() { sugg.hidden = true; qi.setAttribute("aria-expanded", "false"); suggSel = -1; }
  function showSugg() {
    var q = qi.value.trim();
    if (norm(q).length < 2) { closeSugg(); return; }
    suggItems = search(q, 8, false);
    if (!suggItems.length) { sugg.innerHTML = '<li class="all" aria-disabled="true">Brak podpowiedzi</li>'; sugg.hidden = false; return; }
    sugg.innerHTML = suggItems.map(function (it, i) {
      return '<li role="option" data-i="' + i + '" aria-selected="false">' + (it.poster ? '<img alt="" loading="lazy" src="' + poster(it.poster, 166) + '">' : '<span class="ph"></span>') +
        '<span><div class="t">' + esc(it.title) + '</div><div class="s">' + (it.type ? "serial" : "film") + (it.year ? " • " + it.year : "") + (it.orig ? " • " + esc(it.orig) : "") + "</div></span></li>";
    }).join("") + '<li class="all" data-all="1">Pokaż wszystkie wyniki →</li>';
    sugg.hidden = false; qi.setAttribute("aria-expanded", "true"); suggSel = -1;
  }
  function selSugg(n) {
    var lis = sugg.querySelectorAll("li[role=option]"); if (!lis.length) return;
    suggSel = (n + lis.length) % lis.length;
    lis.forEach(function (l, i) { l.setAttribute("aria-selected", i === suggSel ? "true" : "false"); });
    lis[suggSel].scrollIntoView({ block: "nearest" });
  }
  qi.addEventListener("input", function () {
    S.q = qi.value; S.limit = 60; clearTimeout(timer);
    timer = setTimeout(function () { showSugg(); render(); }, 90);
  });
  qi.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); selSugg(suggSel + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); selSugg(suggSel - 1); }
    else if (e.key === "Enter") { e.preventDefault(); if (suggSel >= 0 && suggItems[suggSel]) { openTitle(suggItems[suggSel].id); closeSugg(); } else { closeSugg(); qi.blur(); } }
    else if (e.key === "Escape") closeSugg();
  });
  qi.addEventListener("focus", function () { if (qi.value.trim().length >= 2) showSugg(); });
  sugg.addEventListener("mousedown", function (e) { e.preventDefault(); });
  sugg.addEventListener("click", function (e) {
    var li = e.target.closest("li"); if (!li) return;
    if (li.getAttribute("data-all")) { closeSugg(); qi.blur(); return; }
    var i = li.getAttribute("data-i"); if (i != null) { openTitle(suggItems[+i].id); closeSugg(); }
  });
  document.addEventListener("click", function (e) { if (!e.target.closest(".searchbox")) closeSugg(); });

  // ---------- szczegóły ----------
  function loadChunk(n) {
    if (chunkCache[n]) return chunkCache[n];
    var name = ("00" + n).slice(-3);
    return (chunkCache[n] = fetch("data/d/" + name + ".json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }));
  }
  var modal = $("#modal"), mbody = $("#m-body"), lastFocus = null;
  function openTitle(id, fromHash) {
    var it = S.items.filter(function (x) { return x.id === id; })[0]; if (!it) return;
    lastFocus = document.activeElement;
    if (!fromHash && location.hash !== "#t/" + id) { history.pushState(null, "", "#t/" + id); }
    modal.hidden = false; document.body.style.overflow = "hidden";
    var img = it.poster ? '<img alt="Plakat: ' + esc(it.title) + '" src="' + poster(it.poster, 276) + '">' : '<div class="ph2"></div>';
    mbody.innerHTML = '<div class="det">' + img + '<div><h2 id="m-title">' + esc(it.title) + "</h2>" +
      '<div class="info">' + (it.type ? "Serial" : "Film") + (it.year ? " • " + it.year : "") + "</div>" + (it.orig ? '<div class="info">Tytuł oryginalny: ' + esc(it.orig) + "</div>" : "") +
      (it.imdb ? '<div class="info">Ocena IMDb: <strong>' + it.imdb.toFixed(1) + "</strong>/10</div>" : "") + '<div id="m-extra" class="info spin">Wczytuję szczegóły…</div></div></div><div id="m-det"></div>';
    $("#m-close").focus();
    loadChunk(it.chunk).then(function (ch) {
      var d = ch[id] || {}; var extra = [];
      if (d.age) extra.push("od lat " + esc(d.age));
      if (d.runtime) extra.push(esc(d.runtime) + " min");
      if (d.seasons) extra.push(d.seasons + (d.seasons === 1 ? " sezon" : d.seasons < 5 ? " sezony" : " sezonów"));
      var ex = $("#m-extra"); if (!ex) return; ex.className = "info"; ex.innerHTML = extra.join(" • ") + (d.genres && d.genres.length ? (extra.length ? "<br>" : "") + esc(d.genres.join(", ")) : "");
      var html = d.desc ? '<p class="desc">' + esc(d.desc) + "</p>" : "";
      var offs = d.offers || [];
      OFFER_GROUPS.forEach(function (g) {
        var list = offs.filter(function (o) { return g.types.indexOf(o[1]) >= 0; });
        if (!list.length) return;
        html += "<h4>" + g.title + '</h4><div class="offers">' + list.map(function (o) {
          var price = o[2] != null ? o[2].toFixed(2).replace(".", ",") + " zł" : (o[1] === 2 ? "z reklamami" : "");
          var inner = '<span><span class="b t' + o[1] + '">' + esc(provName(o[0])) + '</span></span><span><span class="pr">' + price + '</span> <span class="go">' + (o[3] ? "Otwórz ↗" : "") + "</span></span>";
          return o[3] ? '<a class="offer" target="_blank" rel="noopener noreferrer" href="' + esc(o[3]) + '">' + inner + "</a>" : '<div class="offer">' + inner + "</div>";
        }).join("") + "</div>";
      });
      if (!offs.length) html += '<p class="empty">Brak ofert online w Polsce.</p>';
      if (d.path) html += '<p class="jw"><a href="https://www.justwatch.com' + esc(d.path) + '" target="_blank" rel="noopener">Zobacz na JustWatch ↗</a>' + (d.imdbId ? ' • <a href="https://www.imdb.com/title/' + esc(d.imdbId) + '/" target="_blank" rel="noopener">IMDb ↗</a>' : "") + "</p>";
      $("#m-det").innerHTML = html;
    }).catch(function () { var ex = $("#m-extra"); if (ex) ex.textContent = "Nie udało się wczytać szczegółów."; });
  }
  function closeModal(fromPop) {
    if (modal.hidden) return;
    modal.hidden = true; document.body.style.overflow = "";
    if (!fromPop && /^#t\//.test(location.hash)) history.back();
    if (lastFocus && lastFocus.focus) try { lastFocus.focus(); } catch (e) {}
  }
  $("#m-close").addEventListener("click", function () { closeModal(false); });
  modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !modal.hidden) closeModal(false); });
  function readHash() {
    var m = /^#t\/(.+)$/.exec(location.hash);
    if (m) openTitle(decodeURIComponent(m[1]), true); else closeModal(true);
  }
})();
