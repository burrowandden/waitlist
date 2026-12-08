// POST /functions/v1/founding-apply
// Body: { token, services[], clients_per_month, platforms[], platforms_other?, phone_type,
//         will_test_two_weeks, ok_to_interview, notes? }
// Needs the token from a confirmed sign-up. Creates or updates the application and
// sets waitlist_signup.founding_applicant.
import {
  clientIp, db, hashKey, HttpError, json, manyOf, oneOf, optStr, rateLimit, serve, sha256Hex, TOKEN_RE,
} from "../_shared/util.ts";

const EXPIRED =
  "This link has expired. Sign up again on the home page with the same email and we’ll send you a new one.";

serve(async (req, body) => {
  await rateLimit(await hashKey("apply:ip", clientIp(req)), 30, 3600);

  const token = body.token;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) throw new HttpError(400, EXPIRED);

  const { data: row, error } = await db()
    .from("waitlist_signup")
    .select("id, confirmed_at, token_expires_at")
    .eq("token_hash", await sha256Hex(token))
    .maybeSingle();
  if (error) throw error;
  if (!row || !row.token_expires_at || new Date(row.token_expires_at) < new Date()) throw new HttpError(400, EXPIRED);
  if (!row.confirmed_at) throw new HttpError(400, "Please confirm your email first.");

  const services = manyOf(body.services, ["walks", "drop_ins", "overnight_stays", "boarding", "other"] as const, "services");
  if (services.length === 0) throw new HttpError(400, "Pick at least one service you offer.");
  if (typeof body.will_test_two_weeks !== "boolean" || typeof body.ok_to_interview !== "boolean") {
    throw new HttpError(400, "Please answer the two yes/no questions.");
  }

  const application = {
    signup_id: row.id,
    services,
    clients_per_month: oneOf(body.clients_per_month, ["1-5", "6-15", "16-30", "31+"] as const, "clients per month"),
    platforms: manyOf(body.platforms, ["rover", "wag", "time_to_pet", "care_com", "notes_texts", "other"] as const, "platforms"),
    platforms_other: optStr(body.platforms_other, 200, "Other tools"),
    phone_type: oneOf(body.phone_type, ["iphone", "android"] as const, "phone type"),
    will_test_two_weeks: body.will_test_two_weeks,
    ok_to_interview: body.ok_to_interview,
    notes: optStr(body.notes, 1000, "Notes"),
  };

  await db().from("founding_application").upsert(application, { onConflict: "signup_id" }).throwOnError();
  await db().from("waitlist_signup").update({ founding_applicant: true }).eq("id", row.id).throwOnError();

  return json(req, 200, { ok: true });
});
