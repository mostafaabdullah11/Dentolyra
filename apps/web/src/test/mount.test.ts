import { describe, expect, it } from 'vitest';
import { buildMount, compareCandidate, compareUrl, imagesOfTooth, inOrder, MOUNT_REGIONS, regionOf } from '../features/imaging/mount';
import { radiograph } from './imageFixture';

const pa = (id: string, teeth: number[], takenOn: string) => radiograph(id, 'periapical', 'Periapical X-ray', takenOn, { teeth });
const bw = (id: string, teeth: number[], takenOn: string) => radiograph(id, 'bitewing', 'Bitewing X-ray', takenOn, { teeth });

describe('placing films in the full-mouth mount', () => {
  it('has seven upper, two bitewing and seven lower regions, patient right on the viewer left', () => {
    expect(MOUNT_REGIONS.filter((r) => r.row === 'upper')).toHaveLength(7);
    expect(MOUNT_REGIONS.filter((r) => r.row === 'bitewing').map((r) => r.side)).toEqual(['right', 'left']);
    expect(MOUNT_REGIONS.filter((r) => r.row === 'lower')).toHaveLength(7);
    expect(MOUNT_REGIONS[0]!.teeth).toContain(18);
    expect(MOUNT_REGIONS[6]!.teeth).toContain(28);
  });

  it('places periapicals by the teeth they show and bitewings by side', () => {
    expect(regionOf({ kind: 'periapical', teeth: [15, 16, 17] })).toBe('ur-molar');
    expect(regionOf({ kind: 'periapical', teeth: [14, 15] })).toBe('ur-premolar');
    expect(regionOf({ kind: 'periapical', teeth: [11, 21, 22] })).toBe('u-incisor');
    expect(regionOf({ kind: 'periapical', teeth: [36, 37] })).toBe('ll-molar');
    expect(regionOf({ kind: 'periapical', teeth: [41, 31] })).toBe('l-incisor');
    expect(regionOf({ kind: 'bitewing', teeth: [14, 15, 16, 17, 44, 45, 46, 47] })).toBe('bw-right');
    expect(regionOf({ kind: 'bitewing', teeth: [24, 25, 26, 34, 35, 36] })).toBe('bw-left');
  });

  it('places a child’s primary teeth where their successors will be', () => {
    expect(regionOf({ kind: 'periapical', teeth: [54, 55] })).toBe('ur-premolar');
    expect(regionOf({ kind: 'bitewing', teeth: [64, 65, 74, 75] })).toBe('bw-left');
    expect(regionOf({ kind: 'periapical', teeth: [81, 71] })).toBe('l-incisor');
  });

  it('leaves out films that are not intra-oral radiographs or have no teeth recorded', () => {
    expect(regionOf({ kind: 'periapical', teeth: [] })).toBeNull();
    expect(regionOf({ kind: 'panoramic', teeth: [16] })).toBeNull();
    expect(regionOf({ kind: 'intraoral-photo', teeth: [16] })).toBeNull();
  });

  const images = [
    pa('pa16-old', [15, 16, 17], '2025-11-20'),
    pa('pa16-new', [15, 16, 17], '2026-11-22'),
    pa('pa36', [35, 36, 37], '2026-11-22'),
    bw('bwr-1', [14, 15, 16, 17, 44, 45, 46, 47], '2026-11-22'),
    bw('bwr-2', [14, 15, 44, 45], '2026-11-22'),
    bw('bwr-3', [16, 17, 46, 47], '2026-11-22'),
    bw('bwl', [24, 25, 26, 34, 35, 36], '2025-11-20'),
    radiograph('pano', 'panoramic', 'Panoramic X-ray', '2025-11-20'),
    pa('no-teeth', [], '2026-11-22'),
    radiograph('photo', 'intraoral-photo', 'Intra-oral photo', '2026-11-22', { teeth: [16], format: 'jpeg', dicom: null }),
    radiograph('report', 'periapical', 'Periapical X-ray', '2026-11-22', { teeth: [26], format: 'pdf', viewable: false }),
  ];
  const region = (m: ReturnType<typeof buildMount>, id: string) => m.regions.find((r) => r.region.id === id)!;

  it('shows the newest film of each region, keeping the earlier ones for comparison', () => {
    const m = buildMount(images, null);
    expect(region(m, 'ur-molar').shown.map((i) => i.id)).toEqual(['pa16-new']);
    expect(region(m, 'ur-molar').all.map((i) => i.id)).toEqual(['pa16-new', 'pa16-old']);
    // Two bitewings of a side side by side at most; the left side's newest is a year older, shown with its own date.
    expect(region(m, 'bw-right').shown).toHaveLength(2);
    expect(region(m, 'bw-left').shown.map((i) => i.id)).toEqual(['bwl']);
    expect(m.panoramic.shown?.id).toBe('pano');
    expect(m.unplaced.map((i) => i.id)).toEqual(['no-teeth']);
    expect(region(m, 'ul-molar').shown).toHaveLength(0); // the PDF report is not a film
    expect(m.dates).toEqual(['2026-11-22', '2025-11-20']);
  });

  it('shows one day as a series', () => {
    const m = buildMount(images, '2025-11-20');
    expect(region(m, 'ur-molar').shown.map((i) => i.id)).toEqual(['pa16-old']);
    expect(region(m, 'll-molar').shown).toHaveLength(0);
    expect(region(m, 'bw-right').shown).toHaveLength(0);
    expect(region(m, 'bw-left').shown.map((i) => i.id)).toEqual(['bwl']);
    expect(m.panoramic.shown?.id).toBe('pano');
  });
});

