// Lists what the server says to people (validation, refusals, form labels, clinical lists): node i18n/server.mjs
// The keys have {0}, {1}… where the server puts values in; the web app recognises the finished sentence (src/i18n/text.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../../src');
// Not shown in the interface: prompts and what the AI reads or writes in English, letters to the patient that have their own
// Arabic, exports, emails, demo data, migrations, SQL.
const SKIP = /[\\/](Migrations|SeedData|bin|obj)[\\/]|Triggers\.cs|Seed\w*\.cs|Fhir|Notices\.cs|Letters\.cs|Email\.cs|SpokenFacts|RecordAnswer|LocalSpeech|PlainLanguage|PatientExplanation|RequestTiming|QueryWarmup|DesignTime|Security\.cs|DbContext|Housekeeping|MessageMail/;
const sources = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (/^(bin|obj|Migrations)$/.test(f) ? [] : sources(p)) : f.endsWith('.cs') ? [p] : []; });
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
      if (/^\s*(\/\/|\*)|Log(Information|Warning|Error|Critical|Debug)|InvalidOperationException|throw new|\[Column|HasDatabaseName|ExecuteSql|SqlQuery|AuditLog\.Add/.test(line) && !/Results\.|AssistantUnavailableException\("/.test(line)) continue;
      for (const m of line.matchAll(/(\$?)"((?:[^"\\{]|\\.|\{(?:[^{}"]|"[^"]*"|\{[^}]*\})*\})*)"/g)) {
        let text = (m[1] ? holes(m[2]) : m[2]).replace(/\\"/g, '"').replace(/\\u([\da-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
        // A sentence that stands inside another one: "Conflict: the patient mentioned an allergy, but …".
        if (/^[a-z]+(?: [^ ]+){4,}\.$/.test(text)) text = text[0].toUpperCase() + text.slice(1);
        if (!/^[A-Z{“‘]/.test(text) || !/\p{L}{2,}/u.test(text) || /^\{0\}\W*$|[a-z][A-Z]|_|:\/\/|^[A-Z]+$|=>|--|application\/|;$/.test(text)) continue;
        if (!keys.has(text)) keys.set(text, `${f.slice(root.length + 1)}:${i + 1}`);
      }
    }
  }
  return keys;
}

/** Every action name the server can write to the audit log, also the ones it chooses between or puts together. */
export function auditActions() {
  const code = ['Clinic.Api', 'Clinic.Infrastructure', 'Clinic.Ops'].flatMap((d) => sources(join(root, d))).map((f) => readFileSync(f, 'utf8')).join('\n');
  const states = /enum AppointmentStatus \{([^}]*)\}/.exec(readFileSync(join(root, 'Clinic.Domain/Entities.cs'), 'utf8'))[1].match(/\w+/g);
  const found = new Set();
  // The action is the third value of AuditLog.Add and of PostAsync, and the sixth of an appointment's Change.
  for (const m of code.matchAll(/(?:AuditLog\.Add\((?:[^,;]+,){2}|PostAsync\((?:[^,;{]|\{[^}]*\})+,[^,;]+,|new AuditEntry \{[^}]*?\bAction = |\bChange\(db,(?:[^,;]+,){4})([^,;]+)/g)) {
    for (const [, dynamic, name] of m[1].matchAll(/(\$?)"([A-Z][A-Za-z]+)(?:\{to\})?"/g)) (dynamic ? states.map((s) => name + s) : [name]).forEach((a) => found.add(a));
  }
  // Names that are also read back (when was the last backup, were the recovery keys saved) are constants.
  for (const m of code.matchAll(/const string \w*Action = "(\w+)"/g)) found.add(m[1]);
  // The backup tool writes its rows with SQL.
  for (const m of code.matchAll(/INTO clinic\."Audit" [^;]*? VALUES \(now\(\), '\w+', '(\w+)'/g)) found.add(m[1]);
  return found;
}
if (process.argv[1]?.endsWith('server.mjs')) {
  const k = serverTexts();
  for (const [t, at] of k) console.log(`${t}  ${at}`);
  console.error(`${k.size} texts, ${[...k.keys()].join(' ').split(/\s+/).length} words`);
}
