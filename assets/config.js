// Site settings. Fill these in before deploying.
window.BD_CONFIG = {
  // Supabase project → Settings → API → Project URL, plus "/functions/v1"
  functionsUrl: "https://djnmhbumzdnqulnrwjki.supabase.co/functions/v1",
  // Leave empty until spam appears. Then create a Turnstile widget in Cloudflare,
  // paste its site key here and set TURNSTILE_SECRET_KEY on the edge functions.
  turnstileSiteKey: ""
};
