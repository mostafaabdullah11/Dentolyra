/**
 * Finds the words of the user interface in a source file and rewrites them to look up a translation.
 * The English text in the source is the key, so screens stay readable and nothing can be forgotten silently:
 * `untranslated.test.ts` compares this list with the Arabic dictionary.
 *
 *   <p>Signed by {name} on <b>{date}</b></p>   →  <p>{$tr("Signed by {0} on {1}", name, <b>{date}</b>)}</p>
 *   label="Phone"                              →  label={$t("Phone")}
 *   toast(`${n} saved`)                        →  toast($t("{0} saved", n))
 *
 * Only words written in the source are touched. Data (names, notes, medicines) never passes through here.
 */
import { parseSync } from 'rolldown/experimental';
import MagicString from 'magic-string';

const PROPS = new Set([
  'label', 'title', 'subtitle', 'placeholder', 'aria-label', 'data-label', 'aria-description', 'aria-valuetext', 'aria-roledescription', 'alt', 'hint', 'description', 'body', 'caption', 'heading', 'header', 'empty', 'emptyText',
  'message', 'confirmLabel', 'cancelLabel', 'submitLabel', 'actionLabel', 'summary', 'legend', 'unit', 'help', 'note', 'intro', 'prompt', 'meta', 'text', 'detail', 'ariaLabel', 'closeLabel', 'lead', 'eyebrow',
  'long', 'short', 'why', 'what', 'how', 'question', 'answer', 'explain', 'tooltip', 'noun', 'one', 'many', 'steps', 'points', 'loadingLabel', 'words', 'warning', 'action', 'error', 'busyLabel', 'subject', 'sub', 'tip', 'info', 'plain', 'patientText', 'who', 'success', 'none', 'en',
]);
const CALLS = /^(toast|set(Error|Message|Problem|Notice|Warning|Status(Text)?|Announcement|Announce|Live|Formal|Failure|Hint|Info)|announce|say|fail|confirm|notify|speak)$/;
const NAMES = /label|text|title|hint|words|heading|caption|message|copy|explain|prompt|noun/i;
/** Attributes that never hold words for the reader. */
const SKIP = new Set(['className', 'style', 'd', 'viewBox', 'transform', 'id', 'htmlFor', 'key', 'to', 'href', 'src', 'accept', 'type', 'name', 'value', 'role', 'form', 'autoComplete', 'strokeDasharray', 'points', 'icon', 'tone', 'variant', 'aria-labelledby', 'aria-describedby', 'sizes', 'rel', 'inputMode', 'pattern', 'defaultValue', 'dir', 'lang', 'fill']);
/** Values that are stored in the database: they stay English in the record and are translated only where they are shown ($v). */
const DATA = new Set([
  'In person', 'By phone', 'In writing', 'Urgent care', 'Disease control', 'Definitive treatment', 'Bank transfer', 'Lithium disilicate', 'Full metal', 'Glass ionomer', 'Limited opening', 'Buccal mucosa',
  'Floor of mouth', 'Hard and soft palate', 'Heart condition', 'Bleeding disorder', 'Antiresorptive therapy (bisphosphonate / denosumab)', 'Head and neck radiotherapy', 'Local anaesthetic',
  'Anticoagulant therapy', 'Patient asked to change', 'Doctor unavailable', 'Clinic schedule change', 'Other reason', 'Patient requested cancellation', 'Duplicate booking', 'Left before being seen',
  '1 tablet', '2 tablets', '1 capsule', '5 ml', 'Rinse with 15 ml', 'once a day', 'twice a day', 'every 8 hours', 'every 6 hours', 'before food', 'after food', 'before sleep', 'if needed',
  '3 days', '5 days', '7 days', '10 days', '14 days',
  'Schedule conflict', 'Feeling better', 'Booked by mistake', 'To review', 'Bank deposit',
]);
/** Fields whose content is one of a fixed list of values; what the dictionary does not know stays as it is. */
const VALUES = new Set(['status', 'state', 'category', 'severity', 'method', 'material', 'kindLabel', 'specialty', 'serviceName', 'relationship', 'signerRelationship', 'procedure', 'condition', 'phase', 'priority', 'kind', 'type', 'group', 'oralHygiene', 'tmj', 'facialSymmetry', 'lymphNodes', 'label', 'role', 'jobTitle', 'source', 'outcome', 'service', 'destination', 'allergyStatus', 'word', 'area', 'specialties', 'cancelReason', 'visitType', 'unit', 'level', 'stage', 'title', 'header', 'hint', 'detail', 'name', 'reason', 'activity', 'measure', 'mobility', 'smoking', 'how', 'what', 'mode', 'visitLabel']);
/** What people wrote themselves, names and codes: never looked up. */
const OWN = new Set(['fullName', 'displayName', 'patientName', 'doctorName', 'note', 'notes', 'body', 'text', 'explanation', 'number', 'code', 'phone', 'email', 'id', 'length', 'count', 'actor', 'author', 'signedBy']);
/** Whole sentences among them: not translated, but kept in one piece inside an Arabic line ($o). */
const OWN_TEXT = new Set(['note', 'notes', 'body', 'text', 'explanation']);
/** A string that reads like words for a person, not like code. */
const isSentence = (v) => /\S \S/.test(v) && /\p{L}{2,}/u.test(v) && !/--|__|[{};=<>]|^[.#/]|\w\/\w+\/|px\b|\bVR\b|JPEG|^RLE/.test(v) && !DATA.has(v.trim());
const LETTERS = /\p{L}{2,}/u;
/** Drawing paths, transforms, media queries, element ids, and texts that are written in Arabic on purpose. */
const CODE = /^[Mm]\d|^(translate|scale|rotate)\(|^\((pointer|prefers|min-|max-)|^[\w-]*\{\d\}[\w-]*$(?<=-hint|-title-\{0\})|^useAuth |^(shader|link|texture upload)$/u;
const worded = (v) => LETTERS.test(v) && !CODE.test(v) && !/^[^A-Za-z]*\p{Script=Arabic}/u.test(v);

/** An expression that shows a word or a number, not elements. */
function simple(n) {
  if (!n || typeof n !== 'object') return true;
  if (Array.isArray(n)) return n.every(simple);
  if (/^JSX|Function/.test(n.type ?? '')) return false;
  if (n.type === 'Identifier' && n.name === 'children') return false;
  return Object.entries(n).every(([k, v]) => k === 'type' || typeof v !== 'object' || simple(v));
}
const isPlural = (n) => n?.type === 'ConditionalExpression' && [n.consequent, n.alternate].every((x) => x.type === 'Literal' && typeof x.value === 'string' && /^[a-z]{0,4}$/.test(x.value) && !/\s/.test(x.value));

/** JSX collapses line breaks around text; the key has the text as the reader sees it. */
function jsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) last = i; });
  let out = '';
  lines.forEach((l, i) => {
    let s = l.replace(/\t/g, ' ');
    if (i !== 0) s = s.replace(/^ +/, '');
    if (i !== lines.length - 1) s = s.replace(/ +$/, '');
    if (s) out += i !== last ? `${s} ` : s;
  });
  return decode(out);
}
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', middot: '·', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', times: '×', deg: '°' };
const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENTITIES[e] ?? m)));

