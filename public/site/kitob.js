/* Kitobdagi QR sahifasi. Muallif: Qosimov Husanboy Madaminjon o'g'li */
(function () {
  "use strict";
  var API = String(window.HT_API || "").replace(/\/$/, ""), $ = function (s) { return document.querySelector(s); }, all = function (s, fn) { Array.prototype.forEach.call(document.querySelectorAll(s), fn); };
  var num = function (n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); };
  var f = $("[data-f]"), ok = $("[data-ok]"), plain = $("[data-oddiy]"), err = $(".xato"), info = { first: null, trial_days: 0 };
  if (API) { all("[data-app]", function (a) { a.href = API + "/app/" + (a.getAttribute("data-app") || ""); }); all("[data-srv]", function (a) { a.href = API + a.getAttribute("data-srv"); }); }
  $("[data-yil]").textContent = new Date().getFullYear();
  var digits = function (v) { var d = String(v || "").replace(/\D/g, ""); return d.length === 9 ? "998" + d : d; };
  var tel = function (d) { return "+" + d.slice(0, 3) + " " + d.slice(3, 5) + " " + d.slice(5, 8) + " " + d.slice(8, 10) + " " + d.slice(10); };
  // Ilovadagi ro'yxatdan o'tish oynasi shu ism va raqam bilan ochiladi (shu brauzerda, oyna yopilguncha)
  var keep = function (x) { try { sessionStorage.setItem("ht_kitob", JSON.stringify(x)); } catch (e) { /* saqlanmasa qo'lda yozadi */ } };
  var show = function (x) { [f, ok, plain].forEach(function (e) { e.hidden = e !== x; }); };

  fetch(API + "/api/public/kitob").then(function (r) { return r.ok ? r.json() : Promise.reject(); }).then(function (d) {
    info = d;
    if (d.play) all("[data-play]", function (a) { a.href = d.play; a.hidden = false; });
    if (d.trial_days > 0) $("[data-oddiy-s]").textContent = d.trial_days + " kun bepul sinab ko'rasiz.";
    if (d.first === null) return show(plain);
    $("[data-first]").textContent = num(d.first) + " so'm"; $("[data-month]").textContent = num(d.month) + " so'm"; $("[data-chegirma]").hidden = false; show(f);
  }).catch(function () { show(plain); });

  var bad = function (t) { err.textContent = t; err.hidden = false; };
  f.onsubmit = function (e) {
    e.preventDefault(); err.hidden = true;
    var name = f.elements.name.value.replace(/\s+/g, " ").trim(), phone = digits(f.elements.phone.value), btn = f.querySelector("[type=submit]");
    if (name.split(" ").length < 2) return bad("Ism va familiyani to'liq yozing.");
    if (!/^998\d{9}$/.test(phone)) return bad("Telefon raqamni to'liq yozing, masalan 90 123 45 67.");
    btn.disabled = true; btn.textContent = "Yozilmoqda…";
    fetch(API + "/api/public/kitob", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name, phone: phone, website: f.elements.website.value }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.message || ""); }); })
      .then(function () {
        keep({ name: name, phone: phone });
        $("[data-raqam]").textContent = tel(phone);
        $("[data-q2]").textContent = info.trial_days > 0 ? "Birinchi " + info.trial_days + " kun bepul." : "Darajangizni tanlang.";
        $("[data-q3]").textContent = "Keyin shu saytda hisobingizga kirib to'laysiz: birinchi oy " + num(info.first) + " so'm.";
        show(ok); $("[data-ok-s]").focus();
      })
      .catch(function (x) { bad(x && x.message && !/fetch|network|load failed/i.test(x.message) ? x.message : "Yozilmadi. Internetni tekshirib, qayta bosing."); })
      .then(function () { btn.disabled = false; btn.textContent = "Chegirmani olish"; });
  };
  $("[data-boshqa]").onclick = function () { show(f); f.elements.phone.focus(); };
})();
