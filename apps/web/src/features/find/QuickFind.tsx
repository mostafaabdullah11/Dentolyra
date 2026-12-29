import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import type { Role } from '../../auth/roles';
import type { NavItem } from '../../components/layout/navigation';
import { Dialog } from '../../components/ui/Dialog';
import { Icon, type IconName } from '../../components/ui/Icon';
import { billingApi, businessApi, PERMISSION as P } from '../../data/business';
import { drugApi, type DrugBrief } from '../../data/drugs';
import { clinicalApi, receptionApi } from '../../data/endpoints';
import { language } from '../../i18n/language';
import { known } from '../../i18n/text';
import { drugKind, listedName } from '../drugs/drugKind';
import { errorMessage } from '../../lib/api';
import { matches, quickActions, subPages } from './places';

interface Found {
  patients: { id: string; code: string; fullName: string }[];
  invoices: { id: string; number: string; patient: string }[];
  medicines: DrugBrief[];
}
interface Choice {
  label: string;
  to: string;
}
/** One line of the list. The first choice is what Enter opens; the others are reached with the arrow keys or a click. */
interface Row {
  key: string;
  group: 'Patients' | 'Invoices' | 'Medicines' | 'Actions' | 'Pages';
  icon: IconName;
  title: string;
  detail?: string;
  choices: Choice[];
}

const NONE: Found = { patients: [], invoices: [], medicines: [] };

/**
 * One search for the whole workspace (Ctrl+K): patients, invoices, pages and common actions. It only leads to screens
 * the person may already open: patients come from the same API as the patient list of that role, so a doctor finds only
 * patients in their own care, and nothing that is typed or found is kept.
 */
