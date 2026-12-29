// The one Node built-in the tests use (to read the seeded radiographs from disk). The project does not install
// @types/node; this narrow declaration matches Node's real signature for the call that is made.
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
}
// The build's own text tools (apps/web/i18n), used by the translation test.
declare module '*/list.mjs' {
  export function collect(root: string): { keys: Map<string, string[]>; missed: { value: string; line: number; file: string }[] };
}
declare module '*/server.mjs' {
  export function serverTexts(): Map<string, string>;
  export function auditActions(): Set<string>;
}
