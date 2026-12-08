#!/usr/bin/env node
// Copies the text in translations/en.json into the site and the edge functions.
//
//   node translations/build.mjs          write the changes
//   node translations/build.mjs --check  only report; exits 1 if anything is out of date
//
// In the HTML pages:
//   <p data-copy="home.hero.lede">…</p>          the element's contents are replaced (HTML allowed)
//   <meta data-copy-content="home.meta.title">   the content="" attribute is set (any attribute works)
// Plain "&" in en.json is escaped automatically, so write "Burrow & Den", not "Burrow &amp; Den".
// {site.contactEmail} and other {site.*} placeholders are filled in everywhere.
//
// It also writes:
//   assets/copy.js                        the "app" section, for the form messages in assets/app.js
//   supabase/functions/_shared/copy.ts    the "email" and "server" sections, plus the consent wording
// Uses only Node's standard library, so there's nothing to install.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES = ["index.html", "confirm.html", "404.html", "privacy.html", "terms.html"];
const CHECK = process.argv.includes("--check");

const copy = JSON.parse(readFileSync(join(ROOT, "translations/en.json"), "utf8"));
const used = new Set();
const problems = [];

function lookup(key, where) {
  const value = key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), copy);
  if (typeof value !== "string") {
    problems.push(`${where}: "${key}" is ${value === undefined ? "missing from" : "not a single piece of text in"} en.json`);
    return null;
  }
  used.add(key);
  return fillSite(value, `${where} (${key})`);
}

function fillSite(s, where) {
  return s.replace(/\{site\.(\w+)\}/g, (m, k) => {
    if (typeof copy.site?.[k] === "string") { used.add(`site.${k}`); return copy.site[k]; }
    problems.push(`${where}: unknown placeholder ${m}`);
    return m;
  });
}

/** Deep copy of a section with {site.*} filled in, for the generated JS/TS files. */
function section(name) {
  const walk = (v, path) => {
    if (typeof v === "string") { used.add(path); return fillSite(v, path); }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}.${i}`));
    return Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith("_")).map(([k, x]) => [k, walk(x, `${path}.${k}`)]));
  };
  return walk(copy[name], name);
}

const escapeText = (s) => s.replace(/&(?!#?\w+;)/g, "&amp;");
const escapeAttr = (s) => escapeText(s).replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---- HTML pages ----------------------------------------------------------

const OPEN_TAG = /<([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g;
const ATTR = /([^\s=>\/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;

function renderPage(file, html) {
  let out = "";
  let cursor = 0;
  OPEN_TAG.lastIndex = 0;
  let m;
  while ((m = OPEN_TAG.exec(html))) {
    const [tag, name, attrText] = m;
    if (!/\sdata-copy/.test(attrText)) continue;
    const line = html.slice(0, m.index).split("\n").length;
    const where = `${file}:${line}`;

    // Attributes: data-copy-<attr>="key" sets <attr>.
    let newTag = tag;
    for (const a of attrText.matchAll(ATTR)) {
      const am = /^data-copy-(.+)$/.exec(a[1]);
      if (!am) continue;
      const value = lookup(a[2].replace(/^["']|["']$/g, ""), where);
      if (value === null) continue;
      const target = am[1];
      const existing = new RegExp(`(\\s${target}\\s*=\\s*)("[^"]*"|'[^']*'|[^\\s>]+)`);
      newTag = existing.test(newTag)
        ? newTag.replace(existing, (_, pre) => `${pre}"${escapeAttr(value)}"`)
        : newTag.replace(/\s*\/?>$/, (end) => ` ${target}="${escapeAttr(value)}"${end}`);
    }
    out += html.slice(cursor, m.index) + newTag;
    cursor = m.index + tag.length;

    // Contents: data-copy="key" replaces everything up to the matching closing tag.
    const contentKey = /\sdata-copy\s*=\s*"([^"]*)"/.exec(attrText);
    if (!contentKey) continue;
    const close = findClose(html, name, cursor);
    if (close === -1) { problems.push(`${where}: no closing </${name}> for data-copy="${contentKey[1]}"`); continue; }
    const value = lookup(contentKey[1], where);
    out += value === null ? html.slice(cursor, close) : escapeText(value);
    cursor = close;
    OPEN_TAG.lastIndex = close;
  }
  return out + html.slice(cursor);
}

function findClose(html, name, from) {
  const re = new RegExp(`<(/?)${name}\\b[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1, m;
  while ((m = re.exec(html))) {
    if (m[0].endsWith("/>")) continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) return m.index;
  }
  return -1;
}

// ---- Generated files -----------------------------------------------------

const outputs = {};
for (const file of PAGES) {
  outputs[file] = renderPage(file, readFileSync(join(ROOT, file), "utf8"));
}

const HEADER = "GENERATED from translations/en.json by translations/build.mjs. Don't edit this file: edit en.json and run the script.";

outputs["assets/copy.js"] =
  `// ${HEADER}\nwindow.BD_COPY = ${JSON.stringify(section("app"), null, 2)};\n`;

const serverCopy = {
  // Stored with each sign-up as the record of what the person agreed to.
  consentText: lookup("home.signup.consent", "copy.ts"),
  email: section("email"),
  server: section("server"),
};
outputs["supabase/functions/_shared/copy.ts"] =
  `// ${HEADER}\n// Redeploy the functions after changing it: supabase functions deploy\nexport const COPY = ${JSON.stringify(serverCopy, null, 2)} as const;\n`;

// Warn about text in en.json that nothing uses (usually a typo in a data-copy key).
const unused = [];
(function walk(v, path) {
  if (typeof v === "string") { if (!used.has(path) && !path.split(".").some((k) => k.startsWith("_"))) unused.push(path); return; }
  for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
})(copy, "");

if (problems.length) {
  console.error("Problems:\n  " + problems.join("\n  "));
  process.exit(1);
}
if (unused.length) console.warn("Not used anywhere (check the data-copy keys):\n  " + unused.join("\n  "));

// Remind about [LEGAL NAME]-style placeholders that would otherwise go live.
const todo = [...used].filter((k) => /\[[A-Z][A-Z /]+\]/.test(lookup(k, "check") ?? ""));
if (todo.length) console.warn("Still to fill in ([BRACKETS] in en.json):\n  " + todo.join("\n  "));

const changed = Object.entries(outputs).filter(([file, text]) => {
  let current = "";
  try { current = readFileSync(join(ROOT, file), "utf8"); } catch { /* new file */ }
  return current !== text;
});

if (CHECK) {
  if (changed.length) {
    console.error("Out of date with en.json (run node translations/build.mjs):\n  " + changed.map(([f]) => f).join("\n  "));
    process.exit(1);
  }
  console.log("Everything matches en.json.");
} else {
  for (const [file, text] of changed) writeFileSync(join(ROOT, file), text);
  console.log(changed.length ? "Updated:\n  " + changed.map(([f]) => f).join("\n  ") : "Nothing to update.");
}
