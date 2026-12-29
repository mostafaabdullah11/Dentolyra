import type { ReactNode } from 'react';
import { cx } from './Button';
import { ScrollBox } from './ScrollBox';

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** 'primary' is shown as the card title on phones; 'actions' right-aligns; 'time' emphasises. */
  kind?: 'primary' | 'actions' | 'time';
}

/** Semantic table that turns into stacked cards on narrow screens (no horizontal page overflow). */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  empty,
}: {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty: ReactNode;
}) {
  if (!rows.length) return <div style={{ padding: 'var(--sp-4)' }}>{empty}</div>;
  return (
    <ScrollBox label={caption}>
      {/* The roles are written out: on phones the rows are laid out as cards, and some browsers then forget the table. */}
      <table className="table" role="table">
        <caption className="visually-hidden">{caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((c) => (
              <th key={c.key} role="columnheader" scope="col" className={c.kind === 'actions' ? 'cell-actions' : undefined}>
                {c.kind === 'actions' ? <span className="visually-hidden">{c.header}</span> : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={rowKey(row)} role="row">
              {columns.map((c) => (
                <td
                  key={c.key}
                  role="cell"
                  data-label={c.header}
                  className={cx(c.kind === 'primary' && 'cell-primary', c.kind === 'actions' && 'cell-actions', c.kind === 'time' && 'cell-time')}
                >
                  <div className="cell-value">{c.render(row)}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}
