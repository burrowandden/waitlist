(function () {
  "use strict";

  var cfg = window.BD_CONFIG || {};
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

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
      return Promise.resolve({ ok: false, status: 0, data: { error: "The site isn’t connected to its backend yet." } });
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
      return { ok: false, status: 0, data: { error: "Couldn’t reach the server. Check your connection and try again." } };
    });
  }

  function errorText(r) {
    if (r.status === 429) return "Too many tries from this connection. Please wait a little and try again.";
    return (r.data && r.data.error) || "Something went wrong. Please try again.";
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
        return setStatus(status, "Please enter a valid email address.", "error");
      }
      if (!consent) {
        $("#consent").focus();
        return setStatus(status, "Please tick the box so we can email you.", "error");
      }
      if (cfg.turnstileSiteKey && !turnstileToken) {
        return setStatus(status, "Please complete the check above the button.", "error");
      }

      btn.disabled = true;
      setStatus(status, "Sending…");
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
          $(".form-title", form).textContent = "Check your inbox";
          setStatus(status, "We’ve sent a confirmation link to " + email + ". Click it to join the list" +
            (checked(form, "role") === "sitter" ? " and apply to be a founding sitter." : "."), "ok");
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
      $("#confirm-intro").textContent = "This link is missing its code. Open the link from your email again, or sign up again on the home page to get a new one.";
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
      setStatus(confirmStatus, "Confirming…");
      api("waitlist-confirm", { token: token }).then(function (r) {
        confirmBtn.disabled = false;
        if (!r.ok) return setStatus(confirmStatus, errorText(r), "error");
        track("Waitlist confirmed");
        var d = r.data;
        confirmBtn.classList.add("hidden");
        $("#confirm-title").textContent = (d.first_name ? "Thanks, " + d.first_name + ". " : "") + "You’re on the list.";
        $("#confirm-intro").textContent = "We’ll email you when Burrow & Den opens.";
        setStatus(confirmStatus, "");
        if (d.application) {
          prefill(d.application);
          $("#apply-lead").textContent = "We have your application. You can update it below.";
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
      if (!body.services.length) return setStatus(status, "Pick at least one service you offer.", "error");
      if (!body.clients_per_month) return setStatus(status, "Pick roughly how many clients you see a month.", "error");
      if (!body.phone_type) return setStatus(status, "Tell us which phone you use.", "error");
      if (!checked(applyForm, "will_test") || !checked(applyForm, "ok_interview")) return setStatus(status, "Please answer the two yes/no questions.", "error");

      btn.disabled = true;
      setStatus(status, "Sending…");
      api("founding-apply", body).then(function (r) {
        btn.disabled = false;
        if (!r.ok) return setStatus(status, errorText(r), "error");
        track("Founding application");
        applyForm.classList.add("hidden");
        $("#apply-lead").textContent = "Application received. Thank you! We read every one and will email you either way.";
      });
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    setupTurnstile();
    setupSignup();
    setupConfirm();
  });
})();
