/** Pure text work for build.mjs: label sections, class tags from ATC, and the sentences in which one label names another medicine. */

/** Section shown in the app -> label fields, best first. */
export const SECTIONS = {
  boxed: ['boxed_warning'],
  uses: ['indications_and_usage', 'purpose'],
  dosage: ['dosage_and_administration'],
  contraindications: ['contraindications', 'do_not_use'],
  interactions: ['drug_interactions', 'ask_doctor_or_pharmacist'],
  warnings: ['warnings_and_cautions', 'warnings'],
  pregnancy: ['pregnancy', 'pregnancy_or_breast_feeding'],
  children: ['pediatric_use'],
};
const LIMIT = { boxed: 1400, uses: 900, dosage: 1600, contraindications: 1200, interactions: 3000, warnings: 1600, pregnancy: 900, children: 700 };

const squash = (s) => s.replace(/\s+/g, ' ').replace(/([a-z])- (?!and\b|or\b|to\b)(?=[a-z])/g, '$1-').replace(/ ([,.;:)])/g, '$1').replace(/\( /g, '(').trim();
/** Label references such as "( 7.1 )", "[see Warnings and Precautions (5.2)]" and "7.3 " say nothing outside the full label. */
const strip = (s) =>
  squash(s.replace(/\[\s*see[^\]]*\]/gi, ' ').replace(/\(\s*see[^)]*(\([^)]*\)[^)]*)*\)/gi, ' ').replace(/\(\s*\d+(\.\d+)*(\s*,\s*\d+(\.\d+)*)*\s*\)/g, ' ').replace(/[•●▪]/g, ' '));

export function clean(text, key) {
  if (!text) return undefined;
  let s = strip(text).replace(/^\d+(\.\d+)?\s+/, '').replace(/^(BOXED WARNING|WARNING:?|INDICATIONS? (AND|&) USAGE|DOSAGE (AND|&) ADMINISTRATION|CONTRAINDICATIONS|DRUG INTERACTIONS|WARNINGS AND PRECAUTIONS|WARNINGS|Pregnancy|Pediatric Use|PURPOSE)[:\s]+/i, '');
  if (s.length > LIMIT[key]) s = s.slice(0, LIMIT[key]).replace(/[^.]*$/, '').trim() || s.slice(0, LIMIT[key]);
  return s;
}

/** ATC groups the safety rules and the label wording talk about. */
const ATC_TAGS = [
  [/^M01A/, 'nsaid'], [/^B01AA/, 'anticoagulant', 'warfarin-like'], [/^B01A[BEF]/, 'anticoagulant'], [/^B01AC/, 'antiplatelet'],
  [/^N06AB/, 'ssri'], [/^N06AX(16|21)?$/, null], [/^N06AA/, 'tca'], [/^N06A[FG]/, 'maoi'], [/^N05(BA|CD)/, 'benzodiazepine'], [/^N02A/, 'opioid'],
  [/^J01C/, 'penicillin'], [/^J01D/, 'cephalosporin'], [/^J01FA/, 'macrolide'], [/^J01AA/, 'tetracycline'], [/^J01MA/, 'fluoroquinolone'], [/^J01E/, 'sulfonamide'], [/^J02AC/, 'azole'],
  [/^C10AA/, 'statin'], [/^C09[AB]/, 'ace-inhibitor'], [/^C09[CD]/, 'arb'], [/^C03/, 'diuretic'], [/^C03C/, 'loop-diuretic'], [/^C03[AB]/, 'thiazide'], [/^C03D/, 'potassium-sparing-diuretic'], [/^C07A/, 'beta-blocker'], [/^C07AA/, 'non-selective-beta-blocker'], [/^C08/, 'calcium-channel-blocker'],
  [/^H02AB/, 'corticosteroid'], [/^A10BB/, 'sulfonylurea'], [/^A10/, 'diabetes'], [/^L04A/, 'immunosuppressant'], [/^N01BB/, 'local-anaesthetic'], [/^M05B/, 'antiresorptive'], [/^A02BC/, 'ppi'], [/^N05A[^N]/, 'antipsychotic'], [/^N05CF/, 'sedative'],
];
export function tagsFromAtc(atc) {
  const tags = new Set();
  for (const { code } of atc) for (const [re, ...t] of ATC_TAGS) if (re.test(code)) t.filter(Boolean).forEach((x) => tags.add(x));
  return [...tags];
}

