import type { LabelQuote } from '../../data/drugs';
import { known } from '../../i18n/text';
import { Icon } from '../ui/Icon';

/**
 * What stands behind a medicine check, closed until somebody wants to read it: the words of the official label, always in
 * English as published, and the French interaction guide in short, in the language of the screen.
 */
export function LabelQuotes({ quotes }: { quotes: LabelQuote[] }) {
  if (!quotes.length) return null;
  const labels = quotes.filter((x) => x.label).length;
  return (
    <details className="label-quotes">
      <summary>{labels === quotes.length ? 'What the label says' : labels ? 'What the official sources say' : 'What the French guide says'}</summary>
      {quotes.map((x) => (
        <figure key={x.label + x.quote}>
          {x.label ? (
            <blockquote lang="en" dir="ltr">
              {x.quote}
            </blockquote>
          ) : (
            <p>{known(x.quote)}</p>
          )}
          <figcaption>
            <a className="link-out" href={x.url} target="_blank" rel="noreferrer">
              {x.label ? `Label of ${x.label}` : 'In short, from the French interaction guide (ANSM, 2023)'} <Icon name="referral" size={13} />
            </a>
          </figcaption>
        </figure>
      ))}
    </details>
  );
}