describe('images of a tooth and what to compare with', () => {
  const old16 = pa('old16', [15, 16, 17], '2025-11-20');
  const new16 = pa('new16', [15, 16, 17], '2026-11-22');
  const bw16 = bw('bw16', [14, 15, 16, 17, 44, 45, 46, 47], '2026-11-22');
  const bwOld = bw('bwOld', [14, 15, 16, 17, 44, 45, 46, 47], '2025-11-20');
  const photo16 = radiograph('photo16', 'intraoral-photo', 'Intra-oral photo', '2026-10-01', { teeth: [16], format: 'jpeg', dicom: null });
  const photo16b = radiograph('photo16b', 'intraoral-photo', 'Intra-oral photo', '2026-11-01', { teeth: [16], format: 'jpeg', dicom: null });
  const pano = radiograph('pano', 'panoramic', 'Panoramic X-ray', '2024-05-01');
  const report = radiograph('report', 'document', 'Document', '2026-11-22', { teeth: [16], format: 'pdf', viewable: false });
  const all = [old16, new16, bw16, bwOld, photo16, photo16b, pano, report];

  it('lists the films of a tooth newest first, panoramics apart, never documents', () => {
    const r = imagesOfTooth(all, 16);
    expect(r.withTooth.map((i) => i.id)).toEqual(['new16', 'bw16', 'photo16b', 'photo16', 'old16', 'bwOld']);
    expect(r.panoramic.map((i) => i.id)).toEqual(['pano']);
    expect(imagesOfTooth(all, 46).withTooth.map((i) => i.id)).toEqual(['bw16', 'bwOld']);
  });

  it('compares a film with the nearest earlier one of the same kind and teeth', () => {
    expect(compareCandidate(new16, all)?.id).toBe('old16');
    expect(compareCandidate(bw16, all)?.id).toBe('bwOld');
    // The oldest film compares with the nearest later one.
    expect(compareCandidate(old16, all)?.id).toBe('new16');
    // Photos compare with photos, never with radiographs.
    expect(compareCandidate(photo16b, all)?.id).toBe('photo16');
  });

  it('offers nothing for documents, or when there is nothing of the same teeth', () => {
    expect(compareCandidate(report, all)).toBeNull();
    expect(compareCandidate(pa('lonely', [41], '2026-01-01'), all)).toBeNull();
    // Without teeth recorded, only films of the same kind are candidates.
    expect(compareCandidate(pano, all)).toBeNull();
    expect(compareCandidate(pano, [...all, radiograph('pano2', 'panoramic', 'Panoramic X-ray', '2026-05-01')])?.id).toBe('pano2');
  });

  it('always orders a pair earlier → later in the comparison address', () => {
    expect(inOrder(new16, old16).map((i) => i.id)).toEqual(['old16', 'new16']);
    expect(inOrder(old16, new16).map((i) => i.id)).toEqual(['old16', 'new16']);
    expect(compareUrl('p1', new16, old16)).toBe('/doctor/patients/p1/images/compare?before=old16&after=new16');
    // Same day: the earlier upload is "before".
    const a = pa('a', [16], '2026-11-22');
    const b = { ...pa('b', [16], '2026-11-22'), uploadedAt: '2026-11-22T11:00:00Z' };
    expect(inOrder(b, a).map((i) => i.id)).toEqual(['a', 'b']);
  });
});
