/**
 * Builds the clinic's drug reference from official public sources and writes it as one file that the API embeds.
 * No patient data is involved: only the medicine names in list.mjs are sent.
 *
 *   node tools/drug-data/build.mjs [--cache <folder>]
 *
 * Sources: openFDA drug labelling (US product labels, public domain / CC0, https://open.fda.gov/license/) and
 * NLM RxNav (RxNorm identifiers and ATC classes, https://lhncbc.nlm.nih.gov/RxNav/TermsofService.html).
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMBINATIONS, LIST } from './list.mjs';
import { clean, evidence, SECTIONS, tagsFromAtc } from './extract.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '../../src/Clinic.Infrastructure/DrugData/drugs.json');
const arg = process.argv.indexOf('--cache');
const CACHE = arg > 0 ? process.argv[arg + 1] : join(tmpdir(), 'dental-clinic-drug-data');
mkdirSync(CACHE, { recursive: true });
mkdirSync(dirname(OUT), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) {
  const file = join(CACHE, createHash('sha1').update(url).digest('hex') + '.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (res.status === 404) return (writeFileSync(file, 'null'), null);
    if (res.ok) {
      const body = await res.text();
      writeFileSync(file, body);
      await sleep(260); // openFDA allows 240 requests a minute
      return JSON.parse(body);
    }
    if (attempt === 4) throw new Error(`${res.status} ${url}`);
    await sleep(3000 * (attempt + 1));
  }
}

const RXNAV = 'https://rxnav.nlm.nih.gov/REST';
const words = (s) => s.toLowerCase().split(/[\s,]+/).filter((w) => w && w !== 'and');

/** The label with the most of what a prescriber needs, from a product with only these ingredients. */
async function label(name, opts) {
  const search = opts.search ?? `openfda.generic_name.exact:"${name.toUpperCase()}"${opts.route ? ` AND openfda.route:"${opts.route}"` : ''}`;
  const found = await getJson(`https://api.fda.gov/drug/label.json?search=${encodeURIComponent(search)}&limit=25`);
  const own = words(name);
  const score = (r) => {
    const sub = (r.openfda?.substance_name ?? []).length;
    const wanted = name.includes(' and ') ? 2 : 1;
    return (
      (r.drug_interactions ? 40 : 0) + (r.contraindications ? 10 : 0) + (r.use_in_specific_populations || r.pregnancy ? 6 : 0) + (r.pediatric_use ? 2 : 0) + (r.boxed_warning ? 4 : 0) +
      (sub === wanted ? 30 : 0) + (own.every((w) => (r.openfda?.generic_name ?? []).join(' ').toLowerCase().includes(w)) ? 10 : 0) +
      (/^7 +DRUG/i.test(r.drug_interactions?.[0] ?? '') ? 8 : 0) + Number((r.effective_time ?? '0').slice(0, 4)) / 1000
    );
  };
  return (found?.results ?? []).sort((a, b) => score(b) - score(a))[0] ?? null;
}

const drugs = [];
const raw = new Map();
for (const [name, group, aliases, opts = {}] of LIST) {
  const r = opts.noLabel ? null : await label(name, opts);
  if (!r && !opts.noLabel) {
    console.log('NO LABEL', name);
    continue;
  }
  const base = opts.rx ?? aliases.find((a) => name.startsWith(a)) ?? name;
  const rxcui = (await getJson(`${RXNAV}/rxcui.json?name=${encodeURIComponent(base)}&search=2`))?.idGroup?.rxnormId?.[0] ?? null;
  let cls = rxcui ? await getJson(`${RXNAV}/rxclass/class/byRxcui.json?rxcui=${rxcui}&relaSource=ATC`) : null;
  // A salt has no class of its own: then ask by the name of the ingredient.
  const own = (x) => x.minConcept.rxcui === rxcui || x.minConcept.name.toLowerCase() === ingredient;
  const ingredient = (aliases.find((a) => name.startsWith(a)) ?? name.split(' ')[0]).toLowerCase();
  if (!cls?.rxclassDrugInfoList?.rxclassDrugInfo?.some(own)) cls = await getJson(`${RXNAV}/rxclass/class/byDrugName.json?drugName=${encodeURIComponent(opts.rx ?? ingredient)}&relaSource=ATC`);
  const atc = opts.atc?.map(([code, cname]) => ({ code, name: cname })) ?? [...new Map((cls?.rxclassDrugInfoList?.rxclassDrugInfo ?? []).filter((x) => own(x) || x.minConcept.name.toLowerCase() === opts.rx).map((x) => [x.rxclassMinConceptItem.classId, x.rxclassMinConceptItem.className])).entries()]
    .map(([code, cname]) => ({ code, name: cname }));
  const id = opts.id ?? name.replace(/ (sodium|hydrochloride|potassium|calcium|maleate|besylate|fumarate|tartrate|sulfate|phosphate|carbonate|magnesium|citrate|erbumine|cilexetil|axetil|hyclate|tromethamine|gluconate|etexilate)$/,'').replace(/[^a-z0-9]+/g, '-');
  const drug = {
    id: drugs.some((d) => d.id === id) ? name.replace(/[^a-z0-9]+/g, '-') : id,
    name: opts.inn ?? cap(name.replace(/ (hydrochloride|besylate|maleate|fumarate|tartrate|cilexetil|erbumine|tromethamine|hyclate|axetil|sulfate|citrate|gluconate|etexilate)$/, '')),
    usName: cap(name),
    group,
    aliases: [...new Set([name, ...(opts.inn ? [opts.inn.toLowerCase()] : []), ...aliases])],
    rxcui, atc,
    tags: [...new Set([...tagsFromAtc(atc), ...(opts.tags ?? [])])],
    label: r && { setId: r.set_id ?? r.openfda?.spl_set_id?.[0], effective: r.effective_time, product: opts.product ?? cap(r.openfda?.brand_name?.[0] ?? name), maker: opts.maker ?? r.openfda?.manufacturer_name?.[0] ?? '' },
    sections: Object.fromEntries(Object.entries(SECTIONS).map(([key, from]) => [key, clean(from.map((f) => r?.[f]?.[0]).find(Boolean), key)]).filter(([, v]) => v)),
  };
  drugs.push(drug);
  raw.set(drug.id, r ?? {});
}
for (const [brand, parts] of Object.entries(COMBINATIONS)) for (const id of parts) if (!drugs.some((d) => d.id === id)) throw new Error(`${brand}: ${id} is not in the list`);
const combinations = Object.entries(COMBINATIONS).map(([name, parts]) => ({ name, drugs: parts }));
const interactions = evidence(drugs, raw);
const last = (await getJson('https://api.fda.gov/drug/label.json?limit=1'))?.meta?.last_updated;
writeFileSync(OUT, JSON.stringify({ source: 'openFDA drug labelling; NLM RxNav (RxNorm, ATC)', labelsUpdated: last, built: new Date().toISOString().slice(0, 10), drugs, combinations, interactions }));
console.log({ drugs: drugs.length, combinations: combinations.length, noLabel: drugs.filter((d) => !d.label).map((d) => `${d.id} [${d.tags}]`), noInteractionsSection: drugs.filter((d) => d.label && !d.sections.interactions).map((d) => d.id), noAtc: drugs.filter((d) => !d.atc.length).map((d) => d.id), interactions: interactions.length, bytes: readFileSync(OUT).length });

function cap(s) {
  return s.toLowerCase().replace(/^./, (c) => c.toUpperCase());
}
