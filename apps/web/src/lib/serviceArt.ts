import braces from '../assets/images/service-braces.webp';
import brush from '../assets/images/service-brush.webp';
import filling from '../assets/images/service-filling.webp';
import implant from '../assets/images/service-implant.webp';
import mirror from '../assets/images/service-mirror.webp';
import rootCanal from '../assets/images/service-root-canal.webp';

/** The picture of a service, from the words of its name; the first match wins ("Root canal consultation" is not a check-up). */
const ART: [RegExp, string][] = [
  [/root canal|endo|pulp/i, rootCanal],
  [/ortho|brace|align/i, braces],
  [/implant|extract|surg|crown|bridge/i, implant],
  [/fill|restor|caries/i, filling],
  [/clean|prevent|hygien|scal|whiten/i, brush],
];
export const serviceArt = (name: string) => ART.find(([words]) => words.test(name))?.[1] ?? mirror;
