import { useId, useMemo, useState } from 'react';
import type { ShipmentTransitions } from '@orderbridge/contracts';
import { Panel } from '../../components/ui';
import { t } from '../../i18n';
import {
  FLOW_COLUMNS,
  flowOf,
  type FlowLink,
  type useShipmentTransitions,
  type WindowDays,
} from './aggregates';
import type { MapStage } from './model';
import { STAGE_LABEL } from './OperationsNetwork';
import { ModuleBody } from './parts';

/**
 * Status flow (DESIGN_SYSTEM §11): a Sankey of the status changes the server recorded and applied in
 * the window, grouped by delivery stage. Ribbon width = number of changes. A change back along the
 * journey (a new attempt after a failed delivery) is a dashed arc under the stages. Every number is
 * in the table (always shown on phones, where the chart is not drawn).
 */
const W = 1000;
const H = 330;
/** Smallest drawing height, and the room left under the lowest mark for hanging labels. */
const MIN_H = 180;
const LABEL_ROOM = 30;
const NODE_W = 14;
const PAD_X = 8;
const TOP = 34;
const ROW1_TOP = 210;
const GAP = 26;
const COLS = 6;

const colX = (col: number) => PAD_X + (col * (W - 2 * PAD_X - NODE_W)) / (COLS - 1);

type Meaning = 'path' | 'done' | 'off' | 'idle';
const MEANING: Record<MapStage, Meaning> = {
  prep: 'idle',
  picked: 'path',
  transit: 'path',
  out: 'path',
  delivered: 'done',
  failed: 'off',
  returning: 'off',
  stopped: 'idle',
};
const colourOf = (m: Meaning) => `var(--color-flow-${m})`;

interface NodeBox {
  stage: MapStage;
  x: number;
  y: number;
  h: number;
  value: number;
}

function layout(links: FlowLink[]) {
  const inOut = new Map<MapStage, { in: number; out: number }>();
  for (const l of links) {
    const a = inOut.get(l.from) ?? { in: 0, out: 0 };
    a.out += l.count;
    inOut.set(l.from, a);
    const b = inOut.get(l.to) ?? { in: 0, out: 0 };
    b.in += l.count;
    inOut.set(l.to, b);
  }
  const value = (s: MapStage) => Math.max(inOut.get(s)?.in ?? 0, inOut.get(s)?.out ?? 0);
  const stages = [...inOut.keys()];
  // Height scale: the busiest column (both rows) fits the drawing height.
  const colSum = new Map<number, number>();
  for (const s of stages) {
    const c = FLOW_COLUMNS[s].col;
    colSum.set(c, (colSum.get(c) ?? 0) + value(s));
  }
  const k = (H - TOP - GAP - 20) / Math.max(1, ...colSum.values());
  const nodes = new Map<MapStage, NodeBox>();
  for (const s of stages) {
    const { col, row } = FLOW_COLUMNS[s];
    const h = Math.max(4, value(s) * k);
    let y = TOP;
    if (row === 1) {
      const above = stages.find((o) => FLOW_COLUMNS[o].col === col && FLOW_COLUMNS[o].row === 0);
      y = above ? Math.max(ROW1_TOP, TOP + value(above) * k + GAP) : ROW1_TOP;
      y = Math.min(y, H - h - 6);
    }
    nodes.set(s, { stage: s, x: colX(col), y, h, value: value(s) });
  }
  // Ribbon offsets: outgoing ordered by target y, incoming by source y.
  const outOff = new Map<MapStage, number>();
  const inOff = new Map<MapStage, number>();
  const forward = links.filter((l) => !l.backward);
  const ordered = [...forward].sort(
    (a, b) =>
      nodes.get(a.to)!.y - nodes.get(b.to)!.y || nodes.get(a.from)!.y - nodes.get(b.from)!.y,
  );
  const ribbons = ordered.map((l) => {
    const a = nodes.get(l.from)!;
    const b = nodes.get(l.to)!;
    const w = l.count * k;
    const sy = a.y + (outOff.get(l.from) ?? 0);
    const ty = b.y + (inOff.get(l.to) ?? 0);
    outOff.set(l.from, (outOff.get(l.from) ?? 0) + w);
    inOff.set(l.to, (inOff.get(l.to) ?? 0) + w);
    const x0 = a.x + NODE_W;
    const x1 = b.x;
    const mx = (x0 + x1) / 2;
    const d = `M${x0},${sy} C${mx},${sy} ${mx},${ty} ${x1},${ty} L${x1},${ty + w} C${mx},${ty + w} ${mx},${sy + w} ${x0},${sy + w} Z`;
    return { link: l, d };
  });
  const arcs = links
    .filter((l) => l.backward)
    .map((l) => {
      const a = nodes.get(l.from)!;
      const b = nodes.get(l.to)!;
      const x0 = a.x + NODE_W / 2;
      const x1 = b.x + NODE_W / 2;
      const y0 = a.y + a.h;
      const y1 = b.y + b.h;
      const dip = Math.min(H - 4, Math.max(y0, y1) + 46);
      return {
        link: l,
        ys: [y0, y1],
        d: `M${x0},${y0} C${x0},${dip} ${x1},${dip} ${x1},${y1}`,
        w: Math.max(2, Math.min(10, l.count * k * 0.5)),
      };
    });
  // Drawing height: down to the lowest mark, so a small window leaves no empty band under the
  // flow. The last column's labels hang under their nodes and need room; a return arc's lowest
  // point is three quarters of the way to its control points (cubic Bézier, both at the dip).
  const bottom = Math.max(
    0,
    ...[...nodes.values()].map(
      (n) => n.y + n.h + (FLOW_COLUMNS[n.stage].col === COLS - 1 ? LABEL_ROOM : 0),
    ),
    ...arcs.map((a) => {
      const low = Math.max(...a.ys);
      return low + 0.75 * (Math.min(H - 4, low + 46) - low) + a.w / 2;
    }),
  );
  const height = Math.min(H, Math.max(MIN_H, Math.ceil(bottom + 8)));
  return { nodes: [...nodes.values()], ribbons, arcs, height };
}

