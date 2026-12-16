import { useState } from 'react';
import { Link } from 'react-router';
import { buttonClass } from '../../components/ui/Button';
import { Badge, PageHeader } from '../../components/ui/Display';
import { Icon } from '../../components/ui/Icon';
import { Async, EmptyState } from '../../components/ui/States';
import { formatDate } from '../../data/dates';
import { portalApi } from '../../data/endpoints';
import { useAsync } from '../../lib/useAsync';
import { KIND_EXPLAINED, portalImagesApi, portalThumbUrl, shareTitle, teethInWords, type PortalShare, type Which } from '../../features/imaging/portalImages';
import { NotLinked, PatientSwitcher, useLinkedPatient } from './PatientPages';

/** Phase 4d: the X-rays and photos a dentist chose to show the patient, each with a note in everyday words. */
export function PatientImagesPage() {
  const me = useAsync(() => portalApi.me(), []);
  const { link, choose } = useLinkedPatient(me.data);
  const shares = useAsync(() => (link ? portalImagesApi.list(link.patientId) : Promise.resolve([])), [link?.patientId]);
  return (
    <>
      <PageHeader
        eyebrow="Shared by your dentist"
        title="My images"
        subtitle="X-rays and photos your dentist chose to show you, with a note about each."
        actions={me.data && <PatientSwitcher me={me.data} value={link?.patientId} onChange={choose} />}
      />
      <Async state={me}>
        {() =>
          !link ? (
            <NotLinked />
          ) : (
            <Async state={shares} rows={3} loadingLabel="Loading your images">
              {(list) =>
                list.length === 0 ? (
                  <EmptyState icon="image" title="No images shared yet" body="When your dentist shares an X-ray or photo with you, it appears here with a note explaining it." />
                ) : (
                  <ul className="portal-images" aria-label={`Images shared with ${link.fullName}`}>
                    {list.map((s) => (
                      <ShareCard key={s.id} share={s} patientId={link.patientId} />
                    ))}
                  </ul>
                )
              }
            </Async>
          )
        }
      </Async>
    </>
  );
}

function Thumb({ share, which, label }: { share: PortalShare; which: Which; label?: string }) {
  const [broken, setBroken] = useState(false);
  const img = which === 'image' ? share.image : share.compare!;
  return (
    <span className={`portal-image__thumb${img.radiograph ? ' is-xray' : ''}`}>
      {img.hasThumb && !broken ? <img src={portalThumbUrl(share.id, which)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <Icon name="image" size={28} />}
      {label && <span className="portal-image__tag">{label}</span>}
    </span>
  );
}

function ShareCard({ share, patientId }: { share: PortalShare; patientId: string }) {
  const title = shareTitle(share.image);
  const teeth = teethInWords(share.image.teeth);
  const to = `/patient/images/${share.id}?patient=${patientId}`;
  return (
    <li className="portal-image">
      <Link to={to} className={`portal-image__preview${share.compare ? ' is-pair' : ''}`} aria-label={`View ${title}, taken ${formatDate(share.image.takenOn)}`} tabIndex={-1}>
        {share.compare && <Thumb share={share} which="compare" label="Before" />}
        <Thumb share={share} which="image" label={share.compare ? 'Now' : undefined} />
      </Link>
      <div className="portal-image__body">
        <div className="portal-image__title">
          <h2>{title}</h2>
          {!share.opened && <Badge tone="sky">New</Badge>}
        </div>
        <p className="portal-image__meta">
          {share.image.kindLabel} · taken {formatDate(share.image.takenOn)}
          {share.compare ? ` · with an earlier one from ${formatDate(share.compare.takenOn)}` : ''}
        </p>
        {teeth && share.image.teeth.length > 1 && <p className="portal-image__meta">Teeth: {teeth}</p>}
        <p className="portal-image__explain">{KIND_EXPLAINED[share.image.kind]?.text}</p>
        <blockquote className="portal-image__note">
          <p>{share.note}</p>
          <footer>
            {share.dentist} · shared {formatDate(share.sharedOn)}
          </footer>
        </blockquote>
        <Link to={to} className={buttonClass('primary', 'sm')}>
          <Icon name="eye" size={16} /> View {share.compare ? 'before and now' : 'image'}
        </Link>
      </div>
    </li>
  );
}
