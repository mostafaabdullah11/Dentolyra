import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DrugBrief, DrugCheck, DrugDetail } from '../data/drugs';
import type { SafetyAlert } from '../data/endpoints';
import { cairo, mockApi, visitDetail } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const drug = (id: string, name: string, tags: string[], alias: string | null = null): DrugBrief => ({ id, name, group: 'dental', alias, tags });
const ibuprofen = drug('ibuprofen', 'Ibuprofen', ['nsaid']);
const warfarin = drug('warfarin', 'Warfarin', ['warfarin', 'anticoagulant']);
const etoricoxib = drug('etoricoxib', 'Etoricoxib', ['nsaid']);
const spiramycin = drug('spiramycin', 'Spiramycin', ['macrolide']);
const metronidazole = drug('metronidazole', 'Metronidazole', []);
const rodogyl: DrugBrief = { ...drug('Rodogyl', 'Rodogyl', []), parts: [spiramycin, metronidazole] };
const KNOWN: Record<string, DrugBrief> = { ibuprofen, warfarin, etoricoxib };
const augmentin = drug('amoxicillin-and-clavulanate', 'Amoxicillin + clavulanic acid', ['penicillin'], 'augmentin');
/** Misspelled names, and what the server asks about them. */
const NEAR: Record<string, DrugBrief[]> = { ibuprofin: [ibuprofen], augmantin: [augmentin], marivane: [{ ...warfarin, alias: 'marevan' }] };

const bleeding: SafetyAlert = {
  code: 'interaction:ibuprofen+warfarin', level: 'high', title: 'Ibuprofen + Warfarin: serious bleeding', requiresAcknowledgement: true, detail: 'Paracetamol is the usual choice for dental pain here.', sources: ['Ibuprofen', 'Warfarin'],
  quotes: [{ label: 'Ibuprofen', quote: 'The effects of warfarin and NSAIDs on GI bleeding are synergistic.', url: 'https://dailymed.nlm.nih.gov/dailymed/x' }],
};

/** Answers like the server: every medicine sent, known or not, and the alerts of the test. */
const check = (alerts: (sent: string[], patientId?: string) => SafetyAlert[]) => (_: URL, init: { body?: string }) => {
  const body = JSON.parse(init.body!) as { medicines: string[]; patientId?: string };
  const read = (name: string) => {
    const drug = KNOWN[name.toLowerCase()] ?? null;
    return { name, drug, known: drug ? [drug.name] : [], byGroup: drug === etoricoxib, similar: NEAR[name.toLowerCase()] ?? [] };
  };
  return { medicines: body.medicines.map(read), patient: null, alerts: alerts(body.medicines, body.patientId), taken: [], labelsUpdated: '2026-12-25' } satisfies DrugCheck;
};
const search = (url: URL) => {
  const q = url.searchParams.get('q')?.toLowerCase() ?? '';
  const near = NEAR[q];
  return { labelsUpdated: '2026-12-25', total: 200, close: !!near, drugs: near ?? [ibuprofen, warfarin, rodogyl, etoricoxib, augmentin].filter((d) => `${d.name} ${d.alias}`.toLowerCase().includes(q)) };
};

