import { Button, cx } from '../../components/ui/Button';
import { Alert } from '../../components/ui/Display';
import { Icon } from '../../components/ui/Icon';
import { itemTitle, measure, TOOL_INFO, type AnnotationContent, type Scale } from './annotations';
import type { DraftTool } from './AnnotationLayer';
import type { AnnotationHistory, AnnotationVersion } from './imagingApi';
import { GAMMA_MAX, GAMMA_MIN, type RendererKind } from './renderer';
import { locale } from '../../i18n/language';

/** A moment (UTC from the server) in the reader's locale. */
const stamp = (iso: string) => new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });

const TOOLS: DraftTool[] = ['length', 'angle', 'boneLevel', 'arrow', 'note', 'calibrate'];

export type SaveState = { step: 'idle' } | { step: 'saving' } | { step: 'error'; message: string } | { step: 'merged'; version: number; author: string };

export function MeasurePanel({
  content,
  scale,
  tool,
  onTool,
  measuring,
  selected,
  onSelect,
  onRemove,
  onTooth,
  onClearCalibration,
  teeth,
  history,
  base,
  dirty,
  save,
  onSave,
  onDiscard,
  viewing,
  onView,
  onRestore,
  canEdit,
}: {
  content: AnnotationContent;
  scale: Scale | null;
  tool: DraftTool;
  onTool: (t: DraftTool) => void;
  measuring: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
  onTooth: (id: string, tooth: number | null) => void;
  onClearCalibration: () => void;
  teeth: number[];
  history: AnnotationHistory | null;
  base: AnnotationVersion | null;
  dirty: boolean;
  save: SaveState;
  onSave: () => void;
  onDiscard: () => void;
  viewing: AnnotationVersion | null;
  onView: (version: number | null) => void;
  onRestore: () => void;
  canEdit: boolean;
}) {
  const readOnly = viewing !== null || !canEdit;
  const older = history?.versions.filter((v) => v.version !== history.latest?.version) ?? [];
  return (
    <div className="measure-panel">
      {canEdit && !viewing && (
        <div className="measure-tools" role="group" aria-label="Measurement tool">
          {TOOLS.map((t) => (
            <button key={t} type="button" className={cx('measure-tool', `measure-tool--${t}`)} aria-pressed={measuring && tool === t} onClick={() => onTool(t)}>
              <ToolGlyph tool={t} />
              <span>{TOOL_INFO[t].label}</span>
            </button>
          ))}
        </div>
      )}

      {viewing && (
        <Alert tone="info" title={`Version ${viewing.version}, read-only`}>
          Saved by {viewing.author} on {stamp(viewing.createdAt)}.
          <div className="row measure-panel__row">
            <Button size="sm" variant="secondary" onClick={() => onView(null)}>
              Back to the newest
            </Button>
            {canEdit && (
              <Button size="sm" variant="ghost" onClick={onRestore}>
                Use this version
              </Button>
            )}
          </div>
        </Alert>
      )}

      <p className={cx('measure-scale', !scale && 'is-uncalibrated')} data-testid="measure-scale">
        {scale ? scale.label : 'Not calibrated: lengths are in pixels. Calibrate on an object of known size (an implant, a file or a ruler) to measure in millimetres.'}
        {content.calibration && !readOnly && (
          <Button size="sm" variant="ghost" onClick={onClearCalibration}>
            Remove calibration
          </Button>
        )}
      </p>

      {content.items.length === 0 ? (
        <p className="muted measure-empty">{readOnly ? 'No measurements in this version.' : 'No measurements yet. Choose a tool, then click on the image.'}</p>
      ) : (
        <ol className="measure-list" aria-label="Measurements and notes">
          {content.items.map((item) => {
            const m = measure(item, scale);
            return (
              <li key={item.id} className={cx('measure-item', selected === item.id && 'is-selected')}>
                <button type="button" className="measure-item__main" onClick={() => onSelect(selected === item.id ? null : item.id)} aria-pressed={selected === item.id}>
                  <ToolGlyph tool={item.type} />
                  <span className="measure-item__text">
                    <strong>{itemTitle(item)}</strong>
                    <span className={cx('measure-item__value', m.uncalibrated && 'is-warn')}>{item.type === 'arrow' || item.type === 'note' ? `“${m.value}”` : m.value}</span>
                    {m.detail && <small>{m.detail}</small>}
                  </span>
                </button>
                {!readOnly && item.type === 'boneLevel' && teeth.length > 1 && (
                  <label className="measure-item__tooth">
                    <span className="visually-hidden">Tooth for this bone level</span>
                    <select className="input input--sm" value={item.tooth ?? ''} onChange={(e) => onTooth(item.id, e.target.value ? Number(e.target.value) : null)}>
                      <option value="">Tooth…</option>
                      {teeth.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!readOnly && (
                  <Button size="sm" variant="ghost" icon={<Icon name="close" size={14} />} aria-label={`Remove ${itemTitle(item).toLowerCase()} ${m.value}`} onClick={() => onRemove(item.id)} />
                )}
              </li>
            );
          })}
        </ol>
      )}

      {canEdit && !viewing && (
        <div className="measure-save" aria-live="polite">
          {save.step === 'error' && <Alert tone="error">{save.message}</Alert>}
          {save.step === 'merged' && (
            <Alert tone="warning" title={`${save.author} saved version ${save.version} while you were working`}>
              Their measurements are shown, with the ones you added on top. Changes you made to existing measurements were not carried over. Check, then save.
            </Alert>
          )}
          <p className="field__hint" data-testid="measure-status">
            {dirty ? 'Changes not saved yet.' : base ? `Saved as version ${base.version} by ${base.author}, ${stamp(base.createdAt)}.` : 'Nothing saved for this image yet.'}
          </p>
          <div className="row measure-panel__row">
            <Button size="sm" onClick={onSave} disabled={!dirty} loading={save.step === 'saving'}>
              {base ? `Save as version ${base.version + 1}` : 'Save measurements'}
            </Button>
            {dirty && (
              <Button size="sm" variant="ghost" onClick={onDiscard}>
                Discard changes
              </Button>
            )}
          </div>
        </div>
      )}

      {older.length > 0 && (
        <details className="measure-versions">
          <summary>Earlier versions ({older.length})</summary>
          <ol>
            {older.map((v) => (
              <li key={v.version}>
                <span>
                  Version {v.version} · {v.author}
                  <small className="field__hint">
                    {stamp(v.createdAt)} · {v.itemCount} item{v.itemCount === 1 ? '' : 's'}
                  </small>
                </span>
                <Button size="sm" variant={viewing?.version === v.version ? 'secondary' : 'ghost'} onClick={() => onView(v.version)} aria-label={`View version ${v.version}`}>
                  View
                </Button>
              </li>
            ))}
          </ol>
        </details>
      )}
      <p className="field__hint">Measurements are drawn over the image and saved separately; the image itself never changes. They support the clinical examination and are not a diagnosis.</p>
    </div>
  );
}

export function AdjustPanel({
  sharpen,
  gamma,
  onSharpen,
  onGamma,
  onReset,
  renderer,
  renderMs,
  colour,
}: {
  sharpen: number;
  gamma: number;
  onSharpen: (v: number) => void;
  onGamma: (v: number) => void;
  onReset: () => void;
  renderer: RendererKind | null;
  renderMs: number | null;
  colour: boolean;
}) {
  return (
    <div className="adjust-panel">
      <label className="adjust-slider">
        <span className="adjust-slider__head">
          <span>Sharpen</span>
          <output>{sharpen === 0 ? 'Off' : `${Math.round(sharpen * 100)}%`}</output>
        </span>
        <input type="range" aria-label="Sharpen" min={0} max={1} step={0.05} value={sharpen} onChange={(e) => onSharpen(Number(e.target.value))} />
        <small className="field__hint">Brings out edges such as margins, canals and the periodontal ligament space. Strong sharpening also brings out noise.</small>
      </label>
      <label className="adjust-slider">
        <span className="adjust-slider__head">
          <span>Gamma</span>
          <output>{gamma.toFixed(2)}</output>
        </span>
        <input type="range" aria-label="Gamma" min={GAMMA_MIN} max={GAMMA_MAX} step={0.05} value={gamma} onChange={(e) => onGamma(Number(e.target.value))} />
        <small className="field__hint">Above 1 lightens the mid-tones{colour ? '' : ' (soft tissue and bone)'}; below 1 darkens them. Black and white stay where the contrast puts them.</small>
      </label>
      <Button size="sm" variant="secondary" onClick={onReset} disabled={sharpen === 0 && gamma === 1}>
        Reset sharpen and gamma
      </Button>
      <p className="field__hint" data-testid="renderer-info">
        {renderer === 'webgl2' ? 'Drawn by the graphics card (WebGL2)' : renderer === 'canvas2d' ? 'Drawn by the processor (Canvas 2D: this browser offers no WebGL2 for this image)' : 'Not drawn yet'}
        {renderMs !== null && renderer ? ` · last change took ${renderMs < 10 ? renderMs.toFixed(1) : Math.round(renderMs)} ms` : ''}
      </p>
      <p className="field__hint">Adjustments change only what you see. The stored image is never altered.</p>
    </div>
  );
}

/** Small glyphs for the measurement tools (drawn here, so they match the marks on the image). */
export function ToolGlyph({ tool }: { tool: DraftTool }) {
  const common = { width: 18, height: 18, viewBox: '0 0 18 18', 'aria-hidden': true, className: 'tool-glyph' } as const;
  switch (tool) {
    case 'length':
      return (
        <svg {...common}>
          <path d="M3 15L15 3M1.5 13.5l3 3M13.5 1.5l3 3" />
        </svg>
      );
    case 'angle':
      return (
        <svg {...common}>
          <path d="M3 15L15 15M3 15L12 3M8 15a5 5 0 0 0-1.6-3.7" />
        </svg>
      );
    case 'boneLevel':
      return (
        <svg {...common}>
          <path d="M9 2v14M5 3h8M6 8h6M7 16h4" />
        </svg>
      );
    case 'arrow':
      return (
        <svg {...common}>
          <path d="M3 4h6M3 4l11 10M14 14l-1-5M14 14l-5-1" />
        </svg>
      );
    case 'note':
      return (
        <svg {...common}>
          <path d="M3 3h12v9H8l-4 3v-3H3z" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M2 12h14M4 12v-3M7 12V7M10 12V9M13 12V7" />
        </svg>
      );
  }
}
