// Lists every text of the interface: node i18n/list.mjs [--missed] [folder]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { translate } from './extract.mjs';

export function sources(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'test' || f === 'i18n' ? [] : sources(p);
    return /\.tsx?$/.test(f) && !f.endsWith('.d.ts') ? [p] : [];
  });
}
/** All keys with the places where they stand. */
export function collect(root) {
  const keys = new Map(), missed = [];
  for (const file of sources(root)) {
    const r = translate(readFileSync(file, 'utf8'), file);
    for (const f of r.found) keys.set(f.key, [...(keys.get(f.key) ?? []), `${file}:${f.line}`]);
    for (const m of r.missed) missed.push({ ...m, file });
  }
  return { keys, missed };
}
if (process.argv[1]?.endsWith('list.mjs')) {
  const { keys, missed } = collect(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'src');
  if (process.argv.includes('--missed')) for (const m of missed) console.log(`${m.file}:${m.line}  ${m.value}`);
  else for (const [k, at] of keys) console.log(`${JSON.stringify(k)}  ${at[0]}`);
  console.error(`${keys.size} texts, ${[...keys.keys()].join(' ').split(/\s+/).length} words, ${missed.length} other strings`);
}
