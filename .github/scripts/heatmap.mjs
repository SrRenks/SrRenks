// The contributions heatmap for the profile README, drawn to match the cards:
// same fonts, GitHub's green ramp, rounded cells, a faint fade in by week.
//
// It runs in the cards workflow, next to the pinned action, so it lands on the same
// `cards` branch and refreshes on the same schedule. No dependencies: what it needs
// is the two APIs over fetch.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.github.com/graphql';

// The panel spans the README's content width, so the week count follows from the cell
// size instead of the other way round: square cells at a readable 24px only fit about
// half a year across 830px. Two months would need 86px cells and a 600px tall grid.
const WIDTH = 830;
const CELL = 24;
const GAP = 4;
const STEP = CELL + GAP;
const GUTTER = 42; // weekday labels, left of the grid
const HEADER = 20;
const MONTHS = 18;
const FOOTER = 20;
const WEEKS_SHOWN = Math.floor((WIDTH - 2 * GUTTER + GAP) / STEP);

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";

const THEMES = {
  dark: {
    empty: '#161b22',
    stroke: '#21262d',
    ramp: ['#0e4429', '#006d32', '#26a641', '#39d353'],
    text: '#f0f6fc',
    muted: '#9198a1',
  },
  light: {
    empty: '#ebedf0',
    stroke: null,
    ramp: ['#9be9a8', '#40c463', '#30a14e', '#216e39'],
    text: '#1f2328',
    muted: '#59636e',
  },
};

const QUERY = `query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const DAY = 24 * 60 * 60 * 1000;

/** The whole year is asked for and the tail kept, so the weeks stay aligned to Sunday. */
async function fetchWeeks(token, login, now = new Date()) {
  const to = now.toISOString();
  const from = new Date(now.getTime() - 365 * DAY).toISOString();
  const res = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query: QUERY, variables: { login, from, to } }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`contributions query failed: ${JSON.stringify(body.errors ?? body)}`);
  const all = body.data.user.contributionsCollection.contributionCalendar.weeks;
  if (all.length < WEEKS_SHOWN) throw new Error(`expected ${WEEKS_SHOWN}+ weeks, got ${all.length}`);
  return all.slice(-WEEKS_SHOWN).map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
}

/** GitHub's four shades: the quartiles of the busiest day. Zero stays empty. */
function thresholds(weeks) {
  const max = Math.max(1, ...weeks.flat().map((d) => d.count));
  return [max * 0.25, max * 0.5, max * 0.75];
}

function level(count, cuts) {
  if (count === 0) return -1;
  if (count <= cuts[0]) return 0;
  if (count <= cuts[1]) return 1;
  if (count <= cuts[2]) return 2;
  return 3;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** One label per month that the window touches, at the week it opens. */
function monthLabels(weeks) {
  const out = [];
  let last = -1;
  weeks.forEach((days, i) => {
    const month = new Date(`${days[0].date}T00:00:00Z`).getUTCMonth();
    if (month === last) return;
    last = month;
    if (!out.length || i - out[out.length - 1].week >= 2) out.push({ week: i, label: MONTH_NAMES[month] });
  });
  return out;
}

function cells(weeks, theme, cuts) {
  const out = [];
  weeks.forEach((days, w) => {
    days.forEach((day, d) => {
      const lv = level(day.count, cuts);
      const fill = lv < 0 ? theme.empty : theme.ramp[lv];
      const stroke = theme.stroke ? ` stroke="${theme.stroke}" stroke-width="1"` : '';
      out.push(
        `<rect class="c" x="${w * STEP}" y="${d * STEP}" width="${CELL}" height="${CELL}" rx="3" fill="${fill}"${stroke} ` +
          `style="animation-delay:${(w * 0.05).toFixed(2)}s"><title>${day.date}: ${day.count}</title></rect>`,
      );
    });
  });
  return out.join('');
}

function render(weeks, theme) {
  const cuts = thresholds(weeks);
  const total = weeks.flat().reduce((n, d) => n + d.count, 0);
  const gridW = weeks.length * STEP - GAP;
  const gridH = 7 * STEP - GAP;
  const width = WIDTH;
  const height = HEADER + MONTHS + gridH + FOOTER;
  const gridTop = HEADER + MONTHS;
  const gridLeft = Math.round((width - gridW) / 2);
  const months = monthLabels(weeks)
    .map(({ week, label }) => `<text x="${week * STEP}" y="-6" class="muted">${label}</text>`)
    .join('');
  const weekdays = WEEKDAYS.map((name, d) =>
    d % 2 === 1 ? `<text x="-8" y="${d * STEP + CELL * 0.72}" text-anchor="end" class="muted">${name}</text>` : '',
  ).join('');
  const monthSpan = Math.max(1, Math.round((weeks.length * 7) / 30.44));
  const footer = `${total.toLocaleString('en-US')} contributions in the last ${monthSpan} months`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t">
<title id="t">Contributions: ${footer}</title>
<style>
  text { font-family: ${FONT}; font-size: 11px; }
  .muted { fill: ${theme.muted}; }
  .cap { fill: ${theme.muted}; letter-spacing: 0.08em; }
  .foot { fill: ${theme.text}; font-size: 12px; }
  .c { animation: c 0.5s ease-out both; }
  @keyframes c { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
</style>
<text x="20" y="12" class="cap">CONTRIBUTIONS</text>
<g transform="translate(${gridLeft} ${gridTop})">${months}${weekdays}${cells(weeks, theme, cuts)}</g>
<text x="20" y="${height - 8}" class="foot">${footer}</text>
</svg>
`;
}

const token = process.env.GITHUB_TOKEN;
const login = process.env.HEATMAP_USER;
const out = process.env.HEATMAP_OUT;
if (!token || !login || !out) throw new Error('set GITHUB_TOKEN, HEATMAP_USER and HEATMAP_OUT');

const weeks = await fetchWeeks(token, login);
writeFileSync(join(out, 'heatmap-dark.svg'), render(weeks, THEMES.dark));
writeFileSync(join(out, 'heatmap-light.svg'), render(weeks, THEMES.light));
const total = weeks.flat().reduce((n, d) => n + d.count, 0);
console.log(`heatmap: ${weeks.length} weeks, ${total} contributions`);
