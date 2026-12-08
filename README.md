# burrowandden.app

The pre-launch website for Burrow & Den: a landing page, a waitlist with double opt-in, and a founding-sitter application. It's a plain HTML/CSS/JS site with no build step. The forms post to Supabase edge functions.

```
index.html            Landing page (hero, problem, features, walkers, founding sitters, FAQ, footer)
confirm.html          Confirmation link target: confirms the email, then shows the founding-sitter application
privacy.html          Privacy policy
terms.html            Terms
translations/en.json  ← all the copy: pages, form messages, emails, legal text (see translations/README.md)
translations/build.mjs  Copies en.json into the pages and functions: node translations/build.mjs
404.html, robots.txt, CNAME, .nojekyll
assets/config.js      ← site settings (backend URL, Turnstile key)
assets/copy.js        Generated from en.json: form messages
assets/app.js         Form logic
assets/styles.css     Brand colours and type, matching the app's Brand board
assets/fonts/         Manrope (self-hosted, SIL Open Font License), so no Google Fonts request
supabase/
  config.toml                         Turns off JWT checks for the three public functions
  migrations/20261207000000_waitlist.sql
  functions/waitlist-signup           Validates, rate-limits, stores, sends the confirmation email
  functions/waitlist-confirm          Sets confirmed_at; returns any existing application
  functions/founding-apply            Saves the application; sets founding_applicant
  functions/_shared                   CORS, validation, rate limiting, Turnstile, email
  functions/_shared/copy.ts           Generated from en.json: email text and error messages
```

## How the flow works

1. The waitlist form posts to `waitlist-signup`. A filled-in honeypot field gets a fake success response and nothing is stored. Rate limits are 5 sign-ups per IP per hour and 3 per email address per hour. IPs and emails are stored only as salted hashes, and those are deleted within a day.
2. The function creates a random 256-bit token, stores only its SHA-256 hash, and emails a link to `https://burrowandden.app/confirm.html#t=<token>`. The token sits after the `#`, so it is never sent to GitHub, analytics or any other site.
3. The confirm page asks for one click on **Confirm my email**, which calls `waitlist-confirm` and sets `confirmed_at`. Requiring a click stops corporate email scanners from confirming addresses by opening the link. After confirming, the link keeps working for 30 days so the person can fill in or update their application.
4. Sitters see the application straight away. Owners and others first see a button asking whether they also work as a sitter. Submitting calls `founding-apply`, which upserts `founding_application` and sets `founding_applicant = true`.
5. If someone signs up again with an address that's already confirmed, their details are not changed. They get a "you're already on the list" email with a fresh application link. The form shows the same response either way, so it can't be used to check who is on the list.
6. A pg_cron job deletes unconfirmed sign-ups older than 30 days every night at 03:17 UTC.

Nobody can read the tables from the browser. Row-level security is on with no policies, the `anon` and `authenticated` roles have no grants, and only the edge functions (using the service role key) can touch them.

## One-time setup

### 1. Supabase

```bash
npm i -g supabase            # or: brew install supabase/tap/supabase
supabase login
supabase link --project-ref <your-project-ref>
supabase db push             # runs the migration (creates tables, rate limiter, cron jobs)
```

If `create extension pg_cron` fails, enable **pg_cron** under Database → Extensions in the dashboard and run `supabase db push` again.

### 2. Email (Resend)

1. In Resend, add the domain `mail.burrowandden.app`, then add the DNS records Resend shows you (SPF, MX and DKIM) in Porkbun. Using a subdomain keeps them separate from Porkbun's email-forwarding MX records on the root domain.
2. Add a DMARC record in Porkbun: TXT `_dmarc` → `v=DMARC1; p=none; rua=mailto:hello@burrowandden.app`.
3. Create an API key with sending access only.

### 3. Function secrets and deploy

```bash
supabase secrets set \
  RESEND_API_KEY=re_xxx \
  EMAIL_FROM="Burrow & Den <hello@mail.burrowandden.app>" \
  EMAIL_REPLY_TO=hello@burrowandden.app \
  SITE_URL=https://burrowandden.app \
  ALLOWED_ORIGINS=https://burrowandden.app,https://www.burrowandden.app \
  RATE_LIMIT_SALT=$(openssl rand -hex 32)

supabase functions deploy     # deploys all three; config.toml keeps verify_jwt off
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to the functions automatically.

### 4. Site

1. In `assets/config.js`, set `functionsUrl` to `https://<your-project-ref>.supabase.co/functions/v1`.
2. Push everything to the repo. GitHub Pages will also serve the `supabase/` folder. It contains no secrets, and the repo is public anyway, but you can move it to a separate private repo if you prefer.
3. Turn on Pages and point the domain at it as described in the setup plan.

### 5. Analytics (optional)

Add the domain in Plausible, then uncomment the two Plausible lines in the `<head>` of `index.html`. The site sends three custom events: `Waitlist signup`, `Waitlist confirmed` and `Founding application`. Add them as goals in Plausible to see conversion. Then add Plausible to the privacy policy in `translations/en.json` (`privacy.sections`, "Who we share it with") and run the build.

### 6. Turnstile (only if spam appears)

Create a Turnstile widget in Cloudflare for `burrowandden.app`. Put the site key in `assets/config.js` (`turnstileSiteKey`), then run `supabase secrets set TURNSTILE_SECRET_KEY=...`. The form shows the widget and the function enforces it. Leave both empty to switch it off. If you turn it on, add Cloudflare to the privacy policy the same way.

## Local testing

Use a separate Supabase dev project. Then:

```bash
supabase secrets set ALLOWED_ORIGINS=http://localhost:8000 SITE_URL=http://localhost:8000   # on the dev project
python3 -m http.server 8000
```

Open http://localhost:8000. The confirmation email will link to `localhost:8000/confirm.html#t=…`.

## Before collecting real emails

- [ ] Have the privacy policy and terms reviewed. They don't name a legal entity or governing law yet: add both once Burrow & Den is an LLC. They describe the setup as it is now. If you turn on Plausible or Turnstile, add it to the privacy policy's "Who we share it with" section.
- [ ] Replace the illustrated stay screen in the hero with a real screenshot when there is one.
- [ ] Send yourself a test sign-up and check the email lands in the inbox, not spam.

## Not built yet

- **Launch and update emails.** These need an unsubscribe link. The `unsubscribed_at` column is ready, but the unsubscribe endpoint isn't written. Build both together before the first email goes to the list.
- **Deletion requests.** For now these are handled by hand: `delete from waitlist_signup where email_normalized = lower('…');` (the application is removed with it).
- **Owner request-link pages and app sign-up.** These come later with the app.

## Useful queries

```sql
-- Founding applicants, newest first
select s.email, s.first_name, s.city, a.*
from founding_application a join waitlist_signup s on s.id = a.signup_id
order by a.created_at desc;

-- Funnel
select count(*) total,
       count(confirmed_at) confirmed,
       count(*) filter (where founding_applicant) applicants
from waitlist_signup;
```
