/* Husanboy Teacher sayti. Muallif: Qosimov Husanboy Madaminjon o'g'li */
(function () {
  "use strict";
  var API = String(window.HT_API || "").replace(/\/$/, ""), $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var num = function (n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); };
  // Sayt boshqa joyda tursa, ilova va hujjatlar server manzilidan ochiladi
  if (API) { $$("[data-app]").forEach(function (a) { a.href = API + "/app/" + (a.getAttribute("data-app") || ""); }); $$("[data-srv]").forEach(function (a) { a.href = API + a.getAttribute("data-srv"); }); }
  $("[data-yil]").textContent = new Date().getFullYear();

  /* ---- serverdagi sozlamalar: sinov kunlari, narxlar, Play Market ---- */
  fetch(API + "/api/public/info").then(function (r) { return r.ok ? r.json() : Promise.reject(); }).then(function (d) {
    if (d.solo_trial_days > 0) $("[data-sinov]").textContent = d.solo_trial_days + " kun bepul sinash";
    if (d.play) { var p = $("[data-play]"); p.href = d.play; p.hidden = false; }
    var t = [];
    if (d.book_price > 0) t.push("Har qismi " + num(d.book_price) + " so'm, lug'at daftari bilan.");
    if (d.book_first > 0) t.push("Kitobdagi QR kod orqali ilovaning birinchi oyi " + num(d.book_first) + " so'm.");
    if (t.length) { var n = $("[data-narx]"); n.textContent = t.join(" "); n.hidden = false; }
    if (d.trial_days > 0) { var m = $("[data-markaz-sinov]"); m.textContent = d.trial_days + " kun bepul sinab ko'rasiz."; m.hidden = false; }
    if (d.prices) {
      var j = $("[data-jadval]"), from = 1;
      j.innerHTML = d.prices.tiers.map(function (x) { var s = "<p><span>" + (x.upto ? from + "–" + x.upto + " o'quvchi" : from + " va undan ko'p") + "</span><b>" + num(x.price) + " so'm</b></p>"; from = (x.upto || 0) + 1; return s; }).join("") + "<p><span>Yakka ustoz</span><b>" + num(d.prices.teacher) + " so'm</b></p><small>1 o'quvchi uchun, 30 kunga</small>";
      j.hidden = false;
    }
  }).catch(function () { /* server javob bermasa sahifa o'z matni bilan turadi */ });

  /* ---- oynalar ---- */
  var open = function (d) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); };
  $$("dialog").forEach(function (d) { d.addEventListener("click", function (e) { if (e.target === d) d.close(); }); });
  $("[data-muallif]").onclick = function () { open($("#muallif")); };

  /* ---- ariza va kitob buyurtmasi ---- */
  var dlg = $("#ariza"), f = $(".f", dlg), done = $(".tayyor", dlg), err = $(".xato", dlg), mode = "markaz";
  $("[data-ktanla]").innerHTML = ["A1", "A2", "B1", "B2"].map(function (l) { return [1, 2].map(function (q) { return '<label><input type="checkbox" name="book" value="' + l + ", " + q + '-qism"><span>' + l + ", " + q + "-qism</span></label>"; }).join(""); }).join("");
  var kind = function () { return mode === "kitob" ? "book" : f.elements.kind.value; };
  var view = function () { $$("[data-faqat]", f).forEach(function (x) { var k = x.getAttribute("data-faqat"); x.hidden = !(k === mode || (k === "center" && kind() === "center")); }); };
  var start = function (m, level) {
    mode = m; f.hidden = false; done.hidden = true; err.hidden = true; $("#ar-s").textContent = m === "kitob" ? "Kitob buyurtmasi" : "Ariza qoldirish";
    $$("[name=book]", f).forEach(function (x) { x.checked = !!level && x.value.indexOf(level + ", 1") === 0; }); view(); open(dlg);
  };
  $("[data-ariza]").onclick = function () { start("markaz"); };
  $$("[data-kitob]").forEach(function (b) { b.onclick = function () { start("kitob", b.getAttribute("data-kitob")); }; });
  f.addEventListener("change", view);
  var bad = function (t) { err.textContent = t; err.hidden = false; };
  f.onsubmit = function (e) {
    e.preventDefault(); err.hidden = true;
    var v = function (n) { return f.elements[n] ? String(f.elements[n].value || "").trim() : ""; }, b = { kind: kind(), name: v("name"), person: v("person"), phone: v("phone"), city: v("city"), students: v("students"), note: v("note"), website: v("website"), books: $$("[name=book]:checked", f).map(function (x) { return x.value; }) };
    if (b.kind === "book" && !b.books.length) return bad("Kamida bitta kitobni belgilang.");
    if (b.kind === "center" && b.name.length < 2) return bad("Markaz nomini yozing.");
    if (b.person.length < 3) return bad("Ism-familiyangizni yozing.");
    if (!/^(998)?\d{9}$/.test(b.phone.replace(/\D/g, ""))) return bad("Telefon raqamni to'liq yozing, masalan 90 123 45 67.");
    var btn = $("[type=submit]", f); btn.disabled = true; btn.textContent = "Yuborilmoqda…";
    fetch(API + "/api/public/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.message || ""); }); })
      .then(function () { f.reset(); f.hidden = true; done.hidden = false; $("button", done).focus(); })
      .catch(function (x) { bad(x && x.message && !/fetch|network|load failed/i.test(x.message) ? x.message : "Yuborilmadi. Internetni tekshiring yoki Telegramdan yozing: @Qosimov_Xusanboy"); })
      .then(function () { btn.disabled = false; btn.textContent = "Yuborish"; });
  };
})();