export function translate(code, file) {
  const parsed = parseSync(file, code, { lang: file.endsWith('x') ? 'tsx' : 'ts', sourceType: 'module' });
  if (parsed.errors?.length) throw new Error(`${file}: ${parsed.errors[0].message}`);
  const s = new MagicString(code);
  const found = [];
  const missed = [];
  const done = new Set();
  const q = JSON.stringify;
  const add = (key, at) => found.push({ key, line: code.slice(0, at).split('\n').length });
  const literal = (n) => n?.type === 'Literal' && typeof n.value === 'string';

  /** Rewrites an expression whose value is shown to the reader; stored values ($v) only where they really are on the screen. */
  function text(n, screen = false) {
    if (!n || done.has(n)) return;
    switch (n.type) {
      case 'Literal':
        if (typeof n.value !== 'string') return;
        done.add(n);
        if (!worded(n.value)) return;
        add(n.value, n.start);
        s.overwrite(n.start, n.end, `$t(${q(n.value)})`);
        return;
      case 'TemplateLiteral': {
        done.add(n);
        n.expressions.forEach((e) => text(e, true));
        if (!n.quasis.some((x) => LETTERS.test(x.value.cooked))) return;
        let key = '';
        n.quasis.forEach((x, i) => {
          key += x.value.cooked;
          const e = n.expressions[i];
          if (e) key += isPlural(e) ? `{${i}~}` : `{${i}}`;
        });
        if (CODE.test(key)) return;
        add(key, n.start);
        // `a ${x} b ${y}` → $t("a {0} b {1}", x, y): only the pieces between the expressions are replaced.
        let from = n.start;
        n.expressions.forEach((e, i) => { s.overwrite(from, e.start, i ? ', ' : `$t(${q(key)}, `); from = e.end; });
        s.overwrite(from, n.end, n.expressions.length ? ')' : `$t(${q(key)})`);
        return;
      }
      case 'ConditionalExpression':
        if (isPlural(n)) { done.add(n.consequent); done.add(n.alternate); return; }
        text(n.consequent, screen); text(n.alternate, screen);
        return;
      case 'LogicalExpression':
        if (n.operator !== '&&') text(n.left, screen);
        text(n.right, screen);
        return;
      case 'ParenthesizedExpression': case 'TSAsExpression': case 'TSNonNullExpression': case 'TSSatisfiesExpression':
        text(n.expression, screen);
        return;
      case 'BinaryExpression':
        if (n.operator === '+') { text(n.left, screen); text(n.right, screen); }
        return;
      case 'ArrayExpression':
        n.elements.forEach((e) => text(e));
        return;
      case 'CallExpression': {
        const c = n.callee;
        if (c.type === 'MemberExpression' && c.property.name === 'toLowerCase' && /MemberExpression|Identifier/.test(c.object.type)) {
          // "In person".toLowerCase(): the dictionary may know the word only with its capital.
          if (screen) { s.appendRight(n.start, '$w($w('); s.appendLeft(c.object.end, ')'); s.appendLeft(n.end, ')'); done.add(n).add(c.object); }
        }
        else if (screen && c.type === 'Identifier' && /^[a-z]/.test(c.name) && !/^(t|tr|known|cx|initials)$|^(format|money)/.test(c.name)) { s.appendRight(n.start, '$w('); s.appendLeft(n.end, ')'); done.add(n); }
        else if (screen && c.type === 'MemberExpression' && c.property.name === 'join') { text(c.object); s.appendRight(n.start, '$v('); s.appendLeft(n.end, ')'); done.add(n); }
        else if (c.type === 'MemberExpression' && ['join', 'filter', 'concat', 'toLowerCase', 'trim'].includes(c.property.name)) text(c.object);
        return;
      }
      case 'MemberExpression': case 'Identifier':
        // $v knows fixed values and messages of the server; $w only single fixed words (weekdays, headings, units).
        if (!screen || n.name === 'children' || n.name === 'undefined' || n.object?.name === 'NAMES') return;
        if (OWN.has(n.name ?? n.property.name) && !OWN_TEXT.has(n.name ?? n.property.name)) return;
        done.add(n);
        s.appendRight(n.start, OWN_TEXT.has(n.name ?? n.property.name) ? '$o(' : n.type === 'MemberExpression' && !n.computed && VALUES.has(n.property.name) ? '$v(' : '$w(');
        s.appendLeft(n.end, ')');
        return;
      default:
    }
  }

  function children(el) {
    const kids = el.children.map((c) => {
      if (c.type === 'JSXText') return { c, text: jsxText(c.value ?? c.raw) };
      if (c.type === 'JSXExpressionContainer' && literal(c.expression)) return { c, text: c.expression.value };
      if (c.type === 'JSXExpressionContainer' && c.expression.type === 'JSXEmptyExpression') return { c, text: '', comment: true };
      return { c };
    });
    const withWords = kids.map((k, i) => (k.text && LETTERS.test(k.text) ? i : -1)).filter((i) => i >= 0);
    if (!withWords.length) {
      kids.forEach((k) => { if (k.c.type === 'JSXExpressionContainer') text(k.c.expression, true); });
      return;
    }
    // From the first to the last piece of text; what stands before and after stays where it is.
    const texts = kids.map((k, i) => (k.text?.trim() ? i : -1)).filter((i) => i >= 0);
    let from = texts[0], to = texts.at(-1);
    // A value right beside the text belongs to the sentence: "{0} at {1}" can be put in another order in Arabic.
    const inline = (k) => k && (k.text !== undefined || (k.c.type === 'JSXExpressionContainer' && simple(k.c.expression)));
    while (from > 0 && inline(kids[from - 1])) from--;
    while (to < kids.length - 1 && inline(kids[to + 1])) to++;
    // …but not the white space or comments at the edges.
    while (kids[from].text !== undefined && !kids[from].text.trim()) from++;
    while (kids[to].text !== undefined && !kids[to].text.trim()) to--;
    let key = '';
    let arg = 0;
    const edits = [];
    for (let i = from; i <= to; i++) {
      const k = kids[i];
      if (k.text !== undefined) {
        key += k.text;
        edits.push(() => s.overwrite(k.c.start, k.c.end, '')); 
        if (k.c.type === 'JSXExpressionContainer') done.add(k.c.expression);
      } else {
        const expr = k.c.type === 'JSXExpressionContainer' ? k.c.expression : null;
        key += expr && isPlural(expr) ? `{${arg++}~}` : `{${arg++}}`;
        if (expr) text(expr, true);
        edits.push(() => {
          if (expr) {
            s.overwrite(k.c.start, expr.start, ', (');
            s.overwrite(expr.end, k.c.end, ')');
          } else s.appendRight(k.c.start, ', ');
        });
      }
    }
    const lead = /^\s*/.exec(key)[0], trail = /\s*$/.exec(key)[0];
    key = key.trim();
    if (!worded(key)) { kids.forEach((k) => { if (k.c.type === 'JSXExpressionContainer') text(k.c.expression, true); }); return; }
    add(key, kids[from].c.start);
    const tag = el.type === 'JSXElement' ? el.openingElement.name.name : '';
    const fn = ['option', 'title', 'textarea'].includes(tag) || !arg ? '$t' : '$tr';
    const first = kids[from].c, last = kids[to].c;
    for (const e of edits) e();
    const open = `${lead ? `{${q(lead)}}` : ''}{${fn}(${q(key)}`;
    const close = `)}${trail ? `{${q(trail)}}` : ''}`;
    const firstText = kids[from].text !== undefined, lastText = kids[to].text !== undefined;
    if (first === last) s.overwrite(first.start, first.end, open + close);
    else {
      if (firstText) s.overwrite(first.start, first.end, open);
      else s.overwrite(first.start, first.expression.start, `${open}, (`);
      if (lastText) s.overwrite(last.start, last.end, close);
      else s.overwrite(last.expression.end, last.end, `)${close}`);
    }
    kids.forEach((k, i) => { if ((i < from || i > to) && k.c.type === 'JSXExpressionContainer') text(k.c.expression, true); });
  }

  const keyName = (k) => (k.type === 'Identifier' ? k.name : k.type === 'Literal' ? String(k.value) : '');

  function values(n) {
    if (!n) return;
    if (n.type === 'ObjectExpression') n.properties.forEach((p) => { if (p.type === 'Property') values(p.value); });
    else if (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression') values(n.expression);
    else if (n.type === 'ArrowFunctionExpression') { if (n.body.type !== 'BlockStatement') text(n.body); else returns(n.body); }
    else text(n);
  }
  function returns(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(returns);
    if (n.type === 'ReturnStatement') return text(n.argument);
    if (/Function/.test(n.type ?? '')) return;
    for (const k in n) if (k !== 'type' && typeof n[k] === 'object') returns(n[k]);
  }

  function visit(n, parent) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((x) => visit(x, parent)); return; }
    if (!n.type) return;
    if (/^TS(?!As|NonNull|Satisfies|Instantiation)/.test(n.type) || n.type === 'ImportDeclaration' || n.type === 'ExportAllDeclaration') return;
    switch (n.type) {
      case 'JSXElement': case 'JSXFragment':
        children(n);
        break;
      case 'JSXAttribute': {
        const name = n.name.type === 'JSXNamespacedName' ? '' : n.name.name;
        if (n.value && PROPS.has(name)) {
          if (literal(n.value)) {
            done.add(n.value);
            const value = decode(n.value.value);
            if (LETTERS.test(value)) { add(value, n.start); s.overwrite(n.value.start, n.value.end, `{$t(${q(value)})}`); }
          } else if (n.value.type === 'JSXExpressionContainer') text(n.value.expression, true);
        }
        if (SKIP.has(name) && !PROPS.has(name)) return;
        if (n.value) done.add(n.value);
        break;
      }
      case 'Property':
        if (PROPS.has(keyName(n.key)) && parent?.type === 'ObjectExpression') { text(n.value); if (n.value.type === 'ArrowFunctionExpression') values(n.value); }
        if (keyName(n.key) === 'render' && n.value.type === 'ArrowFunctionExpression' && !/^(JSX|Block)/.test(n.value.body.type)) text(n.value.body, true);
        break;
      case 'VariableDeclaration':
        // A list that must stay as written says so: /* i18n: as is */
        if (/i18n: as is[^\n]*\n\s*$/.test(code.slice(Math.max(0, n.start - 200), n.start)) || /ICON/.test(n.declarations[0].id.name ?? '')) return;
        break;
      case 'VariableDeclarator':
        if (n.id.type === 'Identifier' && NAMES.test(n.id.name)) values(n.init);
        break;
      case 'FunctionDeclaration':
        if (n.id && NAMES.test(n.id.name)) returns(n.body);
        break;
      case 'CallExpression': case 'NewExpression': {
        const name = n.callee.type === 'Identifier' ? n.callee.name : '';
        if (name === 't' || name === 'tr') {
          const a = n.arguments[0];
          if (literal(a)) { add(a.value, a.start); done.add(a); }
        } else if (CALLS.test(name)) text(n.arguments[0]);
        else if (n.callee.type === 'MemberExpression' && /^(includes|startsWith|endsWith|indexOf|replace|replaceAll|split|has|get|getItem|setItem|removeItem|querySelector(All)?|closest|matches|addEventListener|fillText|getContext)$/.test(n.callee.property.name)) n.arguments.forEach((a) => done.add(a));
        else if (n.type === 'NewExpression' && /Error$/.test(name)) n.arguments.forEach(text);
        break;
      }
      case 'BinaryExpression':
        if (/^[=!]==?$/.test(n.operator)) { done.add(n.left); done.add(n.right); }
        break;
      case 'SwitchCase': done.add(n.test); break;
      case 'Literal':
        if (done.has(n)) return;
        if (typeof n.value === 'string' && isSentence(n.value) && parent?.type !== 'TaggedTemplateExpression') { text(n); return; }
        if (typeof n.value === 'string' && LETTERS.test(n.value)) missed.push({ value: n.value, line: code.slice(0, n.start).split('\n').length });
        return;
      case 'TemplateLiteral':
        if (!done.has(n) && n.quasis.some((x) => LETTERS.test(x.value.cooked)) && isSentence(n.quasis.map((x) => x.value.cooked).join('Xx'))) { text(n); break; }
        if (!done.has(n) && n.quasis.some((x) => LETTERS.test(x.value.cooked))) missed.push({ value: code.slice(n.start, n.end), line: code.slice(0, n.start).split('\n').length });
        break;
      default:
    }
    for (const k in n) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (n.type === 'Property' && k === 'key' && !n.computed) continue;
      if (typeof n[k] === 'object') visit(n[k], n);
    }
  }
  visit(parsed.program, null);
  if (s.hasChanged()) s.prepend("import { t as $t, tr as $tr, known as $v, word as $w, own as $o } from '/src/i18n/text'; ");
  return { s, found, missed, changed: s.hasChanged() };
}