describe('Medicines — check a combination', () => {
  it('finds medicines with the keyboard, then names the serious interaction and shows the words of the label', async () => {
    mockApi({ 'GET /api/doctor/drugs': search, 'POST /api/doctor/drugs/check': check((m) => (m.length > 1 ? [bleeding] : [])) });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Add a medicine' });
    expect(screen.getByText('Nothing to check yet')).toBeInTheDocument();
    await userEvent.type(field, 'ibu');
    expect(await screen.findByRole('option', { name: /Ibuprofen/ })).toBeInTheDocument();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(field).toHaveValue('');
    expect(await screen.findByText('Add one more medicine')).toBeInTheDocument();

    await userEvent.type(field, 'Warfarin{Enter}');
    expect(await screen.findByText('One serious warning')).toBeInTheDocument();
    expect(screen.getByText(bleeding.title)).toBeInTheDocument();
    await userEvent.click(screen.getByText('What the label says'));
    expect(screen.getByText(bleeding.quotes![0]!.quote)).toBeVisible();
    expect(screen.getByRole('link', { name: /Label of Ibuprofen/ })).toHaveAttribute('href', bleeding.quotes![0]!.url);

    // Taking one away takes the warning away with it.
    await userEvent.click(screen.getByRole('button', { name: 'Remove Warfarin' }));
    expect(await screen.findByText('Add one more medicine')).toBeInTheDocument();
    expect(screen.queryByText(bleeding.title)).not.toBeInTheDocument();
  });

  it('shows the server warning even when two medicines were entered on one line', async () => {
    const typed = 'Ibuprofen and Warfarin';
    mockApi({ 'POST /api/doctor/drugs/check': {
      medicines: [{ name: typed, drug: ibuprofen, known: ['Ibuprofen', 'Warfarin'], byGroup: false, similar: [] }],
      patient: null, alerts: [bleeding], taken: [], labelsUpdated: '2026-12-25',
    } });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    await userEvent.type(await screen.findByRole('combobox', { name: 'Add a medicine' }), typed + '{Enter}');
    expect(await screen.findByText(bleeding.title)).toBeVisible();
    expect(screen.queryByText('Add one more medicine')).toBeNull();
  });

  it('does not claim a drug interaction check for a patient with no medication pair', async () => {
    const patient = { id: 'p1', fullName: 'Maya Hassan', code: 'P-1001', allergyStatus: 'None', allergies: [], conditions: [], medicines: [] };
    mockApi({ 'POST /api/doctor/drugs/check': { medicines: [], patient, alerts: [], taken: [], labelsUpdated: '2026-12-25' } });
    renderApp('/doctor/medicines?patient=p1', fakeSession('Doctor'));
    expect(await screen.findByText('Nothing could be compared yet.')).toBeVisible();
    expect(screen.queryByText('No serious interaction found')).toBeNull();
  });

  it('rejects a long entry without cutting off a medicine or clearing the input', async () => {
    const { calls } = mockApi();
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Add a medicine' });
    const long = 'Ibuprofen' + ' '.repeat(155) + 'warfarin';
    const user = userEvent.setup();
    await user.click(field);
    await user.paste(long);
    await user.keyboard('{Enter}');
    expect(field).toHaveValue(long);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.url === '/api/doctor/drugs/check')).toBe(false);
  });

  it('does not leave a previous drug selectable after the search text changes', async () => {
    mockApi({ 'GET /api/doctor/drugs': search });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Add a medicine' });
    await userEvent.type(field, 'ibu');
    expect(await screen.findByRole('option', { name: /Ibuprofen/ })).toBeVisible();
    await userEvent.type(field, 'x');
    expect(screen.queryByRole('option', { name: /Ibuprofen/ })).toBeNull();
  });

  it('never calls an unknown medicine safe, and says when the check failed', async () => {
    let online = true;
    mockApi({ 'POST /api/doctor/drugs/check': (url: URL, init: { body?: string }) => (online ? check(() => [])(url, init) : jsonResponse({ title: 'Service unavailable' }, 503)) });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Add a medicine' });
    await userEvent.type(field, 'Ibuprofen{Enter}');
    await userEvent.type(field, 'Herbal tea{Enter}');
    expect(await screen.findByText('Not everything was checked')).toBeInTheDocument();
    expect(screen.getByText(/The reference does not know: Herbal tea\./)).toBeInTheDocument();
    expect(screen.getByText('Nothing could be compared yet.')).toBeInTheDocument();
    expect(screen.queryByText('No serious interaction found')).not.toBeInTheDocument();

    expect(screen.queryByText('Checked only by their group')).not.toBeInTheDocument();
    await userEvent.type(field, 'Etoricoxib{Enter}');
    expect(await screen.findByText(/No US label for: Etoricoxib\./)).toBeInTheDocument();
    expect(screen.getByText('For the rest, nothing serious was found. This is not proof of safety.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove Herbal tea' }));
    expect(await screen.findByText('Not everything was checked')).toBeInTheDocument();
    expect(screen.queryByText('No serious interaction found')).not.toBeInTheDocument();
    expect(screen.getByText(/This is not proof that the combination is safe/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Details of Etoricoxib' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Label of Ibuprofen' })).toBeInTheDocument();

    online = false;
    await userEvent.type(field, 'Warfarin{Enter}');
    expect(await screen.findByText('The check did not run')).toBeInTheDocument();
    expect(screen.queryByText('No serious interaction found')).not.toBeInTheDocument();
  });

  it('says which source speaks: a label word for word, the French guide in short', async () => {
    const guide = { label: null, quote: 'Contraindicated. The blood sugar falls more, with possible hypoglycaemia and even coma.', url: 'https://ansm.sante.fr/guide.pdf#page=169' };
    const alert = (names: string, quotes: SafetyAlert['quotes']): SafetyAlert => ({ ...bleeding, code: names, title: `${names}: blood sugar can fall too low`, quotes });
    mockApi({ 'POST /api/doctor/drugs/check': check((m) => (m.length > 1 ? [alert('Miconazole + Glimepiride', [guide]), alert('Ibuprofen + Glimepiride', [bleeding.quotes![0]!, guide])] : [])) });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Add a medicine' });
    await userEvent.type(field, 'Miconazole{Enter}');
    await userEvent.type(field, 'Glimepiride{Enter}');
    await userEvent.click(await screen.findByText('What the French guide says'));
    const [only] = screen.getAllByRole('link', { name: 'In short, from the French interaction guide (ANSM, 2023)' });
    expect(only).toHaveAttribute('href', guide.url);
    expect(screen.getAllByText(guide.quote)[0]).toBeVisible();
    await userEvent.click(screen.getByText('What the official sources say'));
    expect(screen.getByText(bleeding.quotes![0]!.quote)).toBeVisible();
  });
});

