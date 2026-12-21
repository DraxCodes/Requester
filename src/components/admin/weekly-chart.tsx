import Link from "next/link";
import { plural } from "@/lib/format";
import type { WeekBucket } from "@/server/admin/overview";

/**
 * Eight weeks of requests, split films and series.
 *
 * One series is all the data can honestly offer: `request.created_at` is the
 * only timestamp that means "when somebody asked". The SVG is server-rendered,
 * carries no hover-only information, and the caption below it is the accessible
 * content — the picture is the same facts in space.
 */

const WIDTH = 800;
const HEIGHT = 120;
const BASE = 104;
const PLOT_HEIGHT = 92;
const BAR_WIDTH = 46;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function weekLabel(start: number): string {
  const date = new Date(start);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

export function WeeklyChart({ weeks, historyTotal }: { weeks: WeekBucket[]; historyTotal: number }) {
  const films = weeks.reduce((sum, week) => sum + week.movie, 0);
  const series = weeks.reduce((sum, week) => sum + week.tv, 0);
  const total = films + series;
  const max = Math.max(1, ...weeks.map((week) => week.movie + week.tv));
  // The slot follows the data, not a second copy of "eight": the caller decides
  // how many weeks it sends and the drawing follows.
  const slot = WIDTH / Math.max(1, weeks.length);

  return (
    <figure
      data-chart
      data-weeks={weeks.length}
      data-total={total}
      aria-label="Requests per week"
      className="mt-5"
    >
      {total === 0 ? (
        <div
          data-chart-empty
          className="rounded-[var(--radius)] border border-dashed border-border p-5"
        >
          <p className="text-sm text-foreground">
            No requests in the last {weeks.length} weeks.
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {historyTotal > 0
              ? `${plural(historyTotal, "request is", "requests are")} on record outside this window.`
              : "The chart fills in as people ask."}
          </p>
          {historyTotal === 0 ? (
            <Link
              href="/browse"
              className="mt-4 inline-flex h-10 items-center justify-center rounded-[calc(var(--radius)-0.25rem)] border border-border px-4 text-sm font-medium text-foreground hover:bg-elevated"
            >
              Browse titles
            </Link>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="flex gap-4 text-xs text-muted">
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-accent" />
              Films
            </li>
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-muted" />
              Series
            </li>
          </ul>

          <svg
            aria-hidden="true"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            role="presentation"
            className="mt-2 h-auto w-full"
          >
            <line
              x1="0"
              y1={BASE}
              x2={WIDTH}
              y2={BASE}
              className="stroke-border"
              strokeWidth="1"
            />
            {weeks.map((week, index) => {
              const filmHeight = (week.movie / max) * PLOT_HEIGHT;
              const seriesHeight = (week.tv / max) * PLOT_HEIGHT;
              const x = index * slot + (slot - BAR_WIDTH) / 2;
              const filmTitle = `${plural(week.movie, "film", "films")} in the week of ${weekLabel(week.start)}`;
              const seriesTitle = `${plural(week.tv, "series", "series")} in the week of ${weekLabel(week.start)}`;
              return (
                <g key={week.start} data-week={index}>
                  {filmHeight > 0 ? (
                    <rect
                      x={x}
                      y={BASE - filmHeight}
                      width={BAR_WIDTH}
                      height={filmHeight}
                      rx="1.5"
                      className="fill-accent"
                    >
                      <title>{filmTitle}</title>
                    </rect>
                  ) : null}
                  {seriesHeight > 0 ? (
                    <rect
                      x={x}
                      y={BASE - filmHeight - seriesHeight}
                      width={BAR_WIDTH}
                      height={seriesHeight}
                      rx="1.5"
                      className="fill-muted"
                    >
                      <title>{seriesTitle}</title>
                    </rect>
                  ) : null}
                </g>
              );
            })}
          </svg>

          <div
            className="mt-1 grid gap-1"
            style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}
          >
            {weeks.map((week) => (
              <span key={week.start} className="text-center text-[0.625rem] text-muted sm:text-xs">
                {weekLabel(week.start)}
              </span>
            ))}
          </div>

          <ul className="sr-only">
            {weeks.map((week) => (
              <li key={week.start}>
                Week of {weekLabel(week.start)}: {plural(week.movie, "film", "films")},{" "}
                {plural(week.tv, "series", "series")}
              </li>
            ))}
          </ul>

          <figcaption className="mt-2">
            <p className="text-sm text-foreground" data-chart-caption>
              {plural(total, "request", "requests")} over {weeks.length} weeks · {plural(films, "film", "films")},{" "}
              {plural(series, "series", "series")}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Counted from the day each request was first recorded. This instance keeps no event log.
            </p>
          </figcaption>
        </>
      )}
    </figure>
  );
}