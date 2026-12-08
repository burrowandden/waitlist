// POST /functions/v1/waitlist-signup
// Body: { email, first_name?, city?, role?, services?, consent: true, company? (honeypot), turnstile_token? }
// Always answers the same way for new, pending and confirmed addresses, so the form
// can't be used to find out who is on the list.
import { COPY } from "../_shared/copy.ts";
import { sendAlreadyConfirmedEmail, sendConfirmEmail } from "../_shared/email.ts";
import {
  clientIp, db, EMAIL_RE, hashKey, HttpError, json, oneOf, optStr, randomToken,
  rateLimit, serve, sha256Hex, verifyTurnstile,
} from "../_shared/util.ts";

// The checkbox wording on the site (home.signup.consent in translations/en.json),
// stored with each sign-up as the record of what the person agreed to.
const CONSENT_TEXT = COPY.consentText;

const DAY = 24 * 60 * 60 * 1000;
const OK = { ok: true };

serve(async (req, body) => {
  // Honeypot: pretend it worked, store nothing.
  if (typeof body.company === "string" && body.company.trim() !== "") return json(req, 200, OK);

  const ip = clientIp(req);
  await rateLimit(await hashKey("signup:ip", ip), 5, 3600);

  const email = optStr(body.email, 254, "Email");
  if (!email || !EMAIL_RE.test(email)) throw new HttpError(400, COPY.server.invalidEmail);
  if (body.consent !== true) throw new HttpError(400, COPY.server.needConsent);

  const firstName = optStr(body.first_name, 80, "First name");
  const city = optStr(body.city, 120, "City");
  const role = oneOf(body.role, ["sitter", "owner", "other"] as const, "role", "other");
  const services = body.services ? oneOf(body.services, ["walks", "stays", "both"] as const, "services") : null;

  // Stops one address being flooded with confirmation emails.
  const normalized = email.toLowerCase();
  await rateLimit(await hashKey("signup:email", normalized), 3, 3600);

  await verifyTurnstile(body.turnstile_token, ip);

  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const now = new Date();

  const existing = await findByEmail(normalized);

  if (existing?.confirmed_at) {
    // Don't let anyone overwrite a confirmed person's details. Send them a fresh link instead.
    await db().from("waitlist_signup").update({
      token_hash: tokenHash,
      token_expires_at: new Date(now.getTime() + 30 * DAY).toISOString(),
    }).eq("id", existing.id).throwOnError();
    await sendAlreadyConfirmedEmail(existing.email, existing.first_name, token);
    return json(req, 200, OK);
  }

  const fields = {
    first_name: firstName,
    city,
    role,
    services,
    consent_at: now.toISOString(),
    consent_text: CONSENT_TEXT,
    token_hash: tokenHash,
    token_expires_at: new Date(now.getTime() + 7 * DAY).toISOString(),
    confirm_sent_at: now.toISOString(),
  };

  if (existing) {
    await db().from("waitlist_signup").update({ email, ...fields }).eq("id", existing.id).throwOnError();
  } else {
    const { error } = await db().from("waitlist_signup").insert({ email, ...fields });
    if (error && error.code === "23505") {
      // Two submissions raced; the other one created the row. Update that row instead.
      const row = await findByEmail(normalized);
      if (!row || row.confirmed_at) return json(req, 200, OK);
      await db().from("waitlist_signup").update(fields).eq("id", row.id).throwOnError();
    } else if (error) {
      throw error;
    }
  }

  await sendConfirmEmail(email, firstName, token);
  return json(req, 200, OK);
});

async function findByEmail(normalized: string) {
  const { data, error } = await db()
    .from("waitlist_signup")
    .select("id, email, first_name, confirmed_at")
    .eq("email_normalized", normalized)
    .maybeSingle();
  if (error) throw error;
  return data as { id: string; email: string; first_name: string | null; confirmed_at: string | null } | null;
}
