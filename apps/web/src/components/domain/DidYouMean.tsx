import type { DrugBrief } from '../../data/drugs';
import { writtenName } from '../../features/drugs/drugKind';

/** For a name that the reference does not know but that is near one it has. It is a question: nothing is checked until somebody answers it. */
export function DidYouMean({ typed, similar, onUse }: { typed: string; similar: readonly DrugBrief[]; onUse: (name: string, drug: DrugBrief) => void }) {
  if (!similar.length) return null;
  return (
    <div className="did-you-mean">
      <span>Did you mean</span>
      {similar.map((drug) => (
        <button key={drug.id} type="button" aria-label={`Use ${writtenName(drug)} instead of ${typed}`} onClick={() => onUse(writtenName(drug), drug)}>
          {writtenName(drug)}
        </button>
      ))}
    </div>
  );
}