describe('Medicines — with a patient', () => {
  it('tells what the patient already takes together apart from what the new medicine does', async () => {
    const own: SafetyAlert = { ...bleeding, code: 'interaction:aspirin+warfarin', title: 'Warfarin 5 mg + Aspirin 81 mg: serious bleeding', sources: ['Warfarin 5 mg', 'Aspirin 81 mg'], quotes: [] };
    const patient = { id: 'p1', fullName: 'Maya Hassan', code: 'P-1001', allergyStatus: 'None' as const, allergies: [], conditions: [], medicines: [{ name: 'Warfarin 5 mg', drug: warfarin, byGroup: false }, { name: 'Aspirin 81 mg', drug: drug('aspirin', 'Aspirin', ['nsaid']), byGroup: false }] };
    mockApi({ 'POST /api/doctor/drugs/check': (url: URL, init: { body?: string }) => ({ ...check((m) => (m.includes('Ibuprofen') ? [bleeding] : []))(url, init), patient, taken: [own] }) });
    renderApp('/doctor/medicines?patient=p1', fakeSession('Doctor'));
    expect(await screen.findByText('One serious warning')).toBeInTheDocument();
    expect(screen.getByText(/Between medicines that the patient already takes/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Between the medicines already taken' })).getByText(own.title)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'What was found' })).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole('combobox', { name: 'Add a medicine' }), 'Ibuprofen{Enter}');
    expect(await screen.findByText('2 serious warnings')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'What was found' })).getByText(bleeding.title)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'What was found' })).queryByText(own.title)).not.toBeInTheDocument();
    expect(screen.getByText(/In a visit, signing asks for your reason/)).toBeInTheDocument();
    expect(screen.getAllByText(/These prompts know only/)).toHaveLength(1);
  });
});

