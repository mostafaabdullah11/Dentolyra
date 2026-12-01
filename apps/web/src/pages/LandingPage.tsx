import { Link } from 'react-router';
import { buttonClass } from '../components/ui/Button';
import { Card } from '../components/ui/Display';
import { Icon } from '../components/ui/Icon';

// Synthetic placeholder content. Real services/doctors come from the API in Phase 3.
const SERVICES = [
  { title: 'Check-up & cleaning', body: 'Routine examination, scaling and preventive advice.' },
  { title: 'Fillings & restorations', body: 'Tooth-coloured restorations planned with your dentist.' },
  { title: 'Root canal treatment', body: 'Assessment and treatment planned across visits.' },
];

export function LandingPage() {
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div>
          <h1 id="hero-title" className="hero__title">
            Calm, careful dental care
          </h1>
          <p className="hero__lead">
            Book a visit with a Dental Clinic dentist in a few steps. Verify your email, pick a time, and we will see you
            at the clinic.
          </p>
          <div className="hero__actions row">
            <Link className={buttonClass('primary')} to="/book">
              Book Appointment <Icon name="arrow" size={18} />
            </Link>
            <Link className={buttonClass('secondary')} to="/sign-in">
              Sign in
            </Link>
          </div>
        </div>
        <svg className="hero__art" viewBox="0 0 200 220" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="tooth" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="1" stopColor="#d4e9f1" />
            </linearGradient>
          </defs>
          <path
            d="M58 20c-28 0-44 22-44 50 0 26 11 44 19 66 9 26 11 64 29 64 20 0 17-50 36-50s16 50 36 50c18 0 20-38 29-64 8-22 19-40 19-66 0-28-16-50-44-50-22 0-32 11-40 11S80 20 58 20z"
            fill="url(#tooth)"
            stroke="#153448"
            strokeOpacity="0.18"
            strokeWidth="3"
          />
        </svg>
      </section>

      <section id="services" className="section" aria-labelledby="services-title">
        <h2 id="services-title" className="section__title">
          Services
        </h2>
        <div className="grid-3">
          {SERVICES.map((s) => (
            <Card key={s.title} title={s.title}>
              <p className="muted">{s.body}</p>
            </Card>
          ))}
        </div>
      </section>
    </>
  );
}