/** How labels name whole groups. */
const CLASS_WORDS = {
  nsaid: 'nsaids?|non-?steroidal anti-?inflammatory (?:drugs?|agents?|medicines?)',
  anticoagulant: '(?<!coumarin[ -])(?<!coumarin-type )(?<!coumarin derivative )(?:oral )?anticoagulants?', 'warfarin-like': 'coumarin(?:-type)?(?: anticoagulants?)?|vitamin k antagonists?', antiplatelet: 'anti-?platelet (?:agents?|drugs?|medicines?)|platelet aggregation inhibitors?|p2y ?12 (?:platelet )?inhibitors?',
  snri: 'snris?|serotonin(?:-| and |/| )?norepinephrine reuptake inhibitors?|serotonergic (?:drugs?|agents?)', ssri: 'ssris?|selective serotonin re-?uptake inhibitors?|serotonergic (?:drugs?|agents?)|serotonin reuptake inhibitors?', tca: 'tricyclic antidepressants?|tricyclics|tcas?', maoi: 'maois?|monoamine oxidase (?:\\(mao\\) )?inhibitors?|mao inhibitors?',
  benzodiazepine: 'benzodiazepines?(?!-related)|(?:cns|central nervous system(?: \\(cns\\))?) depressants?', opioid: 'opioids?(?: analgesics?)?|opiates?|(?<!non-?)narcotics?(?: analgesics?)?(?! antagonist)', macrolide: 'macrolides?(?: antibiotics?| antibacterials?)?', azole: 'azole antifungals?|azole antimycotics?',
  penicillin: 'penicillins?', tetracycline: 'tetracyclines?', fluoroquinolone: '(?:fluoro)?quinolones?', statin: 'statins?|hmg-?coa reductase inhibitors?',
  'ace-inhibitor': '(?:ace|angiotensin[- ]converting enzyme)[- ]inhibitors?', arb: 'angiotensin (?:ii )?receptor (?:blockers?|antagonists?)|arbs?', diuretic: '(?<!loop |thiazide |sparing |thiazide-type )diuretics?', 'loop-diuretic': 'loop diuretics?', thiazide: 'thiazides?(?:-type)?(?: diuretics?)?', 'potassium-sparing-diuretic': 'potassium[- ]sparing diuretics?',
  'beta-blocker': '(?:beta[- ]?|(?<=β-))(?:adrenergic[- ])?(?:receptor[- ])?block(?:ers?|ing (?:agents?|drugs?))', 'non-selective-beta-blocker': 'non-?selective beta-?(?:adrenergic )?-?(?:blockers?|antagonists?)', 'calcium-channel-blocker': 'calcium[- ]channel[- ]block(?:ers?|ing agents?)|calcium antagonists?',
  corticosteroid: '(?:cortico|gluco)-?(?:steroids?|corticoids?)|steroid drugs?', sulfonylurea: 'sulfonylureas?', immunosuppressant: 'immunosuppress(?:ants?|ive agents?|ive drugs?)', contraceptive: '(?:oral|hormonal) contraceptives?', epinephrine: 'epinephrine|vasopressors?|sympathomimetic(?:s| amines?)', diabetes: '(?<!thiazolidinedione )anti-?diabetic (?:agents?|drugs?)|(?:oral )?hypoglycemic agents?', 'local-anaesthetic': 'local anesthetics?', antiresorptive: 'bisphosphonates?', antipsychotic: 'anti-?psychotics?(?: agents?| drugs?)?', sedative: '(?:non-benzodiazepine )?sedatives?(?:/| or |[- ])hypnotics?',
  mineral: '(?:multi|poly|di)valent (?:metal )?cations?(?:-containing products?)?|metal cations?',
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[ -]');
/** A group word that belongs to one medicine of the list only. */
const ALSO = { acenocoumarol: 'warfarin', aspirin: 'salicylates?', 'sulfamethoxazole-and-trimethoprim': 'sulfonamides?(?: antibiotics?)?', chlorzoxazone: 'muscle relaxants?', tizanidine: 'muscle relaxants?', hydroxyzine: 'antihistamines?', haloperidol: 'butyrophenones?',
  calcium: 'calcium supplements?|(?:antacids?|products?|medications?) containing[^.;:]{0,50}\\bcalcium', iron: 'iron salts?|iron[- ](?:containing )?(?:preparations?|products?|supplements?)|oral iron|containing[^.;:]{0,60}\\biron', zinc: 'zinc', antacid: 'antacids?|(?:aluminum|magnesium)(?:-? (?:and|&|or) (?:aluminum|magnesium))?(?: hydroxides?|-containing antacids?)' };
/** Names that are too general or too short to look for in prose. */
const SKIP = new Set(['insulin', 'codeine', 'lithium carbonate', 'calcium']);

/** Statements that rule an interaction out are not warnings. */
const NEGATIVE = /\bno (?:clinically |statistically )?(?:significant|relevant|meaningful|important|apparent|evidence|effect|pharmacokinetic|dosage adjust|dos(?:e|ing) adjust|adjustment)|\b(?:did|does|do|was|were|is|are|has|have) not (?:significantly |substantially |been |meaningfully |appear to |expected to )*(?:affect|alter|change|influence|interact|interfere|observed|reported|increase|decrease|modif|impact|result|potentiate|required|necessary)|\bwithout (?:clinically )?(?:significant|relevant)|\bno precautions\b|\bmay be administered to patients taking\b|\bunaffected\b|\bha(?:ve|s) not been (?:formally |specifically )?studied\.$|\bnot to interact\b|\bnot (?:clinically )?(?:significant|relevant|meaningful)/i;
const CONTRA = /contraindicated|must not be|do not (?:co-?administer|use|take|administer)|should not be (?:used|co-?administered|given|taken|administered|combined)/i;
const AVOID = /\bavoid|not (?:generally )?recommended|life-threatening|fatal|\bdeaths?\b|rhabdomyolysis|serotonin syndrome|torsade|serious (?:bleed|hemorrh|and)|profound sedation|respiratory depression|hypertensive crisis/i;

/** Words with which a label says what happens, or what to do, when both are taken. */
const EFFECT = /\b(?:risks?|increas\w*|decreas\w*|reduc\w*|bleed\w*|blood loss|\w*toxic\w*|monitor\w*|avoid\w*|caution\w*|contraindicated|potentiat\w*|enhanc\w*|diminish\w*|additive|prolong\w*|elevat\w*|impair\w*|inhibit\w*|\w*tensi(?:on|ve)|hyp(?:o|er)(?:glyc|kal|natr)\w*|severe|serious|fatal|adjust\w*|exacerbat\w*|interfere\w*|lower\w*|rais\w*|higher|recommended|should|do not|syndrome|ask a doctor|myopathy|rhabdomyolysis|bradycardia|heart (?:block|failure)|seizures|convulsions|hallucinations|\w*penia|antagoni[sz]e|absence status|less effective|limit|discontinued|infections|interactions?(?! stud)|delirium|depletion|observed|accelerat\w*|no experience|see warnings section|sedation|respiratory depression|adverse (?:events|reactions))\b/i;
/** The medicine is named, but not as something to watch when both are taken: studies, laboratory tests, mixing in one drip, one member of a group. */
const NOT_BOTH = /\bCLASS study\b|well tolerated|not anticipated|not suggest|(?:presence or|or in the) absence of|\bno [\w-]+(?: [\w-]+)? (?:was|were) (?:reported|observed|seen)|are clinically euthyroid|did not induce|insufficient to establish|refer to the (?:contraindications|drug interactions)|in a clinical pharmacology study|stud(?:y|ies) evaluated the|similar to cimetidine|aspirin-sensitive|fenamates|physically incompatible|suppression test|\bDLIS\b|infant whose mother|confirmatory tests|false-positive|had less effect|high-dose fentanyl|operating machinery|non-?depolarizing|tricyclic muscle relaxant|non-?sedating antihistamines|prophylactic treatment with|patients reported NSAID use|bronchospasm after taking|was similar to|times more potent than/i;

/** Words for taking two medicines at the same time. */
const BOTH = /concomitant|co-?administ|combination|concurrent|with other|together with/i;

/** A list of allergies is about one medicine, not about two taken together. */
const ALLERGY = /hypersensitiv|sensitivity to|allerg|anaphyla|cross-?react/i;
/** Words that make a following list examples of the group, not a limit to those names. */
const EXAMPLES = /\b(?:e\.g|such as|including|include|examples?|like)\b/i;
const HEADINGS = /^(?:(?:DRUG INTERACTIONS|CONTRAINDICATIONS|WARNINGS(?: AND PRECAUTIONS)?|PRECAUTIONS|BOXED WARNING|Drug Interactions|Clinical Impact:?|Intervention:?|Clinical Comment:?|Interacting Drug Interaction|Local Anesthetics(?= The ))\s+(?:\d+(?:\.\d+)*\s+)?)+/;

/** Statements about a solution with adrenaline are not about the same anaesthetic without it. */
const VASOCONSTRICTOR = /epinephrine|vasopressor|vasoconstrictor|sympathomimetic/i;
/** Labels write "macrolides" where they mean those that block CYP3A4. These two do not; what labels say about them as a group is this: */
const NOT_CYP3A4 = { azithromycin: /\bQT\b|anticoagul|coumarin|bactericidal|ergotamine|atorvastatin/i, spiramycin: /\bQT\b|anticoagul|coumarin|bactericidal/i };
const ingredients = (id) => id.split('-and-').map((x) => x.replace(/-(hydrochloride|sodium)$/, ''));

/**
 * When a sentence names one member of a group, the word for the group may be only a heading ("Benzodiazepines: Midazolam …") or
 * part of a phrase ("the anticoagulant effect of warfarin"). Then it says nothing about the other members.
 */
function wholeGroup(s, words) {
  return [...s.matchAll(new RegExp(words.source, 'gi'))].some((x) => {
    const after = s.slice(x.index + x[0].length);
    if (/\bother $/i.test(s.slice(0, x.index))) return true; // "aspirin and other NSAIDs"
    return x.index > 24 && !/^(?::| —| [A-Z][a-z])/.test(after) && !/^(?:statin|hmg-?coa reductase inhibitor|anticoagulant|beta-?blocker)$/i.test(x[0]);
  });
}

/** "Concomitant use with other NSAIDs" is about two of the group; "as with other NSAIDs" is not. */
const twoOfGroup = (before) =>
  /\b(?:concomitant\w*|concurrent\w*|co-?administ\w*|combin\w*|use[sd]?|treatment)\b[^.;]{0,90}\b(?:with|and) (?:any )?other (?:oral |β-)?$/i.test(before) && !/\b(?:as|than|compared|observed|reported|seen) with (?:any )?other (?:oral |β-)?$/i.test(before);

/** The one statement about the own group that is about two products: the cartridges of two anaesthetics count together. */
const ADDITIVE = /toxic effects of local anesthetics are additive/i;

/** The sentence is about something else than taking these two medicines together. */
function beside(s, from, to, named) {
  if (from.tags.includes('nsaid') && /pemetrexed/i.test(s)) return true; // which NSAIDs to stop before that infusion
  if (to.id === 'enoxaparin' && !named && /\boral\b|\bINR\b|prothrombin|apixaban/i.test(s)) return true; // an injection
  if (to.id === 'midazolam' && /probe substrate/i.test(s)) return true; // named only as the yardstick
  if ([from, to].some((d) => d.tags.includes('local-anaesthetic') && !d.tags.includes('vasoconstrictor')) && VASOCONSTRICTOR.test(s)) return true;
  if ([from, to].every((d) => d.tags.includes('local-anaesthetic')) && !named && !ADDITIVE.test(s)) return true;
  if (to.id === 'haloperidol' && !named && /atypical antipsychotics?/i.test(s)) return true;
  if (to.tags.includes('antipsychotic') && !named && (/(?:specific|certain) antipsychotics/i.test(s) || (to.id !== 'haloperidol' && /classes of antipsychotic/i.test(s)))) return true;
  if (from.id === 'rifampin' && to.tags.includes('opioid') && !named) return true; // oxycodone and morphine
  if (['rifampin', 'carbamazepine', 'phenytoin'].includes(to.id) && /discontinuation of a (?:cytochrome P450 3A4|CYP3A4) inducer/i.test(s)) return true; // what happens when it is stopped
  if (to.id === 'denosumab' && !named && /bisphosphonate/i.test(s)) return true;
  if (to.id === 'selegiline' && !named && /non-?selective (?:mao\b|monoamine)/i.test(s)) return true;
  if (to.id in NOT_CYP3A4 && (named ? /void of/i.test(s) : !NOT_CYP3A4[to.id].test(s))) return true;
  if (from.id === 'warfarin' && to.id === 'acenocoumarol' && !named) return true; // its own name there is not the group
  if (to.tags.includes('benzodiazepine') && !named && /triazolo-?benzodiazepines?/i.test(s) && !['alprazolam', 'midazolam'].includes(to.id)) return true;
  if (!named && ['amlodipine', 'nifedipine'].includes(to.id) && /(?:verapamil|diltiazem)[- ]type|type of calcium|phenylalkylamine/i.test(s)) return true;
  // A label that names its own ingredient writes about itself, unless it warns of a second product with it. The adrenaline that two cartridges share is not what the sentence is about.
  return ingredients(from.id).some((x) => x !== 'epinephrine' && ingredients(to.id).includes(x)) && !/\bcontain(?:s|ing)?\b|combination therapy/i.test(s);
}

/** Tables that the label text runs together: where a new row begins, and what is left out (shown as "…"). */
const MEND = {
  aspirin: [[/(?<=[^.\s]) (?=(?:Stomach bleeding warning|The chance is higher|Do not use if|Ask a doctor|Stop use|If pregnant)\b)/g, '. ']], // no full stops on the package
  amiodarone: [[/ (Pharmacodynamic Interactions|Pharmacokinetic Interactions)(?= )/g, '. $1']],
  digoxin: [
    [/Digoxin concentrations increased (greater|less) than 50% (.*?)(?= Digoxin concentrations)/g, (_, how, table) =>
      table.match(/[A-Z][a-z]+(?: (?:NA|\d+(?: to \d+)?%)){2}/g).map((row) => `Digoxin concentrations increased ${how} than 50% … ${row}.`).join(' ')],
  ],
  ciprofloxacin: [[/ (?=(?:Drug\(s\) Affecting Pharmacokinetics of Ciprofloxacin|Caffeine\/Xanthine Derivatives) )/g, '. ']],
  'mycophenolate-mofetil': [[/Table \d+ Drug Interactions with Mycophenolate mofetil that Affect Mycophenolic Acid \(MPA\) Exposure /g, '. ']],
  esomeprazole: [[/(?<=for specific antiretroviral drugs) (?=Warfarin Clinical Impact)/g, '. ']],
  phenelzine: [[/A List of Dibenzazepine Derivative Drugs by Generic Name Follows:.*?(?=NARDIL should be used)/, '']],
  phenytoin: [
    [/ (Drugs that may (?:increase|decrease|either increase or decrease) phenytoin serum levels|Drugs whose level is decreased by phenytoin|Warfarin Increased and decreased PT)/g, '. $1'],
    [/Antacids Antacids may affect absorption of phenytoin\..{0,160}?same time of day/, '…'],
    [/(?<=coadministered with warfarin) (?=Other Corticosteroids)/, '. Drugs whose efficacy is impaired by phenytoin … '],
  ],
  rifampin: [[/ (?=(?:Effect of Other Drugs on Rifampin|Levothyroxine Decrease|Losartan Parent|Methadone In patients|Other Drugs Enalapril|Chloramphenicol Decrease|Clarithromycin Decrease|Dapsone Rifampin) )/g, '. '], [/ [*†‡§¶#ßÞàèòØ](?:,[*†‡§¶#ß])*(?= )/g, ''], [/ (Antiretrovirals|Hepatitis C Antiviral|Systemic Hormonal Contraceptives|Anticonvulsants|Antiarrhythmics|Antiestrogens|Antithrombotic Agents|Antipsychotics|Oral Anticoagulants|Antifungals|Beta-blockers|Benzodiazepines|Benzodiazepine-Related Drugs|Calcium Channel Blockers|Corticosteroids|Cardiac Glycosides|Fluoroquinolones|Oral Hypoglycemic Agents|Immunosuppressive Agents|Narcotic Analgesics|Selective 5-HT ?3 Receptor Antagonists|Numerous cases in the literature|Statins|Itraconazole Prevention|Ticagrelor Prevention|Thiazolidinediones|Tricyclic Antidepressants)(?= )/g, '. $1']],
};
/** A long list is quoted in part: how it begins, then the place with the name. */
const LONG = 700;
function excerpt(s, at) {
  const colon = s.slice(90, 330).lastIndexOf(':');
  const lead = colon >= 0 ? s.slice(0, 91 + colon) : s.slice(0, 150).replace(/[\s,]+\S*$/, '');
  const end = s.slice(at + 60, at + 160).search(/, |\. | (?=[A-Z])/);
  const to = end < 0 ? s.length : at + 60 + end;
  if (at < lead.length + 110) return `${s.slice(0, to)} …`;
  const from = at - 90 + s.slice(at - 90, at).search(/(?<=, )|(?<= )(?=[A-Z])|(?<= )/);
  return `${lead} … ${s.slice(from, to)} …`;
}
/** "Examples: …", "These drugs include …" and the like say nothing without the sentence before. */
const NEEDS_BEFORE = /^(?:Examples?\b|These (?:drugs |agents |medications |medicines |medicinal products )?include|These drugs should|Such (?:drugs|agents|medications)|Whether this|(?:This|The) (?:possible |potential )?(?:drug )?interaction (?:should|exists)|When administering these drugs|The chance is higher)/;
/** "Avoid concomitant use." and the like belong to the sentence before. */
const FOLLOWS = /^(?:(?:Concurrent|Concomitant) use of these (?:agents|drugs)|Co-?administration of these|Avoid (?:concomitant|concurrent) use(?: with| and\b|\.)|Therefore, the concomitant use)/;
/** Where a run-together table begins its next row: "Examples: quinidine, paroxetine and bupropion | Inhibitors of CYP3A4 Clinical Impact: …". */
const ROW = /(?<=[a-z0-9)])(?<!\b(?:and|or|of|with|the|to|by|for|in|as|[Ee]xamples?|John[’']s)) (?=[A-Z][A-Za-z0-9]{2,})/;
const rows = (s) => {
  const at = /^Examples?:? (?!of\b)/.test(s) ? s.search(ROW) : -1;
  return at < 0 ? [s] : [s.slice(0, at), s.slice(at + 1)];
};
/** The examples stand at the end of a table row; what happens stands at its beginning: "… Clinical Impact: … Intervention: … Examples: …". */
function rowOf(all, i) {
  const from = Math.max(0, i - 16);
  const at = from + all.slice(from, i).findLastIndex((x) => /Clinical Impact\b/.test(x));
  if (at < from) return `${all[i - 1]} ${all[i]}`;
  // "Paroxetine tablets are a CYP2D6 inhibitor." needs the sentence after it.
  const used = all[at].replace(/^.*?Clinical Impact:?/, '').length < 60 && i - at > 1 ? 2 : 1;
  const rule = i - at > used && (CONTRA.test(all[i - 1]) || /^Avoid\b/.test(all[i - 1])) ? `${all[i - 1]} ` : '';
  return `${all.slice(at, at + used).join(' ')} ${i - at > used + (rule ? 1 : 0) ? '… ' : ''}${rule}${all[i]}`;
}
const sentences = (text) => {
  const all = split(text).flatMap(rows);
  return all
    .map((s, i) => {
      if (i && /^Examples?\b/.test(s)) return { s: rowOf(all, i), next: all[i + 1] };
      if (i && NEEDS_BEFORE.test(s)) return { s: `${all[i - 1]} ${s}`, next: all[i + 1] };
      return FOLLOWS.test(all[i + 1] ?? '') ? { s: `${s} ${all[i + 1]}`, next: all[i + 2] } : { s, next: all[i + 1] };
    })
    .filter(({ s }) => s.length > 25 && s.length < 2200);
};
const split = (text) =>
  strip(text)
    .replace(/\b(e\.g|i\.e|vs|approx|Dr|No|St|U\.S)\./g, '$1\u0001')
    .split(/(?<=[.!?]|(?<!\betc)\.\))\s+(?=[A-Z0-9(])/)
    .map((s) => s.replace(/\u0001/g, '.').replace(/^\d+(\.\d+)*\s+/, '').replace(HEADINGS, '').trim())
    .filter(Boolean);

const PLACES = [
  ['contraindications', ['contraindications']],
  ['boxed', ['boxed_warning']],
  ['interactions', ['drug_interactions', 'ask_doctor_or_pharmacist']],
  ['warnings', ['warnings_and_cautions', 'warnings', 'precautions', 'do_not_use', 'ask_doctor']],
];

/**
 * Every "contraindicated" result was read by hand (2026-12-27). In these the wording belongs to another medicine in the same
 * flattened table, or to a stronger member of the group; the label sentence stays, with the lower reading.
 */
const READ_LOWER = new Set(['warfarin|tamsulosin', 'acenocoumarol|tamsulosin', 'clarithromycin|quetiapine', 'azithromycin|simvastatin', 'spiramycin|simvastatin', 'fluoxetine|olanzapine', 'fluconazole|ivabradine']);

const MAO_LIST = 'Concomitant treatment with monoamine oxidase inhibitors (MAOIs), or within 14 days following discontinuation of treatment with an MAOI, because of the risk of hypertensive crisis.';
/**
 * Contraindications that the reading below misses, because the label writes them as a list or over several
 * sentences. They were found by searching every contraindications section for the other medicines and groups (2026-12-27). The build stops when a
 * label no longer has the sentence.
 */
const READ_BY_HAND = {
  'nitroglycerin|sildenafil': ['nitroglycerin', 'contraindications', 'Do not use nitroglycerin sublingual tablets in patients who are taking PDE-5 Inhibitors, such as avanafil, sildenafil, tadalafil, vardenafil hydrochloride.'],
  'eplerenone|clarithromycin': ['eplerenone', 'contraindications', 'Eplerenone Tablets are contraindicated in all patients with: serum potassium >5.5 mEq/L at initiation, creatinine clearance ≤30 mL/min, or concomitant administration of strong CYP3A inhibitors (e.g., ketoconazole, itraconazole, nefazodone, troleandomycin, clarithromycin, ritonavir, and nelfinavir).'],
  'ivabradine|clarithromycin': ['ivabradine', 'interactions', 'The concomitant use of strong CYP3A4 inhibitors is contraindicated. Examples of strong CYP3A4 inhibitors include azole antifungals (e.g.,itraconazole), macrolide antibiotics (e.g., clarithromycin, telithromycin), HIV protease inhibitors (e.g.nelfinavir), and nefazodone.'],
  'sumatriptan|ergotamine-and-caffeine': ['sumatriptan', 'interactions', 'Because these effects may be additive, use of ergotamine-containing or ergot-type medications (like dihydroergotamine or methysergide) and sumatriptan tablets within 24 hours of each other is contraindicated.'],
  'sumatriptan|phenelzine': ['sumatriptan', 'contraindications', 'Concurrent administration of a monoamine oxidase (MAO)-A inhibitor or recent (within 2 weeks) use of an MAO-A inhibitor'],
  'methylphenidate|phenelzine': ['methylphenidate', 'contraindications', MAO_LIST],
  'methylphenidate|selegiline': ['methylphenidate', 'contraindications', MAO_LIST],
  'imipramine|phenelzine': ['imipramine', 'contraindications', 'The concomitant use of monoamine oxidase inhibiting compounds is contraindicated.'],
  'imipramine|selegiline': ['imipramine', 'contraindications', 'The concomitant use of monoamine oxidase inhibiting compounds is contraindicated.'],
  'acetaminophen-and-codeine|phenelzine': ['acetaminophen-and-codeine', 'contraindications', 'Concurrent use of monoamine oxidase inhibitors (MAOIs) or use of MAOIs within the last 14 days.'],
};

/** Words that join a heading ("Warfarin and other Oral Anticoagulants"), words that begin a sentence after one, and what follows a medicine that begins it. */
const JOINS = new Set('and or of with other the by for in to from as than on that like a an including'.split(' '));
const STARTS = /^(?:The|In|When|Concomitant|Concurrent|Combined|There|Patients|Co-?administration|It|Caution|Because|Although|Some|Both|If|Interactions?|Serum|Plasma|Clinical|Administration|Since|Studies|Cases?|During|Care|Avoid|Do|Monitor|Consider|Use|Published|Increased?|Decreased?|Reports?|Severe|Addition|Initiation|After|Sporadic|Hallucinations|Hypotension|Bradycardia|Catecholamine|Serotonin|Impairment|Simultaneous|Elevated|Potentially|Potential|Due|Altered|No)$/;
const VERBAL = /^(?:has|have|may|can|should|must|is|are|was|were|will|does|did|increases?|decreases?|inhibits?|displaces|potentiates?|enhances?|reduces?|interacts?|induces?|therapy|sodium|tablets?|administered)$/;
/** These three labels give their interactions as tables: the medicine, what to do, what happens. */
const CELLS = {
  ciprofloxacin: (q) => q.replace(/ (Avoid Use|Use with caution|Contraindicated) (?=[A-Z(])/g, ' — $1 — ').replace(/(?<=[a-z)]) (?=(?:Anticoagulant|Decreased|Monitor|To|If|May|Hypoglycemia|Ciprofloxacin|Serious|The) )/g, ' — ').replace('caution — (Increase', 'caution (Increase'),
  'sulfamethoxazole-and-trimethoprim': (q) => q.replace(/(?<=[a-z)]|\bINR) (?=(?:Avoid|Monitor|In|There|Increased|Sulfonamides|Sulfamethoxazole|Like|The|It) )/g, ' — '),
  rifampin: (q) => q.replace(/ Prevention or Management:? (?=[A-Z])/g, ' — Prevention or Management: ').replace(/ (?=(?:Decreased?|Increased?) (?:exposure|AUC|plasma|steady|active|irinotecan|concentrations))/g, ' — ').replace(/((?:exposure|\d%|(?<=Management: .*)[a-z]+)) (?=[A-Z][a-z]+ [—A-Z])/g, '$1; ')
    .replace(/(?<=[a-z]|on Rifampin)(?<! on) (?=(?:Rifampin|Concomitant) )/g, ' — '),
};

/**
 * A label is published with headings and tables; the plain text of it runs them into the sentence: "Diuretics Clinical studies
 * have shown …". A dash stands where the heading or the table cell ended. No word is added, changed or left out.
 */
export function readable(quote, label, names) {
  let q = quote.replace(/([^.])\.\.$/, '$1.').replace(/^Table \d+: .{0,160}? Recommendation Comments /, '');
  if (CELLS[label]) return CELLS[label](q);
  const words = q.split(' ');
  let last = -1; // the capitalised word before the first small one that does more than join: there the sentence begins
  for (const [i, word] of words.slice(0, 22).entries()) {
    if (/[.;:]$/.test(word)) { last = -1; break; }
    if (/^\(?[A-Z0-9]/.test(word)) last = i;
    else if (!JOINS.has(word.replace(/[,)]+$/, ''))) break;
  }
  const impact = /^([^.;]{3,110}?) Clinical Impact:? /.exec(q);
  if (impact) q = `${impact[1]} — Clinical Impact: ${q.slice(impact[0].length)}`;
  else if (last > 0 && !STARTS.test(words[0]) && !JOINS.has(words[last - 1].toLowerCase())) {
    const start = words[last], next = words[last + 1] ?? '';
    if ((STARTS.test(start) && !/^[A-Z]/.test(next)) || (names.has(start.toLowerCase()) && VERBAL.test(next))) q = `${words.slice(0, last).join(' ')} — ${words.slice(last).join(' ')}`;
  }
  return q;
}

/**
 * For every pair, the clearest sentence in which one medicine's own label names the other (or its group).
 * `says` is what the label itself says: contraindicated, avoid, or caution. It is a reading of the wording, not a grade of ours.
 */
export function evidence(drugs, raw) {
  const full = (id, place) => strip(PLACES.find(([p]) => p === place)[1].map((f) => raw.get(id)[f]?.join(' ')).filter(Boolean).join(' '));
  const byHand = new Map(Object.entries(READ_BY_HAND).map(([pair, [label, place, quote, says = 'contraindicated']]) => {
    for (const part of quote.split(' … ')) if (!full(label, place).includes(part)) throw new Error(`The label of ${label} no longer says: ${part}`);
    return [pair.split('|').sort().join('|'), { label, place, says, named: true, quote }];
  }));
  const own = new Map(drugs.map((d) => [d.id, d.aliases.filter((a) => a.length > 4 && !SKIP.has(a)).map(esc)]));
  // A new numbered section begins a new sentence, also where the list before it has no full stop.
  const mended = (id, s) => (MEND[id] ?? []).reduce((t, [from, to]) => t.replace(from, to), s.replace(/(?<![.:;]) (?=[57]\.\d{1,2} [A-Z][a-z])/g, '. ').replace(/(?<=quinine, sulfasalazine) (?=[A-Z])/g, '. '));
  // "Table 2: Clinically Significant Drug Interactions with Celecoxib | Drugs that Interfere with Hemostasis Clinical Impact: …": the title of the table is not part of the row.
  const title = (id) => new RegExp(`^.{0,90}?\\bTable \\d+[:.]? [^.:]{0,140}?\\b(?:${own.get(id).join('|')})\\b(?: (?:calcium|sodium|hydrochloride|potassium|tablets|capsules|delayed-release|extended-release))*(?: Effects on Other Drugs)? (?=[A-Z][^.]{0,120}Clinical Impact\\b)`, 'i');
  // In the highlights every point ends with its section number and nothing else.
  const points = (s) => s.replace(/(?<=[^\s.:;])\s*\(\s*\d+(?:\.\d+)*(?:\s*,\s*\d+(?:\.\d+)*)*\s*\)\s*[•●▪]?\s*(?=[A-Z])/g, '. ');
  const text = new Map(drugs.map((d) => [d.id, PLACES.flatMap(([place, fields]) => sentences(mended(d.id, strip((place === 'interactions' ? points : String)(fields.map((f) => raw.get(d.id)[f]?.join(' ')).filter(Boolean).join(' '))))).map(({ s, next }) => ({ place, s: s.replace(title(d.id), ''), next })))]));
  const byName = new Map(drugs.map((d) => [d.id, own.get(d.id).length ? new RegExp(`\\b(?:${own.get(d.id).join('|')})\\b`, 'i') : null]));
  const byClass = new Map(drugs.map((d) => {
    const w = [...d.tags.map((t) => CLASS_WORDS[t]), ALSO[d.id]].filter(Boolean);
    return [d.id, w.length ? new RegExp(`\\b(?:${w.join('|')})\\b`, 'i') : null];
  }));
  /** The names of the other members of its groups; the medicine that the label is about does not count. */
  const siblings = new Map();
  const others = (d, from) => {
    const key = `${d.id}|${from.tags.some((t) => CLASS_WORDS[t] && d.tags.includes(t)) ? from.id : ''}`;
    if (!siblings.has(key)) {
      const names = drugs.filter((o) => o.id !== d.id && o.id !== from.id && !(d.id === 'acenocoumarol' && o.id === 'warfarin') && o.tags.some((t) => CLASS_WORDS[t] && d.tags.includes(t))).flatMap((o) => own.get(o.id));
      siblings.set(key, names.length ? new RegExp(`\\b(?:${names.join('|')})\\b`, 'i') : null);
    }
    return siblings.get(key);
  };
  const firstWords = new Set(drugs.flatMap((d) => [d.usName, d.name, ...d.aliases]).map((n) => n.split(' ')[0].toLowerCase()).filter((n) => n.length > 3));
  const out = [];
  for (let i = 0; i < drugs.length; i++)
    for (let j = i + 1; j < drugs.length; j++) {
      const [a, b] = [drugs[i], drugs[j]];
      const hits = [];
      for (const [from, to] of [[a, b], [b, a]]) {
        const shared = to.tags.filter((t) => from.tags.includes(t));
        for (const { place, s: whole, next } of text.get(from.id)) {
          const named = byName.get(to.id)?.test(whole) ?? false;
          const found = named ? byName.get(to.id).exec(whole) : byClass.get(to.id)?.exec(whole);
          if (!found || NEGATIVE.test(whole)) continue;
          if (whole.length > LONG && place !== 'interactions' && place !== 'contraindications') continue;
          const s = whole.length > LONG ? excerpt(whole, found.index) : whole;
          const m = named ? null : byClass.get(to.id).exec(s);
          // A label writes about its own group all the time ("NSAIDs can cause ..."): only "with other NSAIDs" is about two of them.
          const ownGroup = !named && shared.some((t) => CLASS_WORDS[t] && new RegExp(`^(?:${CLASS_WORDS[t].replace('(?<=β-)', '')})$`, 'i').test(m[0]));
          if (ownGroup && !ADDITIVE.test(s) && !twoOfGroup(s.slice(0, m.index))) continue;
          if (ALLERGY.test(s) || NOT_BOTH.test(s) || beside(s, from, to, named)) continue;
          // A sentence that says nothing yet ("Certain … are metabolized by CYP3A4.") is read with the one after it, or not at all.
          const says0 = EFFECT.test(s) || place === 'contraindications' || place === 'boxed';
          if (!says0 && (!next || !EFFECT.test(next) || NEGATIVE.test(next) || NOT_BOTH.test(next) || /^[^.:]{0,90}Clinical (?:Impact|implication)/.test(next) || s.length + next.length > 620)) continue;
          if ((s.match(/\d%/g) ?? []).length > 4) continue; // a flattened table of numbers
          if (named && /derivative drugs by generic name/i.test(s)) continue;
          if (m && /\bthese $/i.test(s.slice(0, m.index))) continue; // "these statins" are the two that were named before
          // Outside the interactions section a name must come with words about taking both.
          if (place !== 'interactions' && !/concomitant|co-?administ|together|combin|concurrent|taking|with other|receiving|use(?:d)? with|along with|in patients (?:on|treated)/i.test(s)) continue;
          // In the warnings a group is often only part of who is at risk; it counts when the label speaks of taking both.
          if (m && place === 'warnings' && !BOTH.test(s)) continue;
          const at = named ? s.search(byName.get(to.id)) : m.index;
          // "Do not combine lovastatin or simvastatin" is not about every statin.
          const other = named ? -1 : s.search(others(to, from) ?? /$^/);
          const limited = other >= 0 && !EXAMPLES.test(s.slice(Math.max(0, other - 60), other));
          if (limited && !wholeGroup(s, byClass.get(to.id))) continue;
          const contra = CONTRA.exec(s);
          const near = contra && (at > contra.index ? at - contra.index < 150 : contra.index - at < (place === 'contraindications' ? 220 : 75)) && !/aliskiren|within \d+ minutes/i.test(s);
          // "… should not be used in patients with poor kidney function who also take …" depends on the patient.
          const depends = /CrCl|creatinine clearance|renal impairment/i.test(s) && !/contraindicated/i.test(s);
          const says = near && !limited && !depends ? 'contraindicated' : (AVOID.test(s) || (near && depends)) && !limited ? 'avoid' : 'caution';
          const strength = { contraindicated: 6, avoid: 5, caution: 0 }[says] + (named ? 4 : 0) + { contraindications: 2, boxed: 2, interactions: 3, warnings: 0 }[place] + (says0 ? 2 : 0) + (/Clinical Impact\b/.test(s) ? 1 : /^If /.test(s) ? -1 : 0) + (ADDITIVE.test(s) ? 6 : 0) - s.length / 400;
          hits.push({ label: from.id, place, says, named, quote: says0 ? s : `${s} ${next}`, strength });
        }
      }
      const read = byHand.get([a.id, b.id].sort().join('|'));
      if (read) hits.push({ ...read, strength: 99 }); // always the one that is shown
      if (!hits.length) continue;
      // What the label rules out comes first, however clearly another sentence names the medicine.
      hits.sort((x, y) => (y.says === 'contraindicated') - (x.says === 'contraindicated') || y.strength - x.strength);
      const best = hits[0];
      const other = hits.find((h) => h.label !== best.label);
      out.push({ a: a.id, b: b.id, evidence: [best, other].filter(Boolean).map(({ strength: _, ...e }) => ({ ...e, says: READ_LOWER.has(`${a.id}|${b.id}`) && e.says === 'contraindicated' ? 'caution' : e.says, quote: readable(e.quote, e.label, firstWords) })) });
    }
  return out;
}
