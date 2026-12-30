import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { Segmented } from '../../components/ui/Choice';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, Card, PageHeader, Summary } from '../../components/ui/Display';
import { SelectField, TextareaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { useToast } from '../../components/ui/Toast';
import { messageApi, portalMessageApi, type Thread, type ThreadRow } from '../../data/care';
import { ClinicContacts } from '../../components/domain/ClinicContacts';
import { formatInstant } from '../../data/clinicClock';
import { clinicalApi, portalApi, receptionApi } from '../../data/endpoints';
import { usePatientList } from '../../data/usePatientList';
import { useReference } from '../../data/useReference';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { useInterval } from '../../lib/useInterval';
import { NotLinked, PatientSwitcher, useLinkedPatient } from '../../pages/patient/PatientPages';
import { problemOf } from '../business/common';
import { announceWaiting } from './waiting';
import '../../styles/messages.css';

const MAX_BODY = 2000;

/** List on the left, the open conversation on the right; on a phone one of the two is shown. */
function MessagesView({
  list,
  selected,
  onSelect,
  empty,
  load,
  reply,
  mine,
  actions,
  changed,
}: {
  list: ThreadRow[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  empty: ReactNode;
  load: (id: string) => Promise<Thread>;
  reply: (id: string, text: string) => Promise<unknown>;
  /** Whose messages are shown on the own side. */
  mine: 'Patient' | 'Clinic';
  actions?: (t: Thread, reload: () => void) => ReactNode;
  changed: () => void;
}) {
  return (
    <div className="messages" data-open={selected ? 'yes' : 'no'}>
      <Card padded={false} className="messages__list" aria-label="Conversations">
        {list.length ? (
          <ul>
            {list.map((t) => (
              <li key={t.id}>
                <button type="button" className="messages__row" aria-current={t.id === selected || undefined} onClick={() => onSelect(t.id)}>
                  <span className="messages__top">
                    <strong dir="auto">{t.patientName ?? t.doctorName ?? 'Front desk'}</strong>
                    <time dateTime={t.lastMessageAt}>{formatInstant(t.lastMessageAt)}</time>
                  </span>
                  <span className="messages__subject" dir="auto">
                    {t.subject}
                  </span>
                  <span className="messages__preview" dir="auto">
                    {t.preview}
                  </span>
                  <span className="row">
                    {t.unread && <Badge tone="accent">New</Badge>}
                    {!t.unread && t.waitingForClinic && <Badge tone="warning">Waiting for an answer</Badge>}
                    {t.closed && <Badge>Closed</Badge>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          empty
        )}
      </Card>
      <div className="messages__thread">
        {selected ? (
          <ThreadCard key={selected} id={selected} load={load} reply={reply} mine={mine} actions={actions} back={() => onSelect(null)} changed={changed} />
        ) : (
          <EmptyState compact icon="mail" title="Choose a conversation" body="Its messages appear here." />
        )}
      </div>
    </div>
  );
}

function ThreadCard({
  id,
  load,
  reply,
  mine,
  actions,
  back,
  changed,
}: {
  id: string;
  load: (id: string) => Promise<Thread>;
  reply: (id: string, text: string) => Promise<unknown>;
  mine: 'Patient' | 'Clinic';
  actions?: (t: Thread, reload: () => void) => ReactNode;
  back: () => void;
  changed: () => void;
}) {
  const state = useAsync(() => load(id), [id], { keepPrevious: true });
  useInterval(state.reload, 20_000);
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const count = state.data?.messages.length ?? 0;
  // Opening a conversation marks it read: the list and the menu number follow.
  const opened = state.status === 'success';
  const changedRef = useRef(changed);
  changedRef.current = changed;
  useEffect(() => {
    if (opened) changedRef.current();
  }, [opened]);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [count]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return setError('Write a message.');
    setBusy(true);
    setError(undefined);
    try {
      await reply(id, text.trim());
      setText('');
      state.reload();
      changed();
    } catch (err) {
      setError(problemOf(err, 'body'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Async state={state} loadingLabel="Loading the conversation">
      {(t) => (
        <Card
          title={<span dir="auto">{t.subject}</span>}
          subtitle={
            mine === 'Clinic' ? (
              <span dir="auto">
                {t.patientName} · {t.patientCode}
              </span>
            ) : t.to === 'Desk' ? (
              'With the front desk'
            ) : (
              `With ${t.doctorName}`
            )
          }
          actions={
            <>
              <Button size="sm" variant="ghost" className="messages__back" icon={<Icon name="back" size={16} />} onClick={back}>
                All messages
              </Button>
              {actions?.(t, state.reload)}
            </>
          }
        >
          <ol className="bubbles" aria-label="Messages">
            {t.messages.map((m) => (
              <li key={m.id} data-own={m.from === mine || undefined}>
                <p dir="auto">{m.body}</p>
                <small>
                  <span dir="auto">{m.senderName}</span> · <time dateTime={m.sentAt}>{formatInstant(m.sentAt)}</time>
                </small>
              </li>
            ))}
          </ol>
          <div ref={end} />
          {t.closed && <Alert tone="info">This conversation is closed. A new message opens it again.</Alert>}
          <form className="stack stack--sm" onSubmit={send} noValidate>
            <TextareaField label="Your answer" dir="auto" rows={3} maxLength={MAX_BODY} value={text} error={error} onChange={(e) => setText(e.target.value)} />
            <div>
              <Button type="submit" loading={busy} icon={<Icon name="send" size={16} />}>
                Send
              </Button>
            </div>
          </form>
        </Card>
      )}
    </Async>
  );
}

/** The open conversation is in the address (?thread=), so links from elsewhere and Back work. */
function useSelected() {
  const [params, setParams] = useSearchParams();
  const select = (id: string | null) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (id) next.set('thread', id);
      else next.delete('thread');
      return next;
    });
  return [params.get('thread'), select, params] as const;
}

/* ---------------- Reception and doctors ---------------- */

export function StaffMessagesPage() {
  const { session } = useAuth();
  const doctor = session?.user.role === 'Doctor';
  const [box, setBox] = useState<'open' | 'closed'>('open');
  const [selected, select, params] = useSelected();
  const state = useAsync(() => messageApi.list(box), [box], { keepPrevious: true });
  useInterval(state.reload, 20_000);
  const [writing, setWriting] = useState<{ id?: string; name?: string } | null>(params.get('to') ? { id: params.get('to')! } : null);
  const to = params.get('to');
  // Also when the search leads here while this page is already open.
  useEffect(() => {
    if (to) setWriting({ id: to });
  }, [to]);
  const [passing, setPassing] = useState<Thread | null>(null);
  const toast = useToast();
  const changed = () => {
    state.reload();
    announceWaiting();
  };
  async function close(t: Thread, reload: () => void) {
    try {
      await messageApi.close(t.id);
      toast('Conversation closed');
      reload();
      changed();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }
  return (
    <>
      <PageHeader
        title="Messages"
        subtitle={
          doctor
            ? 'Questions from your patients. Only you read them. Your answers are kept with the patient and cannot be changed.'
            : 'Questions to the front desk. Pass clinical questions on to the dentist; you will not see that conversation any more.'
        }
        actions={
          <Button icon={<Icon name="plus" size={18} />} onClick={() => setWriting({})}>
            New message
          </Button>
        }
      />
      <div className="tabs-row">
        <Segmented
          label="Show conversations"
          value={box}
          onChange={setBox}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'closed', label: 'Closed' },
          ]}
        />
      </div>
      <Async state={state} loadingLabel="Loading messages">
        {(list) => (
          <MessagesView
            list={list}
            selected={selected}
            onSelect={select}
            mine="Clinic"
            load={messageApi.open}
            reply={messageApi.reply}
            changed={changed}
            empty={<EmptyState compact bare icon="mail" title={box === 'open' ? 'No open messages' : 'No closed messages'} body="Patients with portal access can write to the clinic." />}
            actions={(t, reload) => (
              <>
                {doctor && (
                  <Link className="btn btn--ghost btn--sm" to={`/doctor/patients/${t.patientId}`}>
                    Open record
                  </Link>
                )}
                {!doctor && (
                  <Button size="sm" variant="secondary" onClick={() => setPassing(t)}>
                    Pass on to a dentist
                  </Button>
                )}
                {!t.closed && (
                  <Button size="sm" variant="secondary" onClick={() => void close(t, reload)}>
                    Close
                  </Button>
                )}
              </>
            )}
          />
        )}
      </Async>
      {writing && (
        <NewStaffMessage
          doctor={doctor}
          patientId={writing.id}
          onClose={() => setWriting(null)}
          onSent={(id) => {
            changed();
            select(id);
          }}
        />
      )}
      {passing && (
        <PassOnDialog
          thread={passing}
          onClose={() => setPassing(null)}
          onDone={() => {
            select(null);
            changed();
          }}
        />
      )}
    </>
  );
}

function PassOnDialog({ thread, onClose, onDone }: { thread: Thread; onClose: () => void; onDone: () => void }) {
  const reference = useReference();
  const toast = useToast();
  const [doctorId, setDoctorId] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!doctorId) return setError('Choose a dentist.');
    setBusy(true);
    try {
      await messageApi.passOn(thread.id, doctorId, thread.version);
      toast('Passed on to the dentist');
      onDone();
      onClose();
    } catch (err) {
      setError(problemOf(err, 'doctorId'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Pass on to a dentist"
      description="The dentist gets the whole conversation. The front desk no longer sees it."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Pass on
          </Button>
        </>
      }
    >
      <SelectField
        label="Dentist"
        placeholder="Choose a dentist"
        value={doctorId}
        error={error}
        onChange={(e) => setDoctorId(e.target.value)}
        options={(reference.data?.doctors ?? []).map((d) => ({ value: d.id, label: `${d.name} · ${d.specialty}` }))}
      />
    </Dialog>
  );
}

function NewStaffMessage({ doctor, patientId: preset, onClose, onSent }: { doctor: boolean; patientId?: string; onClose: () => void; onSent: (id: string) => void }) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [patientId, setPatientId] = useState(preset ?? '');
  const { patients, chosen } = usePatientList(doctor ? clinicalApi.patients : receptionApi.patients, query, patientId);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!patientId) return setError('Choose a patient.');
    setBusy(true);
    setError(undefined);
    try {
      const { id } = await messageApi.start(patientId, subject.trim(), body.trim());
      toast('Message sent');
      onSent(id);
      onClose();
    } catch (err) {
      setError(problemOf(err, 'subject', 'body'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="New message"
      description="The patient reads the message after signing in. Those who switched on emails are told only that something is waiting."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="message-form" loading={busy}>
            Send message
          </Button>
        </>
      }
    >
      <form id="message-form" className="stack" onSubmit={submit} noValidate>
        {preset ? (
          <Summary items={[{ label: 'Patient', value: chosen ? `${chosen.fullName} · ${chosen.code}` : '…' }]} />
        ) : (
          <>
            <TextField label="Find patient" type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
            <SelectField
              label="Patient"
              placeholder={patients.length ? 'Select a patient' : 'No matching patients'}
              value={patientId}
              onChange={(e) => setPatientId(e.target.value)}
              options={patients.map((p) => ({ value: p.id, label: `${p.fullName} · ${p.code}` }))}
            />
          </>
        )}
        <TextField label="Subject" dir="auto" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} required />
        <TextareaField label="Message" dir="auto" rows={5} maxLength={MAX_BODY} value={body} onChange={(e) => setBody(e.target.value)} required />
        {error && <Alert tone="error">{error}</Alert>}
      </form>
    </Dialog>
  );
}

/* ---------------- Patient portal ---------------- */

export function PatientMessagesPage() {
  const me = useAsync(() => portalApi.me(), []);
  const { link, choose } = useLinkedPatient(me.data);
  return (
    <>
      <PageHeader
        title="Messages"
        subtitle="Write to the front desk or to your dentist. We answer on working days."
        actions={me.data && <PatientSwitcher me={me.data} value={link?.patientId} onChange={choose} />}
      />
      <Alert tone="warning" title="Not for emergencies">
        If you have heavy bleeding, trouble breathing or swallowing, or fast-growing swelling, call the emergency services now. For strong pain, call the clinic.
        <ClinicContacts phoneOnly />
      </Alert>
      <Async state={me}>{() => (link ? <PatientInbox key={link.patientId} patientId={link.patientId} /> : <NotLinked />)}</Async>
    </>
  );
}

function PatientInbox({ patientId }: { patientId: string }) {
  const state = useAsync(() => portalMessageApi.list(patientId), [patientId], { keepPrevious: true });
  useInterval(state.reload, 20_000);
  const [selected, select] = useSelected();
  const [writing, setWriting] = useState(false);
  const changed = () => {
    state.reload();
    announceWaiting();
  };
  return (
    <Async state={state} loadingLabel="Loading messages">
      {(d) => (
        <>
          <div className="tabs-row">
            <Button icon={<Icon name="plus" size={18} />} onClick={() => setWriting(true)}>
              New message
            </Button>
          </div>
          <MessagesView
            list={d.threads}
            selected={selected}
            onSelect={select}
            mine="Patient"
            load={portalMessageApi.open}
            reply={portalMessageApi.reply}
            changed={changed}
            empty={<EmptyState compact bare icon="mail" title="No messages yet" body="Ask about an appointment, a bill or your treatment." />}
          />
          {writing && (
            <NewPatientMessage
              patientId={patientId}
              doctors={d.doctors}
              onClose={() => setWriting(false)}
              onSent={(id) => {
                changed();
                select(id);
              }}
            />
          )}
        </>
      )}
    </Async>
  );
}

function NewPatientMessage({ patientId, doctors, onClose, onSent }: { patientId: string; doctors: { id: string; name: string }[]; onClose: () => void; onSent: (id: string) => void }) {
  const toast = useToast();
  const [to, setTo] = useState('Desk');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const { id } = await portalMessageApi.start({ patientId, to: to === 'Desk' ? 'Desk' : 'Doctor', doctorId: to === 'Desk' ? undefined : to, subject: subject.trim(), body: body.trim() });
      toast('Message sent');
      onSent(id);
      onClose();
    } catch (err) {
      setError(problemOf(err, 'to', 'doctorId', 'subject', 'body'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="New message"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="patient-message-form" loading={busy}>
            Send message
          </Button>
        </>
      }
    >
      <form id="patient-message-form" className="stack" onSubmit={submit} noValidate>
        <SelectField
          label="Who should read it?"
          hint={to === 'Desk' ? 'For appointments, bills and paperwork. The front desk is not medical staff.' : 'For questions about your teeth and treatment. Only your dentist reads it.'}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          options={[{ value: 'Desk', label: 'Front desk' }, ...doctors.map((d) => ({ value: d.id, label: d.name }))]}
        />
        <TextField label="Subject" dir="auto" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} required />
        <TextareaField label="Message" dir="auto" rows={5} maxLength={MAX_BODY} value={body} onChange={(e) => setBody(e.target.value)} required />
        {error && <Alert tone="error">{error}</Alert>}
      </form>
    </Dialog>
  );
}
