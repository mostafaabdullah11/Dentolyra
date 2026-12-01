import { useState } from 'react';
import { Link } from 'react-router';
import { useReference } from '../../data/useReference';
import { DoctorCard } from '../../components/domain/DoctorCard';
import { buttonClass } from '../../components/ui/Button';
import { SelectField } from '../../components/ui/Field';
import { Icon, type IconName } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';

const SERVICE_ICONS: IconName[] = ['stethoscope', 'shield', 'tooth', 'activity', 'grid', 'plus'];

const STEPS = [
  { title: 'Choose your dentist', body: 'Pick a dentist and the reason for your visit.' },
  { title: 'Select a time', body: 'See real availability and choose a convenient slot.' },
  { title: 'Verify & confirm', body: 'Confirm with a one-time code sent to your email.' },
];

const EXPERIENCES = [
  { icon: 'stethoscope' as const, title: 'Doctor workspace', body: "Today's queue, medical history, guided Diagnosis, dental chart, plans and prescriptions." },
  { icon: 'desk' as const, title: 'Reception desk', body: 'Register patients, book visits, check people in and keep the queue moving.' },
  { icon: 'user' as const, title: 'Patient portal', body: 'Your appointments and the care details your dentist chooses to share.' },
];

const FAQ = [
  { q: 'Do I need a password to book?', a: 'No. You confirm a booking with a one-time code sent to your email.' },
  { q: 'How can I see my patient information?', a: 'Sign in with a verified email. A name and phone number alone never unlock medical records.' },
  { q: 'Can I see my diagnosis and prescription?', a: 'Your portal shows only the information your dentist has approved for sharing.' },
  { q: 'Where do doctors and reception sign in?', a: 'Use “Sign in” at the top of the page and choose your role.' },
];

