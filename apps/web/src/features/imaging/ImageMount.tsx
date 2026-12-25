import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { cx } from '../../components/ui/Button';
import { SelectField } from '../../components/ui/Field';
import { EmptyState } from '../../components/ui/States';
import { formatDate } from '../../data/dates';
import { FormatGlyph } from './ImageLibrary';
import { imageThumbUrl, teethLabel, type PatientImage } from './imagingApi';
import { buildMount, compareUrl, type MountedRegion } from './mount';

/**
 * The full-mouth series as dentists mount it (Phase 4c): upper periapicals, bitewings, lower periapicals, with the
 * patient's right on the viewer's left, and a panoramic band. Built from each radiograph's kind and teeth, so it is
 * never out of step with the record.
 */
export function ImageMount({ images, patientId }: { images: PatientImage[]; patientId: string }) {
  const [date, setDate] = useState<string | null>(null);
  const mount = useMemo(() => buildMount(images, date), [images, date]);
  const placed = mount.regions.reduce((n, r) => n + r.all.length, 0) + mount.panoramic.all.length;
  if (!placed && !mount.unplaced.length)
    return <EmptyState compact bare icon="image" title="No intra-oral X-rays to mount" body="Periapical, bitewing and panoramic X-rays with their teeth recorded are placed here automatically." />;
  const countOn = (d: string) => [...mount.regions.flatMap((r) => r.all), ...mount.panoramic.all].filter((i) => i.takenOn === d).length;
  const filled = mount.regions.filter((r) => r.shown.length).length;
  const row = (name: 'upper' | 'bitewing' | 'lower') => mount.regions.filter((r) => r.region.row === name);
  return (
    <div className="mount" data-testid="image-mount">
      <div className="mount__head">
        <SelectField
          label="Series"
          value={date ?? ''}
          onChange={(e) => setDate(e.target.value || null)}
          options={[{ value: '', label: 'Newest of each region' }, ...mount.dates.map((d) => ({ value: d, label: `Taken ${formatDate(d)} (${countOn(d)})` }))]}
        />
        <p className="muted mount__summary">
          {filled} of {mount.regions.length} regions{mount.panoramic.shown ? ' and a panoramic' : ''}
          {date === null ? ' · each film shows its own date' : ` · ${formatDate(date)} only`}
        </p>
      </div>
      <div className="mount__scroll">
        <div className="mount__board" role="group" aria-label="Full-mouth series, mounted as if facing the patient">
          <div className="mount__sides" aria-hidden="true">
            <span>Patient’s right</span>
            <span>Patient’s left</span>
          </div>
          {mount.panoramic.all.length > 0 && (
            <div className="mount__pano">
              <MountFilm image={mount.panoramic.shown} label="Panoramic" all={mount.panoramic.all} patientId={patientId} showDate={date === null} wide />
            </div>
          )}
          <div className="mount__row mount__row--upper">
            {row('upper').map((r) => (
              <MountSlot key={r.region.id} slot={r} patientId={patientId} showDate={date === null} />
            ))}
          </div>
          <div className="mount__row mount__row--bitewing">
            {row('bitewing').map((r) => (
              <MountSlot key={r.region.id} slot={r} patientId={patientId} showDate={date === null} />
            ))}
          </div>
          <div className="mount__row mount__row--lower">
            {row('lower').map((r) => (
              <MountSlot key={r.region.id} slot={r} patientId={patientId} showDate={date === null} />
            ))}
          </div>
        </div>
      </div>
      {mount.unplaced.length > 0 && (
        <p className="field__hint" data-testid="mount-unplaced">
          Not placed: {mount.unplaced.length} X-ray{mount.unplaced.length === 1 ? '' : 's'} without teeth recorded (
          {mount.unplaced.map((i, n) => (
            <span key={i.id}>
              {n > 0 && ', '}
              <Link to={`images/${i.id}`}>
                {i.kindLabel} of {formatDate(i.takenOn)}
              </Link>
            </span>
          ))}
          ). Add the teeth with “Correct details” in the list and the film moves into place.
        </p>
      )}
    </div>
  );
}

function MountSlot({ slot, patientId, showDate }: { slot: MountedRegion; patientId: string; showDate: boolean }) {
  const { region, shown, all } = slot;
  return (
    <figure className={cx('mount__slot', `mount__slot--${region.id}`, !shown.length && 'is-empty', region.row === 'bitewing' && 'is-bitewing')} aria-label={region.label}>
      <div className="mount__films">
        {shown.length ? (
          shown.map((img) => <MountFilm key={img.id} image={img} label={region.label} all={all} patientId={patientId} showDate={showDate} />)
        ) : (
          <span className="mount__none">No film</span>
        )}
      </div>
      <figcaption>{region.row === 'bitewing' ? region.label : region.teeth.join(' ')}</figcaption>
    </figure>
  );
}

function MountFilm({ image, label, all, patientId, showDate, wide = false }: { image: PatientImage | null; label: string; all: PatientImage[]; patientId: string; showDate: boolean; wide?: boolean }) {
  const [broken, setBroken] = useState(false);
  if (!image) return <span className="mount__none">No panoramic on this date</span>;
  // The films of this region before this one: the newest of them is the natural comparison.
  const earlier = all.filter((i) => i.id !== image.id && (i.takenOn < image.takenOn || (i.takenOn === image.takenOn && i.uploadedAt < image.uploadedAt)));
  const teeth = teethLabel(image.teeth);
  return (
    <div className={cx('mount__film', wide && 'is-wide')}>
      <Link to={`images/${image.id}`} className="mount__thumb" aria-label={`Open ${image.kindLabel}${teeth ? `, teeth ${teeth}` : ''}, ${formatDate(image.takenOn)}${image.hasThumb && !broken ? '' : `, ${image.format.toUpperCase()}`}`} title={`${label} · ${formatDate(image.takenOn)}`}>
        {image.hasThumb && !broken ? <img src={imageThumbUrl(image.id)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <FormatGlyph format={image.format} />}
      </Link>
      {(showDate || earlier.length > 0) && (
        <span className="mount__meta">
          {showDate && <span>{formatDate(image.takenOn)}</span>}
          {earlier.length > 0 && (
            <Link to={compareUrl(patientId, earlier[0]!, image)} aria-label={`Compare ${image.kindLabel} of ${formatDate(image.takenOn)} with ${formatDate(earlier[0]!.takenOn)}`}>
              {earlier.length} earlier · compare
            </Link>
          )}
        </span>
      )}
    </div>
  );
}
