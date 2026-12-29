import { ScrollBox } from '../../components/ui/ScrollBox';

/** A name and its figures. Up to three columns stay a table on a phone; with more, each row becomes a small card there. */
export function FiguresTable({ caption, head, rows }: { caption: string; head: readonly string[]; rows: string[][] }) {
  if (rows.length === 0) return <p className="muted">Nothing in this period.</p>;
  return (
    <ScrollBox label={caption} className={head.length <= 3 ? 'table-wrap--few' : 'table-wrap--mid'}>
      <table className="table table--figures">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j} data-label={head[j]}>{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}
