import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { governorateLabel, type GeoRegion, type GovernorateCode } from '@orderbridge/contracts';
import { t } from '../../../i18n';
import { EGYPT_GOVERNORATES, EGYPT_VIEWBOX, type GovernorateShape } from './egypt-governorates';

/**
 * Egypt by governorate (final signature). A choropleth of one counted metric per governorate
 * (shipments, delivered share or shipments with open issues, chosen by the deck). Every value is
 * also in the ranked list and the table beside the map, so the map itself is decorative for
 * assistive technology (`aria-hidden`) and the list is the keyboard path. Nothing on it is a
 * position: no parcels, routes or live movement.
 *
 * Lazy chunk: the boundary paths (28 KiB) load only when the map view is shown.
 */

export interface MapCell {
  /** CSS colour (a `var(--color-…)` step of the active ramp, or the empty fill). */
  fill: string;
  /** Text drawn on the shape (the exact value), or null to draw nothing. */
  label: string | null;
  /** The fill is one of the two lightest steps: dark ink reads better on it. */
  light: boolean;
  /** Not in the selected area: drawn dimmed. */
  dimmed: boolean;
}

/**
 * The Nile Delta, Cairo and the canal zone, magnified (viewBox units of EGYPT_VIEWBOX). Chosen to
 * hold the label points of Alexandria, Beheira, Kafr El Sheikh, Gharbia, Monufia, Dakahlia, Damietta,
 * Port Said, Sharqia, Ismailia, Qalyubia and Cairo.
 */
const INSET = { x: 392, y: 2, width: 250, height: 175 } as const;
/** Stroke widths in the inset are divided by its magnification so borders look the same. */
const INSET_SCALE = 3;
const inInset = (s: GovernorateShape) =>
  s.x >= INSET.x && s.x <= INSET.x + INSET.width && s.y >= INSET.y && s.y <= INSET.y + INSET.height;

export default function EgyptMap({
  cellOf,
  tipOf,
  selected,
  onSelect,
  below,
  beside,
}: {
  cellOf: (code: GovernorateCode) => MapCell;
  /** Hover card lines for a governorate (exact numbers, already worded). */
  tipOf: (code: GovernorateCode) => string[];
  selected: GeoRegion | 'all';
  onSelect: (region: GovernorateCode) => void;
  /** Under the national map (its legend and attribution). */
  below?: ReactNode;
  /** Under the Nile Delta inset, in the second column from @2xl (ranking, breakdown). */
  beside?: ReactNode;
}) {
  const [hover, setHover] = useState<{
    code: GovernorateCode;
    x: number;
    y: number;
    flip: boolean;
  } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const track = (code: GovernorateCode) => (event: MouseEvent) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    // Keep the card inside the map box: flip it to the left of the pointer near the end edge.
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    setHover({ code, x, y, flip: x > rect.width - 220 });
  };

  const shapes = (scale: number) =>
    EGYPT_GOVERNORATES.map((shape) => {
      const isSelected = selected === shape.code;
      const cell = cellOf(shape.code);
      return (
        <path
          key={shape.code}
          d={shape.d}
          fill={cell.fill}
          fillOpacity={cell.dimmed && !isSelected ? 0.35 : 1}
          stroke={isSelected ? 'var(--color-deck-accent-strong)' : 'var(--color-deck)'}
          strokeWidth={(isSelected ? 3 : 1.1) / scale}
          strokeLinejoin="round"
          className="cursor-pointer transition-[fill-opacity] duration-150 hover:brightness-125"
          onClick={() => onSelect(shape.code)}
          onMouseMove={track(shape.code)}
          onMouseLeave={() => setHover(null)}
        />
      );
    });

  /** Value labels as HTML over the map, so they keep a readable size at every width. */
  const labels = (
    list: readonly GovernorateShape[],
    view: { x: number; y: number; width: number; height: number },
  ) =>
    list.map((shape) => {
      const cell = cellOf(shape.code);
      if (cell.label === null || cell.dimmed) return null;
      const ink = cell.light
        ? 'text-deck'
        : 'text-text [text-shadow:0_0_3px_var(--color-deck),0_0_2px_var(--color-deck)]';
      return (
        <span
          key={shape.code}
          aria-hidden="true"
          className={`tabular pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-helper font-semibold ${ink}`}
          style={{
            left: `${((shape.x - view.x) / view.width) * 100}%`,
            top: `${((shape.y - view.y) / view.height) * 100}%`,
          }}
        >
          {cell.label}
        </span>
      );
    });

  return (
    <div
      ref={box}
      className="relative grid grid-cols-1 gap-x-5 gap-y-4 @2xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="relative">
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${EGYPT_VIEWBOX.width} ${EGYPT_VIEWBOX.height}`}
            className="block h-auto w-full"
          >
            {shapes(1)}
            <rect
              x={INSET.x}
              y={INSET.y}
              width={INSET.width}
              height={INSET.height}
              fill="none"
              stroke="var(--color-deck-control)"
              strokeWidth="1.5"
              strokeDasharray="5 5"
              className="pointer-events-none"
            />
          </svg>
          {labels(
            EGYPT_GOVERNORATES.filter((s) => !inInset(s)),
            { x: 0, y: 0, ...EGYPT_VIEWBOX },
          )}
        </div>
        {below}
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <figure className="m-0 flex flex-col gap-1.5">
          <div className="relative overflow-hidden rounded-control border border-deck-line bg-deck-sunken">
            <svg
              aria-hidden="true"
              viewBox={`${INSET.x} ${INSET.y} ${INSET.width} ${INSET.height}`}
              className="block h-auto w-full"
            >
              {shapes(INSET_SCALE)}
            </svg>
            {labels(EGYPT_GOVERNORATES.filter(inInset), INSET)}
          </div>
          <figcaption className="text-helper text-text-muted">{t('sg.map.inset')}</figcaption>
        </figure>
        {beside}
      </div>
      {hover ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-10 w-max max-w-56 rounded-control border border-deck-line bg-deck-raised px-3 py-2 text-helper shadow-raised"
          style={{
            left: hover.flip ? hover.x - 12 : hover.x + 14,
            top: hover.y + 14,
            transform: hover.flip ? 'translateX(-100%)' : undefined,
          }}
        >
          <p className="font-semibold text-text">{governorateLabel(hover.code)}</p>
          {tipOf(hover.code).map((line) => (
            <p key={line} className="tabular text-text-muted">
              {line}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
