import type { Layer, LayerKind } from './sectionGeometry';

/**
 * Anatomical colours of the cross-section, shared by the SVG diagram and the 3D cut-away so both match exactly.
 * These are illustration colours, not a data encoding: every region that matters is also labelled in text.
 * Restorations take the chart's restoration blue as their outline, planned work the chart's planned orange.
 */
export const LAYER_COLOR: Record<LayerKind, string> = {
  bone: '#eadfc8',
  lesion: '#a8574f',
  socket: '#8e2f3a',
  follicle: '#f2d9dc',
  gum: '#e9a0a8',
  pocket: '#6e2a3a',
  pdl: '#c97a86',
  enamel: '#f8f4ec',
  dentin: '#efdcb4',
  pulp: '#e2848b',
  inflamedPulp: '#c4392f',
  cleanedCanal: '#fbf7f0',
  rootFilling: '#e07b39',
  core: '#d3dce6',
  decalcified: '#d9bf8c',
  caries: '#5d3b22',
  cavity: '#ffffff',
  filling: '#f1e8d2',
  sealant: '#e3eefb',
  crown: '#eef3fb',
  coping: '#8f98a0',
  veneer: '#f2f6fc',
  implant: '#9aa3ab',
  worn: '#ffffff',
  crack: '#5b2a1f',
};

export const MATERIAL_COLOR: Record<string, string> = {
  Composite: '#f1e8d2',
  Amalgam: '#8e969d',
  'Glass ionomer': '#ece4c8',
  Temporary: '#f4f4f2',
  Zirconia: '#eef3fb',
  'Lithium disilicate': '#f1f4fa',
  Ceramic: '#eef3fb',
  'Metal-ceramic': '#eef3fb',
  'Full metal': '#cfa850',
};

export const RESTORATION_INK = '#3f73c0';
export const PLANNED_INK = '#e8891a';

const MATERIAL_KINDS = new Set<LayerKind>(['filling', 'crown', 'veneer']);

export function layerFill(l: Pick<Layer, 'kind' | 'material'>) {
  if (l.material && MATERIAL_KINDS.has(l.kind)) return MATERIAL_COLOR[l.material] ?? LAYER_COLOR[l.kind];
  return LAYER_COLOR[l.kind];
}
