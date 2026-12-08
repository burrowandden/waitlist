// POST /functions/v1/waitlist-confirm
// Body: { token }
// Sets confirmed_at on first use. The same link then keeps working for 30 days so the
// person can open (and come back to) the founding-sitter application.
import { clientIp, db, hashKey, HttpError, json, rateLimit, serve, sha256Hex, TOKEN_RE } from "../_shared/util.ts";

const DAY = 24 * 60 * 60 * 1000;
const EXPIRED =
  "This link has expired or has been replaced by a newer one. Sign up again on the home page and we’ll send a fresh link.";

serve(async (req, body) => {
  await rateLimit(await hashKey("confirm:ip", clientIp(req)), 30, 3600);

  const token = body.token;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) throw new HttpError(400, EXPIRED);

  const { data: row, error } = await db()
    .from("waitlist_signup")
    .select("id, first_name, role, confirmed_at, token_expires_at")
    .eq("token_hash", await sha256Hex(token))
    .maybeSingle();
  if (error) throw error;
  if (!row || !row.token_expires_at || new Date(row.token_expires_at) < new Date()) {
    throw new HttpError(400, EXPIRED);
  }

  if (!row.confirmed_at) {
    const now = new Date();
    await db().from("waitlist_signup").update({
      confirmed_at: now.toISOString(),
      token_expires_at: new Date(now.getTime() + 30 * DAY).toISOString(),
    }).eq("id", row.id).throwOnError();
  }

  const { data: application, error: appError } = await db()
    .from("founding_application")
    .select("services, clients_per_month, platforms, platforms_other, phone_type, will_test_two_weeks, ok_to_interview, notes")
    .eq("signup_id", row.id)
    .maybeSingle();
  if (appError) throw appError;

  return json(req, 200, {
    ok: true,
    first_name: row.first_name,
    role: row.role,
    application,
  });
});
