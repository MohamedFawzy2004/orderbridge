import { useRef, useState, type MouseEvent } from 'react';
import { governorateLabel, type GeoRegion, type GovernorateCode } from '@orderbridge/contracts';
import { t } from '../../../i18n';
import { stepOf, type RegionTotal } from '../aggregates';
import { EGYPT_GOVERNORATES, EGYPT_VIEWBOX, type GovernorateShape } from './egypt-governorates';

/**
 * Egypt by governorate (signature redesign). A choropleth of counted shipments: the colour step is
 * the count against the largest one shown, and every count is also in the ranked list beside the
 * map, so the map itself is decorative for assistive technology (`aria-hidden`) and the list is the
 * keyboard path. Nothing on it is a position: no parcels, routes or live movement.
 *
 * Lazy chunk: the boundary paths (28 KiB) load only when the map view is shown.
 */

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

const fillOf = (value: number, max: number) => {
  const step = stepOf(value, max);
  return step === 0 ? 'var(--color-deck-empty)' : `var(--color-geo-${step})`;
};

export default function EgyptMap({
  totals,
  max,
  selected,
  onSelect,
}: {
  totals: ReadonlyMap<GeoRegion, RegionTotal>;
  max: number;
  selected: GeoRegion | 'all';
  onSelect: (region: GovernorateCode) => void;
}) {
  const [hover, setHover] = useState<{ code: GovernorateCode; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const count = (code: GovernorateCode) => totals.get(code)?.shipments ?? 0;

  const track = (code: GovernorateCode) => (event: MouseEvent) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    setHover({ code, x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  const shapes = (scale: number) =>
    EGYPT_GOVERNORATES.map((shape) => {
      const isSelected = selected === shape.code;
      return (
        <path
          key={shape.code}
          d={shape.d}
          fill={fillOf(count(shape.code), max)}
          stroke={isSelected ? 'var(--color-deck-accent-strong)' : 'var(--color-deck)'}
          strokeWidth={(isSelected ? 3 : 1.1) / scale}
          strokeLinejoin="round"
          className="cursor-pointer"
          onClick={() => onSelect(shape.code)}
          onMouseMove={track(shape.code)}
          onMouseLeave={() => setHover(null)}
        />
      );
    });

  /** Count labels as HTML over the map, so they keep a readable size at every width. */
  const labels = (
    list: readonly GovernorateShape[],
    view: { x: number; y: number; width: number; height: number },
  ) =>
    list.map((shape) => {
      const value = count(shape.code);
      if (value === 0) return null;
      // The two lightest steps take dark ink; the others light ink with a dark halo.
      const ink =
        stepOf(value, max) >= 4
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
          {value}
        </span>
      );
    });

  const hovered = hover ? totals.get(hover.code) : undefined;

  return (
    <div
      ref={box}
      className="relative grid grid-cols-1 gap-3 @2xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"
    >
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
      {hover ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-10 rounded-control border border-deck-line bg-deck-raised px-2.5 py-1.5 text-helper shadow-raised"
          style={{ left: hover.x + 12, top: hover.y + 12 }}
        >
          <p className="font-semibold text-text">{governorateLabel(hover.code)}</p>
          <p className="tabular text-text-muted">
            {t('sg.map.tip', {
              count: hovered?.shipments ?? 0,
              issues: hovered?.withIssues ?? 0,
            })}
          </p>
        </div>
      ) : null}
    </div>
  );
}
