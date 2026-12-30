import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import smile from '../../assets/images/smile.webp';
import { DoctorCard } from '../../components/domain/DoctorCard';
import harmony from '../../assets/images/dentolyra-harmony.webp';
import orbitNight from '../../assets/images/dentolyra-orbit-dark.webp';
import { useTheme } from '../../lib/theme';
import { Avatar } from '../../components/ui/Avatar';
import { Button, buttonClass } from '../../components/ui/Button';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon, type IconName } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { useDemoMode } from '../../data/clinicClock';
import { addDays, todayIso } from '../../data/dates';
import { useReference, type Reference } from '../../data/useReference';
import { serviceArt } from '../../lib/serviceArt';

const STEPS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'stethoscope', title: 'Choose your dentist', body: 'Pick a dentist and the reason for your visit.' },
  { icon: 'clock', title: 'Select a time', body: 'You see the free times of that dentist, as they are now.' },
  { icon: 'check', title: 'Check & confirm', body: 'Leave your name and mobile number, check the details and confirm. An email is optional.' },
];

const WORKSPACES: { icon: IconName; title: string; body: string; to: string }[] = [
  { icon: 'user', title: 'Patient portal', body: 'Your appointments, and the care details your dentist chooses to share.', to: '/sign-in?as=patient' },
  { icon: 'stethoscope', title: 'Doctor workspace', body: 'History, dental chart, X-rays, plans and prescriptions of the patient in the chair.', to: '/sign-in' },
  { icon: 'desk', title: 'Reception desk', body: 'Register patients, book visits, check people in and keep the queue moving.', to: '/sign-in' },
  { icon: 'chart', title: 'Practice management', body: 'Review payments, stock and work that needs attention across the clinic.', to: '/sign-in' },
];

const FAQ = [
  { q: 'Do I need a password to book?', a: 'No. A name and mobile number are enough. An email is optional, for the confirmation and a reminder.' },
  { q: 'How can I see my patient information?', a: 'Sign in with a verified email. A name and phone number alone never unlock medical records.' },
  { q: 'Can I see my diagnosis and prescription?', a: 'Your portal shows only the information your dentist has approved for sharing.' },
  { q: 'Where do doctors and reception sign in?', a: 'Use “Sign in” at the top of the page and choose your role.' },
];

