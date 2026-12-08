# Copy

All of the site's text lives in [`en.json`](en.json): pages, form messages, emails, server errors and the legal pages.

## Changing copy

1. Edit `en.json`.
2. Run `node translations/build.mjs` from the repo root. It needs Node 18 or newer and installs nothing.
3. Commit the changed files. If you changed `email`, `server` or `home.signup.consent`, also run `supabase functions deploy`.

`node translations/build.mjs --check` changes nothing. It exits with an error if any file is out of date, so you can use it in CI or a pre-commit hook.

## Writing values

- **Page text can include HTML**, for example `<a href="privacy.html">privacy policy</a>` or `<strong>`. Write `&` as a plain `&`; the script escapes it.
- **`app`, `email` and `server` values are plain text.** `{email}`, `{name}` and `{field}` are filled in when the message is shown or sent.
- **`{site.contactEmail}`**, and any other `{site.…}` value, is replaced everywhere, so you change it once in the `site` section.
- Keys starting with `_` are notes and are ignored.
- The build warns about `[BRACKET]` placeholders that are still unfilled, and about text that no page uses.

## How it connects

In the HTML, `data-copy="home.hero.lede"` marks an element whose contents come from that key, and `data-copy-content="…"` (or `-placeholder`, `-aria-label`, `-href`) sets an attribute. The script writes the text into the HTML files themselves, so the pages stay plain static HTML: they need no JavaScript to show text, and link previews and search engines see the real copy.

The script also generates two files. Don't edit them by hand:

- `assets/copy.js`: the `app` section, used by `assets/app.js`
- `supabase/functions/_shared/copy.ts`: the `email` and `server` sections and the consent wording, which is stored with each sign-up

Changing the wording of an existing item only needs `en.json`. To add or remove an item (an FAQ, a feature card, a legal section), copy or delete its block in the HTML and give it the next key.
