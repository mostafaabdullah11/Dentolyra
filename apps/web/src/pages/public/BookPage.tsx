import { useSearchParams } from 'react-router';
import { BookingWizard } from '../../features/booking/BookingWizard';

export function BookPage() {
  const [params] = useSearchParams();
  return (
    <div className="public-container section section--tight">
      <div className="book-layout">
        <div className="book-layout__intro">
          <h1 className="page-header__title">Book a visit in a few steps</h1>
          <p className="page-header__subtitle">
            Choose a dentist and a time, leave your name and mobile number, then confirm. No password or email needed.
          </p>
          <ul className="book-layout__points">
            <li>Booking does not open any medical record.</li>
            <li>We ask for contact details only after you pick a time.</li>
            <li>No payment is collected online.</li>
          </ul>
        </div>
        <BookingWizard mode="public" initialDoctorId={params.get('doctor') ?? ''} initialServiceId={params.get('service') ?? ''} initialDate={params.get('date') ?? ''} />
      </div>
    </div>
  );
}
