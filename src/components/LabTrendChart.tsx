import { LAB_STATUS_COLORS } from '@/lib/catalog';
import { classifyLabResult, type LabTrendSummary } from '@/lib/lab-classifier';

interface LabTrendChartProps {
  trend: LabTrendSummary;
}

export function LabTrendChart({ trend }: LabTrendChartProps) {
  const width = 620;
  const height = 220;
  const padLeft = 52;
  const padRight = 28;
  const padTop = 24;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const { points, latest } = trend;
  const values = points.map((p) => p.value);
  const candidates = [...values];
  if (latest.refLow !== null) candidates.push(latest.refLow);
  if (latest.refHigh !== null) candidates.push(latest.refHigh);

  const rawMin = Math.min(...candidates);
  const rawMax = Math.max(...candidates);
  const span = Math.max(rawMax - rawMin, Math.abs(rawMax) * 0.2, 1);
  const minY = Math.max(0, rawMin - span * 0.18);
  const maxY = rawMax + span * 0.22;

  const mapX = (index: number) => {
    if (points.length <= 1) return padLeft + plotW / 2;
    return padLeft + (index / (points.length - 1)) * plotW;
  };

  const mapY = (val: number) => {
    const ratio = (val - minY) / Math.max(maxY - minY, 0.0001);
    return padTop + plotH - ratio * plotH;
  };

  const refBandLow = latest.refLow ?? minY;
  const refBandHigh = latest.refHigh ?? maxY;
  const bandTopY = mapY(Math.min(maxY, refBandHigh));
  const bandBottomY = mapY(Math.max(minY, refBandLow));
  const bandHeight = Math.max(0, bandBottomY - bandTopY);

  const polylinePoints = points
    .map((pt, idx) => `${mapX(idx).toFixed(1)},${mapY(pt.value).toFixed(1)}`)
    .join(' ');

  const yTicks = [0, 0.5, 1].map((t) => {
    const v = minY + (maxY - minY) * t;
    return {
      value: Number(v.toFixed(v < 10 ? 1 : 0)),
      y: mapY(v),
    };
  });

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${trend.testName} longitudinal trend chart`}
        className="h-auto w-full min-w-[340px]"
      >
        {/* Reference range shaded zone */}
        {(latest.refLow !== null || latest.refHigh !== null) && bandHeight > 0 && (
          <rect
            x={padLeft}
            y={bandTopY}
            width={plotW}
            height={bandHeight}
            rx={4}
            fill="#2f855a"
            fillOpacity={0.11}
          />
        )}

        {/* Horizontal gridlines */}
        {yTicks.map((tick, i) => (
          <g key={i}>
            <line
              x1={padLeft}
              y1={tick.y}
              x2={width - padRight}
              y2={tick.y}
              stroke="var(--mk-border)"
              strokeWidth={1}
            />
            <text
              x={padLeft - 10}
              y={tick.y + 4}
              textAnchor="end"
              fontSize={11}
              fill="var(--mk-text-muted)"
            >
              {tick.value}
            </text>
          </g>
        ))}

        {/* Reference upper/lower dashed lines */}
        {latest.refHigh !== null && (
          <g>
            <line
              x1={padLeft}
              y1={mapY(latest.refHigh)}
              x2={width - padRight}
              y2={mapY(latest.refHigh)}
              stroke="#2f855a"
              strokeDasharray="4 4"
              strokeWidth={1.25}
              strokeOpacity={0.7}
            />
            <text
              x={width - padRight}
              y={mapY(latest.refHigh) - 5}
              textAnchor="end"
              fontSize={10}
              fontWeight={600}
              fill="#2f855a"
            >
              Upper ref: {latest.refHigh}
            </text>
          </g>
        )}

        {latest.refLow !== null && latest.refLow > 0 && (
          <g>
            <line
              x1={padLeft}
              y1={mapY(latest.refLow)}
              x2={width - padRight}
              y2={mapY(latest.refLow)}
              stroke="#2f855a"
              strokeDasharray="4 4"
              strokeWidth={1.25}
              strokeOpacity={0.7}
            />
            <text
              x={width - padRight}
              y={mapY(latest.refLow) + 12}
              textAnchor="end"
              fontSize={10}
              fontWeight={600}
              fill="#2f855a"
            >
              Lower ref: {latest.refLow}
            </text>
          </g>
        )}

        {/* Connecting trend line */}
        {points.length >= 2 && (
          <polyline
            fill="none"
            stroke="var(--mk-primary)"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polylinePoints}
          />
        )}

        {/* Data points & date ticks */}
        {points.map((pt, idx) => {
          const cx = mapX(idx);
          const cy = mapY(pt.value);
          const classification = classifyLabResult(pt);
          const dotColor = LAB_STATUS_COLORS[classification.status];

          return (
            <g key={pt.id}>
              <circle
                cx={cx}
                cy={cy}
                r={5.5}
                fill={dotColor}
                stroke="var(--mk-surface)"
                strokeWidth={2.2}
              >
                <title>
                  {`${pt.date}: ${pt.value} ${pt.unit} (${classification.status})`}
                </title>
              </circle>
              <text
                x={cx}
                y={cy - 10}
                textAnchor="middle"
                fontSize={11}
                fontWeight={700}
                fill="var(--mk-text)"
              >
                {pt.value}
              </text>
              <text
                x={cx}
                y={height - 12}
                textAnchor="middle"
                fontSize={11}
                fill="var(--mk-text-muted)"
              >
                {pt.date.slice(0, 7)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
