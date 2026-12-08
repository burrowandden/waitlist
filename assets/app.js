(function () {
  "use strict";

  var cfg = window.BD_CONFIG || {};
  // Messages come from translations/en.json ("app" section) via assets/copy.js.
  var copy = window.BD_COPY || {};
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // t("signup.sent", { email: "a@b.c" }) → the message with {email} filled in.
  function t(key, vars) {
    var s = key.split(".").reduce(function (o, k) { return o == null ? o : o[k]; }, copy);
    if (typeof s !== "string") return key;
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars && k in vars ? vars[k] : m; });
  }

  function track(name) {
    try { if (typeof window.plausible === "function") window.plausible(name); } catch (e) { /* ignore */ }
  }

  function setStatus(el, text, kind) {
    el.textContent = text || "";
    el.classList.toggle("is-error", kind === "error");
    el.classList.toggle("is-ok", kind === "ok");
  }

  function api(fn, body) {
    if (!cfg.functionsUrl || cfg.functionsUrl.indexOf("YOUR-PROJECT-REF") !== -1) {
      return Promise.resolve({ ok: false, status: 0, data: { error: t("notConnected") } });
    }
    return fetch(cfg.functionsUrl.replace(/\/$/, "") + "/" + fn, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    }).catch(function () {
      return { ok: false, status: 0, data: { error: t("networkError") } };
    });
  }

  function errorText(r) {
    if (r.status === 429) return t("tooManyTries");
    return (r.data && r.data.error) || t("genericError");
  }

  // ---- Cloudflare Turnstile (only if a site key is configured) ----
  var turnstileToken = "";
  function setupTurnstile() {
    var box = $("#turnstile");
    if (!box || !cfg.turnstileSiteKey) return;
    window.bdTurnstileReady = function () {
      window.turnstile.render(box, {
        sitekey: cfg.turnstileSiteKey,
        callback: function (t) { turnstileToken = t; },
        "expired-callback": function () { turnstileToken = ""; }
      });
    };
    var s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=bdTurnstileReady&render=explicit";
    s.async = true; s.defer = true;
    document.head.appendChild(s);
  }

  function checked(form, name) {
    var el = form.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : "";
  }
  function checkedAll(form, name) {
    return $all('input[name="' + name + '"]:checked', form).map(function (el) { return el.value; });
  }

  // ---- Landing page: waitlist form ----
  function setupSignup() {
    var form = $("#join");
    if (!form) return;
    var status = $(".form-status", form);
    var btn = $("button[type=submit]", form);

    $all("a[data-role]").forEach(function (a) {
      a.addEventListener("click", function () {
        var r = form.querySelector('input[name="role"][value="' + a.getAttribute("data-role") + '"]');
        if (r) r.checked = true;
        setTimeout(function () { $("#email").focus({ preventScroll: true }); }, 400);
      });
    });

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var email = $("#email").value.trim();
      var consent = $("#consent").checked;
      $("#email").setAttribute("aria-invalid", "false");

      if (!EMAIL_RE.test(email)) {
        $("#email").setAttribute("aria-invalid", "true");
        $("#email").focus();
        return setStatus(status, t("signup.invalidEmail"), "error");
      }
      if (!consent) {
        $("#consent").focus();
        return setStatus(status, t("signup.needConsent"), "error");
      }
      if (cfg.turnstileSiteKey && !turnstileToken) {
        return setStatus(status, t("signup.needCheck"), "error");
      }

      btn.disabled = true;
      setStatus(status, t("signup.sending"));
      api("waitlist-signup", {
        email: email,
        first_name: $("#first_name").value.trim(),
        city: $("#city").value.trim(),
        role: checked(form, "role"),
        services: checked(form, "services"),
        consent: true,
        company: $("#company").value, // honeypot
        turnstile_token: turnstileToken
      }).then(function (r) {
        btn.disabled = false;
        if (r.ok) {
          form.classList.add("is-done");
          $(".form-title", form).textContent = t("signup.doneTitle");
          setStatus(status, t(checked(form, "role") === "sitter" ? "signup.sentSitter" : "signup.sent", { email: email }), "ok");
          track("Waitlist signup");
        } else {
          setStatus(status, errorText(r), "error");
          if (window.turnstile && cfg.turnstileSiteKey) { window.turnstile.reset(); turnstileToken = ""; }
        }
      });
    });
  }

  // ---- Confirm page: confirm email, then founding-sitter application ----
  function setupConfirm() {
    var root = $("#confirm-page");
    if (!root) return;
    var m = /[#&]t=([A-Za-z0-9_-]{20,})/.exec(location.hash);
    var token = m ? m[1] : "";
    var confirmBox = $("#confirm-box");
    var confirmBtn = $("#confirm-btn");
    var confirmStatus = $("#confirm-status");
    var applyBox = $("#apply-box");
    var applyForm = $("#apply-form");
    var notSitter = $("#not-sitter");

    if (!token) {
      $("#confirm-intro").textContent = t("confirm.missingToken");
      confirmBtn.classList.add("hidden");
      return;
    }

    function prefill(app) {
      if (!app) return;
      (app.services || []).forEach(function (v) { var el = applyForm.querySelector('input[name="services"][value="' + v + '"]'); if (el) el.checked = true; });
      (app.platforms || []).forEach(function (v) { var el = applyForm.querySelector('input[name="platforms"][value="' + v + '"]'); if (el) el.checked = true; });
      if (app.clients_per_month) $("#clients_per_month").value = app.clients_per_month;
      if (app.platforms_other) $("#platforms_other").value = app.platforms_other;
      if (app.notes) $("#notes").value = app.notes;
      [["phone_type", app.phone_type], ["will_test", app.will_test_two_weeks ? "yes" : "no"], ["ok_interview", app.ok_to_interview ? "yes" : "no"]].forEach(function (p) {
        var el = applyForm.querySelector('input[name="' + p[0] + '"][value="' + p[1] + '"]'); if (el) el.checked = true;
      });
    }

    confirmBtn.addEventListener("click", function () {
      confirmBtn.disabled = true;
      setStatus(confirmStatus, t("confirm.confirming"));
      api("waitlist-confirm", { token: token }).then(function (r) {
        confirmBtn.disabled = false;
        if (!r.ok) return setStatus(confirmStatus, errorText(r), "error");
        track("Waitlist confirmed");
        var d = r.data;
        confirmBtn.classList.add("hidden");
        $("#confirm-title").textContent = d.first_name ? t("confirm.titleNamed", { name: d.first_name }) : t("confirm.title");
        $("#confirm-intro").textContent = t("confirm.intro");
        setStatus(confirmStatus, "");
        if (d.application) {
          prefill(d.application);
          $("#apply-lead").textContent = t("confirm.hasApplication");
        }
        if (d.role === "sitter" || d.application) {
          applyBox.classList.remove("hidden");
        } else {
          notSitter.classList.remove("hidden");
        }
      });
    });

    $("#show-apply").addEventListener("click", function () {
      notSitter.classList.add("hidden");
      applyBox.classList.remove("hidden");
    });

    applyForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var status = $("#apply-status");
      var btn = $("button[type=submit]", applyForm);
      var body = {
        token: token,
        services: checkedAll(applyForm, "services"),
        clients_per_month: $("#clients_per_month").value,
        platforms: checkedAll(applyForm, "platforms"),
        platforms_other: $("#platforms_other").value.trim(),
        phone_type: checked(applyForm, "phone_type"),
        will_test_two_weeks: checked(applyForm, "will_test") === "yes",
        ok_to_interview: checked(applyForm, "ok_interview") === "yes",
        notes: $("#notes").value.trim()
      };
      if (!body.services.length) return setStatus(status, t("apply.needServices"), "error");
      if (!body.clients_per_month) return setStatus(status, t("apply.needClients"), "error");
      if (!body.phone_type) return setStatus(status, t("apply.needPhone"), "error");
      if (!checked(applyForm, "will_test") || !checked(applyForm, "ok_interview")) return setStatus(status, t("apply.needYesNo"), "error");

      btn.disabled = true;
      setStatus(status, t("apply.sending"));
      api("founding-apply", body).then(function (r) {
        btn.disabled = false;
        if (!r.ok) return setStatus(status, errorText(r), "error");
        track("Founding application");
        applyForm.classList.add("hidden");
        $("#apply-lead").textContent = t("apply.received");
      });
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    setupTurnstile();
    setupSignup();
    setupConfirm();
  });
})();