export function LandingPage() {
  const ref = useReference();
  const [specialty, setSpecialty] = useState('');

  return (
    <div className="landing">
      <section className="public-container" aria-labelledby="hero-title">
        <div className="hero">
          <div className="hero__copy">
            <div className="eyebrow">A better way to care for your smile</div>
            <h1 id="hero-title" className="hero__title">
              Better dental care.
              <br />
              <span>A simpler experience.</span>
            </h1>
            <p className="hero__lead">
              Meet your dentist, find a time that works for you, and feel looked after at every visit.
            </p>
            <div className="hero__actions">
              <Link className={buttonClass('primary')} to="/book">
                Book an Appointment <Icon name="arrow" size={18} />
              </Link>
              <Link className={buttonClass('secondary')} to="/#dentists">
                Meet our dentists
              </Link>
            </div>
            <ul className="hero__points">
              <li>
                <Icon name="check" size={16} /> Easy online booking
              </li>
              <li>
                <Icon name="check" size={16} /> Secure patient access
              </li>
              <li>
                <Icon name="check" size={16} /> Connected care team
              </li>
            </ul>
          </div>
          <div className="hero__art" aria-hidden="true">
            <img src="/tooth-3d.webp" alt="" width={360} height={360} decoding="async" />
          </div>
        </div>
      </section>

      <section id="services" className="public-container section" aria-labelledby="services-title">
        <div className="section__head">
          <div className="eyebrow">Our services</div>
          <h2 id="services-title" className="section__title">
            The care your smile deserves
          </h2>
          <p className="section__lead">From routine visits to specialist care, everything starts with an easier appointment.</p>
        </div>
        <Async state={ref} rows={2}>
          {(r) => (
            <div className="grid-3">
              {r.services.map((s, i) => (
                <article key={s.id} className="service-card">
                  <span className="service-card__icon" aria-hidden="true">
                    <Icon name={SERVICE_ICONS[i % SERVICE_ICONS.length]!} />
                  </span>
                  <h3>{s.name}</h3>
                  <p>{s.description}</p>
                </article>
              ))}
            </div>
          )}
        </Async>
      </section>

      <section id="for-doctors" className="public-container section" aria-labelledby="doctors-title">
        <div className="feature">
          <div>
            <div className="eyebrow eyebrow--light">For our doctors</div>
            <h2 id="doctors-title" className="feature__title">
              More time for patients.
              <br />
              Less time on paperwork.
            </h2>
            <p className="feature__lead">
              A calm workspace where dentists review history, select findings, record a Diagnosis and prepare
              prescriptions — all in one guided flow.
            </p>
            <ul className="feature__list">
              {["Today's patient queue", 'Guided Diagnosis', 'Medical history & allergies', 'Dental chart', 'Treatment plans', 'Prescriptions & referrals'].map((x) => (
                <li key={x}>
                  <Icon name="check" size={16} /> {x}
                </li>
              ))}
            </ul>
            <Link className={buttonClass('primary')} to="/sign-in">
              Doctor sign-in <Icon name="arrow" size={18} />
            </Link>
          </div>
          <div className="feature__preview" aria-hidden="true">
            <div className="mini-visit">
              <div className="mini-visit__head">
                <span className="avatar">MH</span>
                <div>
                  <strong>Patient visit · Diagnosis</strong>
                  <small>Illustration</small>
                </div>
              </div>
              <div className="mini-visit__steps">
                {['History', 'Diagnosis', 'Chart', 'Plan', 'Review'].map((s, i) => (
                  <span key={s} data-active={i === 1}>
                    {s}
                  </span>
                ))}
              </div>
              <dl>
                <div>
                  <dt>Chief complaint</dt>
                  <dd>Tooth pain · Sensitivity</dd>
                </div>
                <div>
                  <dt>Affected tooth</dt>
                  <dd>46 · lower right molar</dd>
                </div>
                <div>
                  <dt>Findings</dt>
                  <dd>Selected by the dentist</dd>
                </div>
              </dl>
              <p className="mini-visit__foot">
                <Icon name="check" size={14} /> Guided selections first. Free text only when needed.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="dentists" className="public-container section" aria-labelledby="dentists-title">
        <div className="section__head section__head--split">
          <div>
            <div className="eyebrow">Our dentists</div>
            <h2 id="dentists-title" className="section__title">
              Find the right dentist for you
            </h2>
            <p className="section__lead">Profiles are illustrative examples.</p>
          </div>
          <Async state={ref} rows={1}>
            {(r) => (
              <SelectField
                className="field--narrow"
                label="Specialty"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                placeholder="All specialties"
                options={[...new Set(r.doctors.map((d) => d.specialty))].map((s) => ({ value: s, label: s }))}
              />
            )}
          </Async>
        </div>
        <Async state={ref} rows={2}>
          {(r) => {
            const list = r.doctors.filter((d) => !specialty || d.specialty === specialty);
            return list.length ? (
              <div className="grid-3">
                {list.map((d) => (
                  <DoctorCard
                    key={d.id}
                    doctor={d}
                    action={
                      <Link className={buttonClass('soft', 'sm')} to={`/book?doctor=${d.id}`}>
                        See available times <Icon name="arrow" size={16} />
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

      <section id="how-it-works" className="public-container section" aria-labelledby="how-title">
        <div className="section__head">
          <div className="eyebrow">How it works</div>
          <h2 id="how-title" className="section__title">
            Booking should feel effortless
          </h2>
          <p className="section__lead">A simple journey with no unnecessary forms.</p>
        </div>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="steps__item">
              <span className="steps__num">{String(i + 1).padStart(2, '0')}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="public-container section" aria-labelledby="experiences-title">
        <div className="section__head">
          <div className="eyebrow">Connected care</div>
          <h2 id="experiences-title" className="section__title">
            One clinic. Three simple experiences.
          </h2>
        </div>
        <div className="grid-3">
          {EXPERIENCES.map((x) => (
            <article key={x.title} className="service-card">
              <span className="service-card__icon" aria-hidden="true">
                <Icon name={x.icon} />
              </span>
              <h3>{x.title}</h3>
              <p>{x.body}</p>
              <Link className="service-card__link" to="/sign-in">
                Sign in <Icon name="arrow" size={16} />
              </Link>
            </article>
          ))}
        </div>
      </section>

      <section className="public-container section" aria-labelledby="faq-title">
        <div className="section__head">
          <div className="eyebrow">Good to know</div>
          <h2 id="faq-title" className="section__title">
            A few helpful answers
          </h2>
        </div>
        <div className="faq">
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
