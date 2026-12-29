import { useClinicContacts } from '../../data/clinicClock';
import { Icon } from '../ui/Icon';

/**
 * Where patients come and whom they call, as the clinic wrote it in its branch settings. Nothing is shown until it did.
 * A branch is named only when there are several.
 */
export function ClinicContacts({ phoneOnly = false }: { phoneOnly?: boolean }) {
  const contacts = useClinicContacts().filter((c) => c.phone || !phoneOnly);
  if (!contacts.length) return null;
  return (
    <address className="clinic-contacts">
      {contacts.map((c) => (
        <div key={`${c.name}${c.phone}`}>
          {c.name && <strong><bdi>{c.name}</bdi></strong>}
          {c.address && !phoneOnly && (
            <span className="clinic-contacts__line">
              <Icon name="pin" size={16} />
              <bdi>{c.address}</bdi>
            </span>
          )}
          {c.phone && (
            <span className="clinic-contacts__line">
              <Icon name="phone" size={16} />
              {/* One number can be dialled from here; anything else the clinic wrote is only text. */}
              {/^\+?[\d\s()-]+$/.test(c.phone) ? <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} dir="ltr">{c.phone}</a> : <bdi>{c.phone}</bdi>}
            </span>
          )}
        </div>
      ))}
    </address>
  );
}