export function LandingPage() {
  const ref = useReference();
  const demo = useDemoMode();
  const { shown } = useTheme();
  const [specialty, setSpecialty] = useState('');
  const specialties = [...new Set(ref.data?.doctors.map((d) => d.specialty))];

  return (
    <div className="landing">
      <section className="hero" aria-labelledby="hero-title">
        <div className="public-container hero__inner">
          <div className="hero__copy">
            <h1 id="hero-title" className="hero__title">
              Your smile,
              <br />
              <span>in harmony.</span>
            </h1>
            <p className="hero__lead">Find the right dentist, choose a time, and book your visit in one place.</p>
            <div className="hero__actions">
              <Link className={buttonClass('primary')} to="/book">
                <Icon name="calendar" size={20} /> Book an Appointment
              </Link>
              <Link className="hero__team" to="/#dentists">
                {ref.data && (
                  <span className="hero__faces" aria-hidden="true">
                    {ref.data.doctors.slice(0, 3).map((d) => (
                      <Avatar key={d.id} name={d.name} />
                    ))}
                  </span>
                )}
                Meet our dentists
              </Link>
            </div>
          </div>
          <div className="hero__art" aria-hidden="true">
            <img src={shown === 'dark' ? orbitNight : harmony} alt="" fetchPriority="high" decoding="async" />
          </div>
        </div>
      </section>
      {ref.data && (
        <div className="public-container">
          <Finder reference={ref.data} />
        </div>
      )}

      <section id="services" className="public-container section" aria-labelledby="services-title">
        <div className="section__head">
          <h2 id="services-title" className="section__title">
            Our services
          </h2>
          <p className="section__lead">Choose one to see when it can be done.</p>
        </div>
        <Async state={ref} rows={2}>
          {(r) => (
            <div className="service-grid">
              {r.services.map((s) => (
                <Link key={s.id} className="service-tile" to={`/book?service=${s.id}`}>
                  <span className="service-tile__art" aria-hidden="true">
                    <img src={serviceArt(s.name)} alt="" width={320} height={320} loading="lazy" decoding="async" />
                  </span>
                  <h3>{s.name}</h3>
                  <p>{s.description}</p>
                </Link>
              ))}
            </div>
          )}
        </Async>
      </section>

      <section id="dentists" className="public-container section section--ruled" aria-labelledby="dentists-title">
        <div className="section__head section__head--split">
          <div>
            <h2 id="dentists-title" className="section__title">
              Meet our dentists
            </h2>
            {demo && <p className="section__lead">Profiles are illustrative examples.</p>}
          </div>
          {specialties.length > 1 && (
            <SelectField
              className="field--narrow"
              label="Specialty"
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
              placeholder="All specialties"
              options={specialties.map((s) => ({ value: s, label: s }))}
            />
          )}
        </div>
        <Async state={ref} rows={2}>
          {(r) => {
            const list = r.doctors.filter((d) => !specialty || d.specialty === specialty);
            return list.length ? (
              <div className="dentist-grid">
                {list.map((d) => (
                  <DoctorCard
                    key={d.id}
                    doctor={d}
                    action={
                      <Link className={buttonClass('soft', 'sm')} to={`/book?doctor=${d.id}`}>
                        <Icon name="calendar" size={16} /> See available times
                      </Link>
                    }
                  />
                ))}
              </div>
            ) : (
              <EmptyState compact title="No dentists for this specialty" body="Choose another specialty to see more dentists." />
            );
          }}
        </Async>
      </section>

      <section id="how-it-works" className="public-container section section--ruled how" aria-labelledby="how-title">
        <div className="how__photo">
          <img src={smile} alt="" width={1440} height={960} loading="lazy" decoding="async" />
        </div>
        <div>
          <h2 id="how-title" className="section__title">
            How to book
          </h2>
          <ol className="how__steps">
            {STEPS.map((s) => (
              <li key={s.title}>
                <span className="how__icon" aria-hidden="true">
                  <Icon name={s.icon} size={22} />
                </span>
                <div>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <Link className={buttonClass('primary')} to="/book">
            Book an Appointment
          </Link>
        </div>
      </section>

      <section id="for-doctors" className="band" aria-labelledby="workspaces-title">
        <div className="public-container">
          <h2 id="workspaces-title" className="section__title">
            One clinic, three workspaces
          </h2>
          <div className="workspace-grid">
            {WORKSPACES.map((x) => (
              <Link key={x.title} className="workspace-card" to={x.to}>
                <span className="workspace-card__icon" aria-hidden="true">
                  <Icon name={x.icon} size={22} />
                </span>
                <div>
                  <h3>{x.title}</h3>
                  <p>{x.body}</p>
                  <span className="workspace-card__go">
                    Sign in <Icon name="arrow" size={16} />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section id="faq" className="public-container section faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className="section__title">
          Common questions
        </h2>
        <div className="faq__list">
          {FAQ.map((f) => (
            <details key={f.q} className="faq__item">
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}

/** What, who and when, before the booking opens. Nothing is required: whatever is left open is asked there. */
function Finder({ reference }: { reference: Reference }) {
  const navigate = useNavigate();
  const [service, setService] = useState('');
  const [doctor, setDoctor] = useState('');
  const [date, setDate] = useState('');
  function find(e: FormEvent) {
    e.preventDefault();
    const chosen = new URLSearchParams(Object.entries({ service, doctor, date }).filter(([, v]) => v));
    navigate(chosen.size ? `/book?${chosen}` : '/book');
  }
  return (
    <form className="finder" onSubmit={find} aria-label="Find a time">
      <div className="finder__item">
        <span className="finder__symbol"><Icon name="tooth" size={23} /></span>
        <SelectField label="Service" placeholder="Choose a service" value={service} onChange={(e) => setService(e.target.value)} options={reference.services.map((s) => ({ value: s.id, label: s.name }))} />
      </div>
      <div className="finder__item">
        <span className="finder__symbol"><Icon name="stethoscope" size={23} /></span>
        <SelectField label="Dentist" placeholder="Choose a dentist" value={doctor} onChange={(e) => setDoctor(e.target.value)} options={reference.doctors.map((d) => ({ value: d.id, label: d.name }))} />
      </div>
      <div className="finder__item">
        <span className="finder__symbol"><Icon name="calendar" size={23} /></span>
        <TextField label="Date" type="date" min={todayIso()} max={addDays(todayIso(), 90)} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <Button type="submit" icon={<Icon name="search" size={18} />}>
        Find a time
      </Button>
    </form>
  );
}