export function StatusFlow({
  query,
  days,
}: {
  query: ReturnType<typeof useShipmentTransitions>;
  days: WindowDays;
}) {
  const titleId = useId();
  return (
    <Panel title={t('sg.flow.title')} titleId={titleId} subtitle={t('sg.flow.sub', { days })}>
      <ModuleBody query={query} rows={6}>
        {(data) => <FlowBody data={data} />}
      </ModuleBody>
    </Panel>
  );
}

function FlowBody({ data }: { data: ShipmentTransitions }) {
  const [carrier, setCarrier] = useState<string>('all');
  const [hover, setHover] = useState<FlowLink | null>(null);
  const carrierId = useId();
  const flow = useMemo(() => flowOf(data, carrier), [data, carrier]);
  const drawn = useMemo(() => layout(flow.links), [flow]);
  const name = (s: MapStage) => t(STAGE_LABEL[s]);
  const tip = (l: FlowLink) =>
    t('sg.flow.tip', { from: name(l.from), to: name(l.to), count: l.count });

  const table = (
    <table className="w-full border-collapse text-label">
      <caption className="sr-only">{t('sg.flow.table')}</caption>
      <thead>
        <tr className="border-b border-border-divider text-text-muted">
          <th scope="col" className="py-2 pe-3 text-start font-medium">
            {t('sg.flow.from')}
          </th>
          <th scope="col" className="py-2 pe-3 text-start font-medium">
            {t('sg.flow.to')}
          </th>
          <th scope="col" className="py-2 text-end font-medium">
            {t('sg.flow.count')}
          </th>
        </tr>
      </thead>
      <tbody>
        {flow.links.map((l) => (
          <tr key={`${l.from}>${l.to}`} className="border-b border-border-divider/70 last:border-0">
            <td className="py-1.5 pe-3">{name(l.from)}</td>
            <td className="py-1.5 pe-3">
              {name(l.to)}
              {l.backward ? <span className="text-text-muted"> ({t('sg.flow.back')})</span> : null}
            </td>
            <td className="tabular py-1.5 text-end font-semibold">{l.count}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label text-text-muted">
          <span className="tabular font-semibold text-text">{flow.total}</span>{' '}
          {flow.total === 1 ? t('sg.flow.unitOne') : t('sg.flow.unit')}
        </p>
        {data.carriers.length > 1 ? (
          <label htmlFor={carrierId} className="flex items-center gap-2 text-label text-text-muted">
            {t('sg.flow.carrier')}
            <select
              id={carrierId}
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
              className="min-h-9 rounded-control border border-border-control bg-surface px-2 text-label text-text pointer-coarse:min-h-11"
            >
              <option value="all">{t('sg.deck.allCarriers')}</option>
              {data.carriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {flow.links.length === 0 ? (
        <p className="py-4 text-text-muted">{t('sg.flow.empty')}</p>
      ) : (
        <>
          <div
            className="relative hidden sm:block"
            style={{ aspectRatio: `${W} / ${drawn.height}` }}
          >
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${W} ${drawn.height}`}
              className="absolute inset-0 size-full rtl:-scale-x-100"
            >
              {drawn.ribbons.map(({ link, d }) => (
                <path
                  key={`${link.from}>${link.to}`}
                  d={d}
                  fill={colourOf(MEANING[link.to])}
                  fillOpacity={hover === null ? 0.38 : hover === link ? 0.7 : 0.14}
                  onMouseEnter={() => setHover(link)}
                  onMouseLeave={() => setHover(null)}
                />
              ))}
              {drawn.arcs.map(({ link, d, w }) => (
                <path
                  key={`${link.from}>${link.to}`}
                  d={d}
                  fill="none"
                  stroke={colourOf('off')}
                  strokeWidth={w}
                  strokeDasharray="7 6"
                  strokeOpacity={hover === null || hover === link ? 0.85 : 0.25}
                  onMouseEnter={() => setHover(link)}
                  onMouseLeave={() => setHover(null)}
                />
              ))}
              {drawn.nodes.map((n) => (
                <rect
                  key={n.stage}
                  x={n.x}
                  y={n.y}
                  width={NODE_W}
                  height={n.h}
                  rx={3}
                  fill={colourOf(MEANING[n.stage])}
                />
              ))}
            </svg>
            {drawn.nodes.map((n) => {
              // The last column's label hangs under its node, end-aligned, so it never runs into
              // the label of the column before it.
              const last = FLOW_COLUMNS[n.stage].col === COLS - 1;
              return (
                <span
                  key={n.stage}
                  aria-hidden="true"
                  className={`pointer-events-none absolute text-helper leading-tight text-text ${
                    last ? 'pt-1' : '-translate-y-full pb-1'
                  }`}
                  style={{
                    insetInlineStart: last ? undefined : `${(n.x / W) * 100}%`,
                    insetInlineEnd: last ? `${((W - n.x - NODE_W) / W) * 100}%` : undefined,
                    top: `${((last ? n.y + n.h : n.y) / drawn.height) * 100}%`,
                  }}
                >
                  <span className="font-medium">{name(n.stage)}</span>{' '}
                  <span className="tabular text-text-muted">{n.value}</span>
                </span>
              );
            })}
          </div>
          <p aria-hidden="true" className="hidden min-h-5 text-label text-text sm:block">
            {hover ? tip(hover) : null}
          </p>
          <ul
            aria-label={t('sg.flow.legend')}
            className="flex flex-wrap gap-x-4 gap-y-1 text-helper text-text-muted"
          >
            {(
              [
                ['path', 'sg.flow.legend.path'],
                ['done', 'sg.flow.legend.done'],
                ['off', 'sg.flow.legend.off'],
              ] as const
            ).map(([m, key]) => (
              <li key={m} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="size-3 rounded-[3px]"
                  style={{ background: colourOf(m) }}
                />
                {t(key)}
              </li>
            ))}
            {drawn.arcs.length > 0 ? (
              <li className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-6 border-t-2 border-dashed"
                  style={{ borderColor: colourOf('off') }}
                />
                {t('sg.flow.legend.back')}
              </li>
            ) : null}
          </ul>
          <div className="sm:hidden">{table}</div>
          <details className="hidden rounded-control border border-border-divider sm:block">
            <summary className="flex min-h-10 cursor-pointer items-center px-3 text-label font-medium text-text">
              {t('sg.flow.table')}
            </summary>
            <div className="border-t border-border-divider px-3 pb-2">{table}</div>
          </details>
          {flow.withinStage > 0 ? (
            <p className="text-helper text-text-muted">
              {t('sg.flow.within', { count: flow.withinStage })}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
