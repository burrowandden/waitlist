// Transactional email through Resend (https://resend.com/docs/api-reference/emails/send-email).
// To use Postmark instead, change only sendEmail().
import { HttpError, SITE_URL } from "./util.ts";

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
    throw new HttpError(502, "We couldn’t send your confirmation email. Please try again in a minute.");
  }
}

function layout(heading: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#FAF6EE;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1F2A44">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:1px solid #E3DDD0;border-radius:16px">
<tr><td style="padding:32px">
<p style="margin:0 0 20px;font-size:18px;font-weight:800;color:#1F2A44">Burrow &amp; Den</p>
<h1 style="margin:0 0 16px;font-size:26px;font-weight:800;line-height:1.2;letter-spacing:-0.5px">${heading}</h1>
${bodyHtml}
</td></tr></table>
<p style="font-size:12px;color:#5B6478;margin:16px 0 0">Burrow &amp; Den · <a href="${SITE_URL}/privacy.html" style="color:#5B6478">Privacy policy</a></p>
</td></tr></table></body></html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${href}" style="display:inline-block;background:#1F2A44;color:#FAF6EE;text-decoration:none;font-weight:800;padding:14px 24px;border-radius:12px">${label}</a></p>`;
}

export async function sendConfirmEmail(to: string, firstName: string | null, token: string): Promise<void> {
  const link = `${SITE_URL}/confirm.html#t=${token}`;
  const hi = firstName ? `Hi ${esc(firstName)},` : "Hi,";
  const html = layout("Confirm your email", `
<p style="margin:0 0 12px;font-size:16px;line-height:1.6">${hi}</p>
<p style="margin:0 0 12px;font-size:16px;line-height:1.6">Thanks for joining the Burrow &amp; Den waitlist. Click below to confirm your email. If you’re a sitter or walker, the same page lets you apply for free founding access.</p>
${button(link, "Confirm my email")}
<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#5B6478">This link works for 7 days. If you didn’t sign up, ignore this email and we’ll delete your address within 30 days.</p>
<p style="margin:0;font-size:12px;line-height:1.6;color:#5B6478;word-break:break-all">${esc(link)}</p>`);
  const text = `Hi${firstName ? " " + firstName : ""},

Thanks for joining the Burrow & Den waitlist. Open this link to confirm your email. If you're a sitter or walker, the same page lets you apply for free founding access:

${link}

This link works for 7 days. If you didn't sign up, ignore this email and we'll delete your address within 30 days.`;
  await sendEmail({ to, subject: "Confirm your email for Burrow & Den", html, text });
}

export async function sendAlreadyConfirmedEmail(to: string, firstName: string | null, token: string): Promise<void> {
  const link = `${SITE_URL}/confirm.html#t=${token}`;
  const hi = firstName ? `Hi ${esc(firstName)},` : "Hi,";
  const html = layout("You’re already on the list", `
<p style="margin:0 0 12px;font-size:16px;line-height:1.6">${hi}</p>
<p style="margin:0 0 12px;font-size:16px;line-height:1.6">Someone (hopefully you) signed up again with this address. You’re already on the Burrow &amp; Den waitlist, so there’s nothing more to do. If you’d like to apply as a founding sitter or update your application, use this link:</p>
${button(link, "Open my application")}
<p style="margin:0;font-size:14px;line-height:1.6;color:#5B6478">The link works for 30 days. If this wasn’t you, you can ignore this email.</p>`);
  const text = `Hi${firstName ? " " + firstName : ""},

Someone (hopefully you) signed up again with this address. You're already on the Burrow & Den waitlist, so there's nothing more to do. To apply as a founding sitter or update your application:

${link}

The link works for 30 days. If this wasn't you, you can ignore this email.`;
  await sendEmail({ to, subject: "You’re already on the Burrow & Den waitlist", html, text });
}