export function QuickFind({ role, items }: { role: Exclude<Role, 'Patient'>; items: NavItem[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== 'KeyK') return;
      e.preventDefault();
      // Never on top of a form that is being filled in.
      if (!document.querySelector('[aria-modal="true"]')) setOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <button type="button" className="find-btn" onClick={() => setOpen(true)} aria-keyshortcuts="Control+K">
        <Icon name="search" size={18} />
        <span className="find-btn__label">Find</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Find" wide>
        <FindPanel role={role} items={items} close={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

function FindPanel({ role, items, close }: { role: Exclude<Role, 'Patient'>; items: NavItem[]; close: () => void }) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const listId = useId();
  const granted = session?.user.permissions;
  const canBill = !!granted?.includes(P.billingView);
  const canFindPatients = role !== 'Manager' || [P.billingView, P.labManage, P.stockUse].some((p) => granted?.includes(p));
  const base = `/${role.toLowerCase()}`;
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<Found>(NONE);
  const [searched, setSearched] = useState('');
  const [error, setError] = useState<string>();
  const [openFirst, setOpenFirst] = useState(false);
  const [active, setActive] = useState<[row: number, cell: number]>([0, 0]);
  const listRef = useRef<HTMLDivElement>(null);
  const text = term.trim();

  useEffect(() => {
    setError(undefined);
    if (text.length < 2) {
      setFound(NONE);
      setSearched('');
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      const patients = !canFindPatients
        ? Promise.resolve([])
        : role === 'Doctor'
          ? clinicalApi.patients(text).then((r) => r.map((x) => x.patient))
          : role === 'Reception'
            ? receptionApi.patients(text).then((r) => r.map((x) => x.patient))
            : businessApi.patients(text);
      // An invoice is looked up by its number; a patient's invoices are on their account.
      const invoices = canBill && /\d{2}/.test(text) && !/^p-/i.test(text) ? billingApi.invoices('all', text).then((r) => r.items) : Promise.resolve([]);
      // A medicine is a help beside the search: without the reference the rest is still found.
      const medicines = role === 'Doctor' ? drugApi.search(text).then((r) => (r.close ? [] : r.drugs), () => []) : Promise.resolve([]);
      Promise.all([patients, invoices, medicines]).then(
        ([p, i, m]) => {
          if (!current) return;
          setFound({
            patients: p.slice(0, 6).map(({ id, code, fullName }) => ({ id, code, fullName })),
            invoices: i.filter((x) => x.number?.toLowerCase().includes(text.toLowerCase())).slice(0, 4).map((x) => ({ id: x.id, number: x.number!, patient: x.patient?.fullName ?? '' })),
            medicines: m.slice(0, 4),
          });
          setSearched(text);
        },
        (e) => current && (setError(errorMessage(e)), setSearched(text)),
      );
    }, 200);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, role, canBill, canFindPatients]);

  const rows = useMemo<Row[]>(() => {
    const patientRow = (p: Found['patients'][number]): Row => ({
      key: `p-${p.id}`,
      group: 'Patients',
      icon: 'user',
      title: p.fullName,
      detail: p.code,
      choices: [
        ...(role === 'Doctor' ? [{ label: 'Open record', to: `/doctor/patients/${p.id}` }] : []),
        ...(role === 'Reception' ? [{ label: 'Open details', to: `/reception/patients?open=patient&patient=${p.id}` }, { label: 'Book a visit', to: `/reception/patients?open=book&patient=${p.id}` }] : []),
        ...(canBill ? [{ label: 'Account', to: `${base}/billing/patients/${p.id}` }] : []),
        ...(role !== 'Manager' ? [{ label: 'Send a message', to: `${base}/messages?to=${p.id}` }] : []),
      ],
    });
    const actions = quickActions(role).filter((a) => !text || matches(a.label, text));
    const pages = [...items, ...subPages(base, granted)].filter((i) => text && matches(i.label, text));
    return [
      ...found.patients.map(patientRow).filter((r) => r.choices.length),
      ...found.invoices.map((i): Row => ({ key: `i-${i.id}`, group: 'Invoices', icon: 'receipt', title: i.number, detail: i.patient, choices: [{ label: 'Open invoice', to: `${base}/billing/invoices/${i.id}` }] })),
      ...found.medicines.map(
        (d): Row => ({
          key: `m-${d.id}`,
          group: 'Medicines',
          icon: 'pill',
          title: listedName(d),
          detail: known(drugKind(d)),
          // A combined brand leads to the medicines in it.
          choices: (d.parts ?? [{ id: d.id, name: 'Open details' }]).map((p) => ({ label: p.name, to: `/doctor/medicines?tab=lookup&drug=${p.id}` })),
        }),
      ),
      ...actions.map((a): Row => ({ key: a.to, group: 'Actions', icon: a.icon, title: a.label, choices: [{ label: a.label, to: a.to }] })),
      ...(text ? pages : items).map((i): Row => ({ key: i.to, group: 'Pages', icon: i.icon, title: i.label, choices: [{ label: i.label, to: i.to }] })),
    ];
  }, [found, text, role, base, canBill, granted, items]);

  useEffect(() => setActive([0, 0]), [text, searched]);
  const [row, cell] = active;
  const id = (r: number, c: number) => `${listId}-${r}-${c}`;
  useEffect(() => {
    document.getElementById(id(row, cell))?.scrollIntoView?.({ block: 'nearest' });
  });

  const go = (to: string) => {
    close();
    navigate(to);
  };
  const waiting = text.length >= 2 && searched !== text && (canFindPatients || canBill);

  useEffect(() => {
    if (!openFirst || waiting) return;
    setOpenFirst(false);
    const to = !error && rows[0]?.choices[0]?.to;
    if (to) go(to);
  });

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const cells = rows[row]?.choices.length ?? 0;
    const end = e.currentTarget.selectionStart === e.currentTarget.value.length;
    const forward = language() === 'ar' ? 'ArrowLeft' : 'ArrowRight';
    const back = language() === 'ar' ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === 'ArrowDown') setActive([Math.min(row + 1, rows.length - 1), 0]);
    else if (e.key === 'ArrowUp') setActive([Math.max(row - 1, 0), 0]);
    else if (e.key === forward && end && cell < cells - 1) setActive([row, cell + 1]);
    else if (e.key === back && cell > 0) setActive([row, cell - 1]);
    else if (e.key === 'Enter') {
      // While the search is still running the first line may be about to change: it opens when the answer is here.
      const to = rows[row]?.choices[cell]?.to;
      if (waiting) setOpenFirst(true);
      else if (to) go(to);
    } else return;
    e.preventDefault();
  }

  return (
    <div className="find">
      <div className="find__box">
        <Icon name="search" size={20} />
        <input
          type="search"
          role="combobox"
          aria-label="Search the workspace"
          aria-expanded="true"
          aria-haspopup="grid"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? id(row, cell) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={!canFindPatients ? 'Page or action' : role === 'Doctor' ? 'Patient, medicine, page or action' : canBill ? 'Patient name, number or phone, invoice, page' : 'Patient name, number or phone, page or action'}
          maxLength={80}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setOpenFirst(false);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <p className="visually-hidden" role="status">
        {waiting ? 'Searching' : text ? `${rows.length} result${rows.length === 1 ? '' : 's'}` : ''}
      </p>
      {error && <p className="find__note find__note--error">{error}</p>}
      <div id={listId} ref={listRef} role="grid" aria-label="Results" className="find__list">
        {(['Patients', 'Invoices', 'Medicines', 'Actions', 'Pages'] as const).map((group) => {
          const own = rows.map((r, i) => [r, i] as const).filter(([r]) => r.group === group);
          if (!own.length) return null;
          return (
            <div key={group} role="rowgroup" aria-label={group}>
              <div className="find__group" aria-hidden="true">
                {group}
              </div>
              {own.map(([r, i]) => (
                <div key={r.key} role="row" className={i === row ? 'find__row is-active' : 'find__row'} onMouseMove={() => i !== row && setActive([i, 0])}>
                  {r.choices.map((c, k) => (
                    <div
                      key={c.to}
                      id={id(i, k)}
                      role="gridcell"
                      aria-selected={i === row && k === cell}
                      aria-label={k > 0 ? `${c.label}: ${r.title}` : undefined}
                      className={k === 0 ? 'find__main' : 'find__more'}
                      onClick={() => go(c.to)}
                    >
                      {k === 0 ? (
                        <>
                          <Icon name={r.icon} size={18} />
                          <span className="find__title">
                            <strong>{r.title}</strong>
                            {r.detail && <span className="muted">{r.detail}</span>}
                          </span>
                          {r.detail && <span className="find__do">{c.label}</span>}
                        </>
                      ) : (
                        c.label
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {!waiting && text.length >= 2 && !error && rows.length === 0 && (
        <p className="find__note">{role === 'Doctor' ? 'Nothing found. Only patients in your care are searched.' : 'Nothing found.'}</p>
      )}
      <p className="find__keys" aria-hidden="true">
        <kbd>↑</kbd> <kbd>↓</kbd> choose · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close
      </p>
    </div>
  );
}
