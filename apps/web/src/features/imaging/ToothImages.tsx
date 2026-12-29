import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../data/dates';
import { useAsync } from '../../lib/useAsync';
import { imageThumbUrl, imagingApi, type PatientImage } from './imagingApi';
import { compareUrl, imagesOfTooth } from './mount';
import { comma } from '../../i18n/language';

/**
 * The X-rays and photos that show the selected tooth (Phase 4c), in the visit's chart step and the record's chart.
 * In a visit they open in a new tab, so the visit stays where it was.
 */
export function ToothImages({ patientId, tooth, newTab = false }: { patientId: string; tooth: number; newTab?: boolean }) {
  const list = useAsync(() => imagingApi.list(patientId), [patientId]);
  // Quiet while loading or on failure: the chart works without images.
  if (list.status !== 'success' || !Array.isArray(list.data?.images)) return null;
  const { withTooth, panoramic } = imagesOfTooth(list.data.images, tooth);
  const radiographs = withTooth.filter((i) => i.radiograph && i.viewable);
  const target = newTab ? { target: '_blank', rel: 'noopener' } : {};
  const href = (i: PatientImage) => `/doctor/patients/${patientId}/images/${i.id}`;
  return (
    <section className="tooth-images" aria-label={`X-rays and photos of tooth ${tooth}`} data-testid="tooth-images">
      <h4>
        X-rays and photos of {tooth} <span className="muted">({withTooth.length})</span>
      </h4>
      {withTooth.length === 0 ? (
        <p className="muted">None recorded for this tooth{panoramic.length ? '' : ' yet'}.</p>
      ) : (
        <ul className="tooth-images__list">
          {withTooth.slice(0, 6).map((i) => (
            <li key={i.id}>
              <Link to={href(i)} {...target} title={`${i.kindLabel}${comma()}${formatDate(i.takenOn)}`} aria-label={newTab ? `${shortKind(i)} ${formatDate(i.takenOn)}: open the image in a new tab` : `${shortKind(i)} ${formatDate(i.takenOn)}: open the image`}>
                <Thumb image={i} />
                <span>{shortKind(i)}</span>{' '}
                <small>{formatDate(i.takenOn)}</small>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="tooth-images__links">
        {radiographs.length >= 2 && (
          <Link to={compareUrl(patientId, radiographs[1]!, radiographs[0]!)} {...target}>
            Compare the newest two X-rays
          </Link>
        )}
        {withTooth.length > 6 && (
          <Link to={`/doctor/patients/${patientId}?view=images`} {...target}>
            All {withTooth.length}
          </Link>
        )}
        {panoramic.length > 0 && (
          <Link to={href(panoramic[0]!)} {...target}>
            Panoramic of {formatDate(panoramic[0]!.takenOn)}
          </Link>
        )}
      </div>
    </section>
  );
}

const shortKind = (i: PatientImage) => (i.kind === 'periapical' ? 'Periapical' : i.kind === 'bitewing' ? 'Bitewing' : i.kind === 'intraoral-photo' ? 'Photo' : i.kindLabel);

function Thumb({ image }: { image: PatientImage }) {
  const [broken, setBroken] = useState(false);
  return image.hasThumb && !broken ? <img src={imageThumbUrl(image.id)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <span className="tooth-images__none" aria-hidden="true" />;
}
