// Lists what the server says to people (validation, refusals, form labels, clinical lists): node i18n/server.mjs
// The keys have {0}, {1}… where the server puts values in; the web app recognises the finished sentence (src/i18n/text.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../../src');
// Not shown in the interface: prompts, exports, emails, demo data, migrations, SQL.
const SKIP = /[\\/](Migrations|SeedData|bin|obj)[\\/]|Triggers\.cs|Seed\w*\.cs|Fhir|Notices\.cs|Email\.cs|Speech|Assistant|Explain|PatientExplanation|Records[\\/]|RequestTiming|QueryWarmup|DesignTime|Security\.cs|DbContext|Housekeeping|MessageMail/;
const files = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : f.endsWith('.cs') && !SKIP.test(p) ? [p] : []; });

/** Replaces the {…} of an interpolated C# string (which may hold strings of their own) by {0}, {1}… */
function holes(s) {
  let out = '', depth = 0, n = 0;
  for (const c of s) {
    if (c === '{') { if (!depth++) out += `{${n++}}`; }
    else if (c === '}') depth--;
    else if (!depth) out += c;
  }
  return out;
}

export function serverTexts() {
  const keys = new Map();
  for (const f of ['Clinic.Api', 'Clinic.Domain', 'Clinic.Infrastructure'].flatMap((d) => files(join(root, d)))) {
    for (const [i, line] of readFileSync(f, 'utf8').split('\n').entries()) {
      if (/^\s*(\/\/|\*)|Log(Information|Warning|Error|Critical|Debug)|InvalidOperationException|throw new|\[Column|HasDatabaseName|ExecuteSql|SqlQuery|AuditLog\.Add/.test(line) && !/Results\./.test(line)) continue;
      for (const m of line.matchAll(/(\$?)"((?:[^"\\{]|\\.|\{(?:[^{}"]|"[^"]*"|\{[^}]*\})*\})*)"/g)) {
        const text = (m[1] ? holes(m[2]) : m[2]).replace(/\\"/g, '"').replace(/\\u([\da-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
        if (!/^[A-Z{“‘]/.test(text) || !/\p{L}{2,}/u.test(text) || /^\{0\}\W*$|[a-z][A-Z]|_|:\/\/|^[A-Z]+$|=>|--|application\/|;$/.test(text)) continue;
        if (!keys.has(text)) keys.set(text, `${f.slice(root.length + 1)}:${i + 1}`);
      }
    }
  }
  return keys;
}
if (process.argv[1]?.endsWith('server.mjs')) {
  const k = serverTexts();
  for (const [t, at] of k) console.log(`${t}  ${at}`);
  console.error(`${k.size} texts, ${[...k.keys()].join(' ').split(/\s+/).length} words`);
}
