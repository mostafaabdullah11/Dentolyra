import { Link } from 'react-router';
import { known } from '../../i18n/text';

/** Where an entry of the record comes from. The date stands in front, unless the source says it ("Visit of 30 Sep 2026, Dr. Omar Ali"). */
export function EntrySource({ date, source, link }: { date: string | null; source: string; link: string | null }) {
  return (
    <>
      {date && !/^Visit of \d/.test(source) && `${known(date)} · `}
      {link ? <Link to={link}>{known(source)}</Link> : known(source)}
    </>
  );
}