describe('Medicines — look up', () => {
  it('opens a label, its interactions and carries the medicine to the check', async () => {
    const detail: DrugDetail = {
      id: 'ibuprofen', name: 'Ibuprofen', group: 'dental', tags: ['nsaid'], usName: 'Ibuprofen', aliases: ['ibuprofen', 'brufen', 'Brufen'], atc: [], sections: { boxed: 'Cardiovascular and gastrointestinal risk.', uses: 'Relief of pain.' },
      label: { product: 'Ibuprofen tablets', maker: 'Example', effective: '2025-05-01', url: 'https://dailymed.nlm.nih.gov/dailymed/y' },
      partOf: [{ name: 'Myofen', with: ['Chlorzoxazone'] }],
      interactions: [{ with: warfarin, level: 'high', effect: 'Serious bleeding', detail: 'Avoid the NSAID.', quotes: bleeding.quotes! }],
    };
    const { calls } = mockApi({ 'GET /api/doctor/drugs': search, 'GET /api/doctor/drugs/ibuprofen': detail, 'POST /api/doctor/drugs/check': check(() => []) });
    const { router } = renderApp('/doctor/medicines?tab=lookup', fakeSession('Doctor'));
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Medicine' }), 'ibu');
    await userEvent.click(await screen.findByRole('button', { name: /^Ibuprofen/ }));
    expect(router.state.location.search).toContain('drug=ibuprofen');
    expect(await screen.findByText('Cardiovascular and gastrointestinal risk.')).toBeVisible();
    expect(screen.getByText('Myofen · Ibuprofen + Chlorzoxazone')).toBeInTheDocument();
    expect(screen.getByText('Brufen')).toBeInTheDocument(); // each other name once
    expect(screen.getByRole('button', { name: 'Warfarin' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check with others' }));
    expect(await screen.findByRole('list', { name: 'Medicines to check' })).toHaveTextContent('Ibuprofen');
    await waitFor(() => expect(calls.some((c) => c.url === '/api/doctor/drugs/check')).toBe(true));
  });

  it('finds an interaction by brand or Arabic name, and never says "none" before the search has answered', async () => {
    const others = Array.from({ length: 9 }, (_, i) => drug(`other-${i}`, `Other ${i}`, []));
    const detail: DrugDetail = {
      id: 'ibuprofen', name: 'Ibuprofen', group: 'dental', tags: ['nsaid'], usName: 'Ibuprofen', aliases: [], atc: [], sections: {}, label: null, partOf: [],
      interactions: [...others, warfarin].map((d) => ({ with: d, level: 'high', effect: null, detail: 'Read the label text below.', quotes: [] })),
    };
    let online = true;
    mockApi({
      'GET /api/doctor/drugs/ibuprofen': detail,
      'GET /api/doctor/drugs': (url: URL) => {
        const q = url.searchParams.get('q')?.toLowerCase() ?? '';
        if (!online) return jsonResponse({ title: 'Service unavailable' }, 503);
        if (NEAR[q]) return { labelsUpdated: '2026-12-25', total: 200, close: true, drugs: NEAR[q] };
        return { labelsUpdated: '2026-12-25', total: 200, close: false, drugs: ['marevan', 'ماريفان'].includes(q) ? [{ ...warfarin, alias: q }] : q === 'etoricoxib' ? [etoricoxib] : [] };
      },
    });
    renderApp('/doctor/medicines?tab=lookup&drug=ibuprofen', fakeSession('Doctor'));
    const field = await screen.findByRole('searchbox', { name: 'Find in the interactions' });
    expect(screen.queryByRole('button', { name: 'Warfarin' })).not.toBeInTheDocument(); // the tenth: behind "Show all"
    for (const name of ['marevan', 'ماريفان', 'warf']) {
      await userEvent.clear(field);
      await userEvent.type(field, name);
      expect(await screen.findByRole('button', { name: 'Warfarin' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Other 1' })).not.toBeInTheDocument();
    }
    const none = 'The reference names no interaction with it. This is not proof of safety.';
    await userEvent.clear(field);
    await userEvent.type(field, 'Etoricoxib');
    expect(screen.queryByText(none)).not.toBeInTheDocument();
    expect(await screen.findByText(none)).toBeInTheDocument();

    // A name the reference does not know is not "no interaction".
    await userEvent.clear(field);
    await userEvent.type(field, 'Herbal tea');
    expect(await screen.findByText('Not in the reference: not checked')).toBeInTheDocument();
    expect(screen.queryByText(none)).not.toBeInTheDocument();

    // A misspelled one is asked about, and the answer to the question finds the interaction.
    await userEvent.clear(field);
    await userEvent.type(field, 'marivane');
    await userEvent.click(await screen.findByRole('button', { name: 'Use Marevan (Warfarin) instead of marivane' }));
    expect(field).toHaveValue('marevan');
    expect(await screen.findByRole('button', { name: 'Warfarin' })).toBeInTheDocument();
    online = false;
    await userEvent.type(field, 's');
    expect(await screen.findByText('Service unavailable')).toBeInTheDocument();
    expect(screen.queryByText(none)).not.toBeInTheDocument();
  });
});

describe('Medicines — a misspelled name', () => {
  it('is a question in the list, and counts as unknown until somebody answers it', async () => {
    const { calls } = mockApi({ 'GET /api/doctor/drugs': search, 'POST /api/doctor/drugs/check': check((m) => (m.includes('Ibuprofen') && m.length > 1 ? [bleeding] : [])) });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Add a medicine' });
    await userEvent.type(field, 'augmantin');
    const near = await screen.findByRole('listbox', { name: 'Did you mean' });
    expect(within(near).getByRole('option', { name: /Augmentin \(Amoxicillin \+ clavulanic acid\)/ })).toBeInTheDocument();
    expect(field).toHaveValue('augmantin'); // nothing is corrected on its own
    await userEvent.clear(field);

    await userEvent.type(field, 'Warfarin{Enter}');
    await userEvent.type(field, 'Ibuprofin{Enter}');
    expect(await screen.findByText(/The reference does not know: Ibuprofin\./)).toBeInTheDocument();
    expect(screen.queryByText('No serious interaction found')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use Ibuprofen instead of Ibuprofin' }));
    expect(await screen.findByText(bleeding.title)).toBeInTheDocument();
    expect(calls.filter((c) => c.url === '/api/doctor/drugs/check').at(-1)!.body).toEqual({ medicines: ['Warfarin', 'Ibuprofen'] });
    expect(screen.queryByText('Did you mean')).not.toBeInTheDocument();
  });

  it('that turns out to be on the list already is not a second medicine', async () => {
    const { calls } = mockApi({ 'GET /api/doctor/drugs': search, 'POST /api/doctor/drugs/check': check((m) => (m.length > 1 ? [bleeding] : [])) });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Add a medicine' });
    for (const name of ['Warfarin', 'ibuprofen', 'IBUPROFEN', 'Ibuprofin']) await userEvent.type(field, `${name}{Enter}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Ibuprofen instead of Ibuprofin' }));
    expect(within(screen.getByRole('list', { name: 'Medicines to check' })).getAllByRole('listitem')).toHaveLength(2);
    expect(await screen.findByText('One serious warning')).toBeInTheDocument();
    expect(calls.filter((c) => c.url === '/api/doctor/drugs/check').at(-1)!.body).toEqual({ medicines: ['Warfarin', 'ibuprofen'] });
  });

  it('is not shown as found when a medicine is looked up', async () => {
    mockApi({ 'GET /api/doctor/drugs': search });
    renderApp('/doctor/medicines?tab=lookup', fakeSession('Doctor'));
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Medicine' }), 'ibuprofin');
    expect(await screen.findByText('No medicine with this name. These are close:')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ibuprofen/ })).toBeInTheDocument();
    expect(screen.queryByText('1 found')).not.toBeInTheDocument();
  });
});

describe('Medicines — combined brands and medicines without a US label', () => {
  it('leads from a combined brand to each medicine in it', async () => {
    mockApi({ 'GET /api/doctor/drugs': search });
    const { router } = renderApp('/doctor/medicines?tab=lookup', fakeSession('Doctor'));
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Medicine' }), 'rodo');
    const parts = await screen.findByRole('list', { name: 'Medicines in Rodogyl' });
    expect(within(parts).getAllByRole('button').map((b) => b.textContent)).toEqual(['SpiramycinMacrolide antibiotic', 'MetronidazoleAntibiotic for anaerobic infection']);
    expect(screen.queryByRole('button', { name: /^Rodogyl/ })).not.toBeInTheDocument();
    await userEvent.click(within(parts).getByRole('button', { name: /Metronidazole/ }));
    expect(router.state.location.search).toContain('drug=metronidazole');
  });

  it('writes a combined brand with what is in it', async () => {
    const { calls } = mockApi({ 'GET /api/doctor/drugs': search, 'POST /api/doctor/drugs/check': check(() => []) });
    renderApp('/doctor/medicines', fakeSession('Doctor'));
    await userEvent.type(await screen.findByRole('combobox', { name: 'Add a medicine' }), 'rodo');
    await userEvent.click(await screen.findByRole('option', { name: /Rodogyl \(Spiramycin \+ Metronidazole\)/ }));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/doctor/drugs/check')?.body).toEqual({ medicines: ['Rodogyl (Spiramycin + Metronidazole)'] }));
  });

  it('says that there is no label instead of showing an empty one', async () => {
    const detail: DrugDetail = {
      id: 'etoricoxib', name: 'Etoricoxib', group: 'dental', tags: ['nsaid'], usName: 'Etoricoxib', aliases: ['arcoxia'], atc: [], sections: {}, label: null, partOf: [],
      interactions: [{ with: warfarin, level: 'high', effect: 'Serious bleeding', detail: 'Avoid the NSAID.', quotes: [] }],
    };
    mockApi({ 'GET /api/doctor/drugs': search, 'GET /api/doctor/drugs/etoricoxib': detail });
    renderApp('/doctor/medicines?tab=lookup&drug=etoricoxib', fakeSession('Doctor'));
    expect(await screen.findByText('No official US label')).toBeInTheDocument();
    expect(screen.queryByText('Official label')).not.toBeInTheDocument();
    expect(screen.queryByText('Also inside')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Warfarin' })).toBeInTheDocument();
  });
});

describe('Visit — prescription', () => {
  it('checks a medicine against the record as soon as it is chosen, before it is added', async () => {
    const { calls } = mockApi({ 'GET /api/visits/v1': visitDetail(), 'GET /api/doctor/drugs': search, 'POST /api/doctor/drugs/check': check((m) => (m.includes('Ibuprofen') ? [bleeding] : [])) });
    renderApp('/doctor/visits/v1/prescription', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Medication' });
    await userEvent.type(field, 'ibu');
    await userEvent.click(await screen.findByRole('option', { name: /Ibuprofen/ }));
    expect(field).toHaveValue('Ibuprofen');
    expect(await screen.findByText('Before you add Ibuprofen')).toBeInTheDocument();
    expect(screen.getByText(bleeding.title)).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/doctor/drugs/check')!.body).toEqual({ medicines: ['Ibuprofen'], patientId: 'p1' });

    // Another name: the old answer goes at once, and the new one speaks of the new medicine.
    await userEvent.clear(field);
    expect(screen.queryByText(bleeding.title)).not.toBeInTheDocument();
    await userEvent.type(field, 'Paracetamol');
    await userEvent.tab();
    expect(await screen.findByText(/adds no new prompt for this patient's recorded history/)).toHaveTextContent('Paracetamol');
  });

  it('asks about a misspelled name and checks the medicine that was meant', async () => {
    const { calls } = mockApi({ 'GET /api/visits/v1': visitDetail(), 'GET /api/doctor/drugs': search, 'POST /api/doctor/drugs/check': check((m) => (m.includes('Ibuprofen') ? [bleeding] : [])) });
    renderApp('/doctor/visits/v1/prescription', fakeSession('Doctor'));
    const field = await screen.findByRole('combobox', { name: 'Medication' });
    await userEvent.type(field, 'Ibuprofin');
    await userEvent.tab();
    await userEvent.click(await screen.findByRole('button', { name: 'Use Ibuprofen instead of Ibuprofin' }));
    expect(field).toHaveValue('Ibuprofen');
    expect(await screen.findByText('Before you add Ibuprofen')).toBeInTheDocument();
    expect(calls.filter((c) => c.url === '/api/doctor/drugs/check').at(-1)!.body).toEqual({ medicines: ['Ibuprofen'], patientId: 'p1' });
  });
});

describe('Visit — prescription without typing', () => {
  const usual = {
    scope: 'mine',
    age: 'adult',
    usual: [
      { medication: 'Paracetamol', instructions: '500 mg, 2 tablets every 6 hours if needed, for 3 days.' },
      { medication: 'Paracetamol', instructions: '500 mg, 1 tablet every 6 hours if needed, for 3 days.' },
      { medication: 'Paracetamol', instructions: '1 g, 1 tablet every 8 hours, for 3 days.' },
      { medication: 'Ibuprofen', instructions: '400 mg, 1 tablet every 8 hours after food, for 3 days.' },
    ],
    leftOut: [{ medication: 'Amoxicillin' }],
  };
  const open = async () => {
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(), 'GET /api/doctor/drugs': search, 'GET /api/doctor/prescriptions/usual': usual,
      'POST /api/doctor/drugs/check': check((m) => (m.includes('Ibuprofen') ? [bleeding] : [])),
    });
    renderApp('/doctor/visits/v1/prescription', fakeSession('Doctor'));
    return { calls, cards: await screen.findByRole('region', { name: 'Your usual prescriptions' }) };
  };

  it('fills in a usual prescription with one press, checks it, and adds it with the next', async () => {
    const { calls, cards } = await open();
    expect(calls.find((c) => c.url.startsWith('/api/doctor/prescriptions/usual'))!.url).toContain('patientId=p1');
    expect(within(cards).getAllByRole('button', { name: /Paracetamol/ })).toHaveLength(2); // two of each at most
    expect(cards).toHaveTextContent("Not offered because of this patient's record: Amoxicillin");
    await userEvent.click(within(cards).getByRole('button', { name: /Ibuprofen/ }));
    expect(screen.getByRole('combobox', { name: 'Medication' })).toHaveValue('Ibuprofen');
    expect(screen.getByLabelText('Instructions')).toHaveValue('400 mg, 1 tablet every 8 hours after food, for 3 days.');
    expect(await screen.findByText('Before you add Ibuprofen')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add to prescription' }));
    expect(screen.getByRole('heading', { name: 'Prescription (1)' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Medication' })).toHaveValue('');
    // What is on the prescription is not offered twice.
    expect(within(screen.getByRole('region', { name: 'Your usual prescriptions' })).queryByRole('button', { name: /Ibuprofen/ })).not.toBeInTheDocument();
  });

  it('writes the instructions from buttons and keeps what is added behind them', async () => {
    await open();
    await userEvent.type(screen.getByRole('combobox', { name: 'Medication' }), 'Paracetamol');
    await userEvent.tab();
    const buttons = within(screen.getByRole('region', { name: 'Write with buttons' }));
    const text = screen.getByLabelText('Instructions');
    await userEvent.type(buttons.getByLabelText('Strength'), '500 mg');
    await userEvent.click(buttons.getByRole('radio', { name: '1 tablet' }));
    await userEvent.click(buttons.getByRole('radio', { name: 'every 8 hours' }));
    await userEvent.click(buttons.getByRole('button', { name: 'before food' }));
    await userEvent.click(buttons.getByRole('button', { name: 'after food' })); // never both
    await userEvent.click(buttons.getByRole('button', { name: 'if needed' }));
    await userEvent.click(buttons.getByRole('radio', { name: '5 days' }));
    expect(text).toHaveValue('500 mg, 1 tablet every 8 hours after food if needed, for 5 days.');
    await userEvent.type(text, ' No more than 3 a day.');
    await userEvent.click(buttons.getByRole('radio', { name: '3 days' }));
    expect(text).toHaveValue('500 mg, 1 tablet every 8 hours after food if needed, for 3 days. No more than 3 a day.');
    await userEvent.click(buttons.getByRole('radio', { name: '3 days' })); // pressed again: taken back
    expect(text).toHaveValue('500 mg, 1 tablet every 8 hours after food if needed. No more than 3 a day.');
    await userEvent.type(text, '{Enter}');
    expect(screen.getByText('500 mg, 1 tablet every 8 hours after food if needed. No more than 3 a day.')).toBeInTheDocument();
    expect(text).toHaveValue('');
  });

  it('never overwrites a text that the doctor wrote alone', async () => {
    await open();
    const field = screen.getByRole('combobox', { name: 'Medication' });
    await userEvent.type(field, 'Paracetamol');
    await userEvent.type(screen.getByLabelText('Instructions'), 'As on the sheet');
    expect(screen.queryByRole('region', { name: 'Write with buttons' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear and write with buttons' }));
    expect(screen.getByLabelText('Instructions')).toHaveValue('');
    expect(screen.getByRole('region', { name: 'Write with buttons' })).toBeInTheDocument();
  });
});

describe('Alerts bell', () => {
  it('shows a doctor the patients to watch, the unsigned visits and the health answers', async () => {
    mockApi({
      'GET /api/doctor/alerts': {
        patients: [{ patientId: 'p1', name: 'Maya Hassan', code: 'P-1001', startsAt: cairo('2026-12-02', '09:00'), visitId: null, alerts: [{ code: 'allergy_known', level: 'high', title: 'Allergy: Penicillin' }] }],
        unsigned: [{ visitId: 'v9', name: 'Adam Nabil', openedAt: cairo('2026-12-01', '10:00') }],
        forms: [],
      },
    });
    const { router } = renderApp('/doctor', fakeSession('Doctor'));
    const bell = await screen.findByRole('button', { name: 'Alerts: 2' });
    await userEvent.click(bell);
    const panel = screen.getByRole('dialog', { name: 'Alerts' });
    expect(within(panel).getByText('Allergy: Penicillin')).toBeInTheDocument();
    expect(within(panel).queryByText('Health answers to read')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(bell).toHaveFocus();
    await userEvent.click(bell);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Alerts' })).getByRole('link', { name: /Adam Nabil/ }));
    expect(router.state.location.pathname).toMatch(/^\/doctor\/visits\/v9/);
    expect(screen.queryByRole('dialog', { name: 'Alerts' })).not.toBeInTheDocument();
  });

  it('never shows an all-clear for a failed alert feed and can retry', async () => {
    let offline = true;
    mockApi({
      'GET /api/doctor/alerts': () => offline ? jsonResponse({ title: 'Service unavailable' }, 503) : { patients: [], unsigned: [], forms: [] },
    });
    renderApp('/doctor', fakeSession('Doctor'));
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts' }));
    const panel = within(screen.getByRole('dialog', { name: 'Alerts' }));
    expect(await panel.findByText(/Alerts could not refresh/)).toBeVisible();
    expect(panel.queryByText('Nothing needs your attention.')).toBeNull();
    offline = false;
    await userEvent.click(panel.getByRole('button', { name: 'Try again' }));
    expect(await panel.findByText('Nothing needs your attention.')).toBeVisible();
  });

  it('never asks for clinical alerts outside the doctor workspace', async () => {
    const { calls } = mockApi();
    renderApp('/reception', fakeSession('Reception'));
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts' }));
    expect(screen.getByText('Nothing needs your attention.')).toBeInTheDocument();
    expect(calls.some((c) => c.url.startsWith('/api/doctor/'))).toBe(false);
  });
});

describe('Home — find a time', () => {
  it('carries the chosen service and dentist into the booking', async () => {
    mockApi();
    const { router } = renderApp('/', null);
    const form = await screen.findByRole('form', { name: 'Find a time' });
    await userEvent.selectOptions(within(form).getByLabelText('Service'), 'Filling');
    await userEvent.selectOptions(within(form).getByLabelText('Dentist'), 'Dr. Omar Ali');
    await userEvent.click(within(form).getByRole('button', { name: 'Find a time' }));
    expect(router.state.location.pathname + router.state.location.search).toBe('/book?service=s2&doctor=d2');
    expect(await screen.findByLabelText('What is the visit for?')).toHaveValue('s2');
    expect(screen.getByRole('radio', { name: /Dr\. Omar Ali/ })).toBeChecked();
  });
});
