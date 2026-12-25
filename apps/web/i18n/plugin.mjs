import { translate } from './extract.mjs';

/** Vite plugin: every text written in src/ goes through the dictionary. */
export function interfaceTexts() {
  return {
    name: 'interface-texts',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!/[\\/]src[\\/].*\.tsx?$/.test(file) || /[\\/]src[\\/](test|i18n)[\\/]/.test(file) || file.endsWith('.d.ts') || id.includes('?raw')) return null;
      const r = translate(code, file);
      return r.changed ? { code: r.s.toString(), map: r.s.generateMap({ source: file, includeContent: true, hires: true }) } : null;
    },
  };
}
