// Transactional email through Resend (https://resend.com/docs/api-reference/emails/send-email).
// To use Postmark instead, change only sendEmail().
// The wording comes from the "email" section of translations/en.json (via copy.ts).
import { COPY } from "./copy.ts";
import { fill, HttpError, SITE_URL } from "./util.ts";

const FROM = Deno.env.get("EMAIL_FROM") ?? "Burrow & Den <hello@mail.burrowandden.app>";
const REPLY_TO = Deno.env.get("EMAIL_REPLY_TO") ?? "hello@burrowandden.app";

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

async function sendEmail(msg: { to: string; subject: string; html: string; text: string }): Promise<void> {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, reply_to: REPLY_TO, ...msg }),
  });
  if (!res.ok) {
    console.error("email send failed", res.status, await res.text());
    throw new HttpError(502, COPY.server.emailSendFailed);
  }
}

function layout(heading: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#FAF6EE;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1F2A44">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:1px solid #E3DDD0;border-radius:16px">
<tr><td style="padding:32px">
<p style="margin:0 0 20px;font-size:18px;font-weight:800;color:#1F2A44">${esc(BRAND)}</p>
<h1 style="margin:0 0 16px;font-size:26px;font-weight:800;line-height:1.2;letter-spacing:-0.5px">${esc(heading)}</h1>
${bodyHtml}
</td></tr></table>
<p style="font-size:12px;color:#5B6478;margin:16px 0 0">${esc(BRAND)} · <a href="${SITE_URL}/privacy.html" style="color:#5B6478">${esc(COPY.email.footerPrivacy)}</a></p>
</td></tr></table></body></html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${href}" style="display:inline-block;background:#1F2A44;color:#FAF6EE;text-decoration:none;font-weight:800;padding:14px 24px;border-radius:12px">${esc(label)}</a></p>`;
}

const BRAND = COPY.email.brand;

type Template = { subject: string; heading: string; body: string; button: string; footnote: string };

/** Builds the HTML and plain-text versions of an email from the same paragraphs. */
function render(t: Template, firstName: string | null, link: string) {
  const greeting = firstName ? fill(COPY.email.greetingNamed, { name: firstName }) : COPY.email.greeting;
  const para = (text: string, style = "font-size:16px;color:#1F2A44") =>
    `<p style="margin:0 0 12px;line-height:1.6;${style}">${esc(text)}</p>`;
  const html = layout(t.heading, `
${para(greeting)}
${para(t.body)}
${button(link, t.button)}
${para(t.footnote, "font-size:14px;color:#5B6478")}
<p style="margin:0;font-size:12px;line-height:1.6;color:#5B6478;word-break:break-all">${esc(link)}</p>`);
  const text = `${greeting}\n\n${t.body}\n\n${link}\n\n${t.footnote}`;
  return { subject: t.subject, html, text };
}

export async function sendConfirmEmail(to: string, firstName: string | null, token: string): Promise<void> {
  const link = `${SITE_URL}/confirm.html#t=${token}`;
  await sendEmail({ to, ...render(COPY.email.confirm, firstName, link) });
}

export async function sendAlreadyConfirmedEmail(to: string, firstName: string | null, token: string): Promise<void> {
  const link = `${SITE_URL}/confirm.html#t=${token}`;
  await sendEmail({ to, ...render(COPY.email.alreadyConfirmed, firstName, link) });
}
