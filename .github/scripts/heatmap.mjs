// The contributions heatmap for the profile README, drawn to match the cards:
// same fonts, GitHub's green ramp, rounded cells, a faint fade in by week.
//
// It runs in the cards workflow, next to the pinned action, so it lands on the same
// `cards` branch and refreshes on the same schedule. No dependencies: what it needs
// is the two APIs over fetch.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.github.com/graphql';
const WIDTH = 830;
const HEIGHT = 168;
const CELL = 11;
const GAP = 3;
const STEP = CELL + GAP;
const GRID_TOP = 44;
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

async function fetchCalendar(token, login, now = new Date()) {
  const to = now.toISOString();
  const from = new Date(now.getTime() - 365 * DAY).toISOString();
  const res = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query: QUERY, variables: { login, from, to } }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`contributions query failed: ${JSON.stringify(body.errors ?? body)}`);
  const weeks = body.data.user.contributionsCollection.contributionCalendar.weeks;
  return weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
}

/** GitHub's four shades: the quartiles of the busiest day. Zero stays empty. */
function thresholds(weeks) {
  const counts = weeks.flat().map((d) => d.count).filter((n) => n > 0);
  const max = Math.max(1, ...counts);
  return [max * 0.25, max * 0.5, max * 0.75];
}

function level(count, cuts) {
  if (count === 0) return -1;
  if (count <= cuts[0]) return 0;
  if (count <= cuts[1]) return 1;
  if (count <= cuts[2]) return 2;
  return 3;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A label where a new month starts, as GitHub does: the week whose first day opens it. */
function monthLabels(weeks) {
  const out = [];
  let last = -1;
  weeks.forEach((days, i) => {
    const month = new Date(`${days[0].date}T00:00:00Z`).getUTCMonth();
    if (month !== last) {
      // Skip a label that would sit on top of the previous one in a short month.
      if (!out.length || i - out[out.length - 1].week >= 3) out.push({ week: i, label: MONTHS[month] });
      last = month;
    }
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
      const x = w * STEP;
      const y = GRID_TOP + d * STEP;
      out.push(
        `<rect class="c" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2" fill="${fill}"${stroke} ` +
          `style="animation-delay:${(w * 0.012).toFixed(2)}s"><title>${day.date}: ${day.count}</title></rect>`,
      );
    });
  });
  return out.join('');
}

function render(weeks, theme) {
  const cuts = thresholds(weeks);
  const total = weeks.flat().reduce((n, d) => n + d.count, 0);
  const gridW = weeks.length * STEP - GAP;
  const x0 = Math.round((WIDTH - gridW) / 2) + 8;
  const months = monthLabels(weeks)
    .map(({ week, label: name }) => `<text x="${x0 + week * STEP}" y="34" class="muted">${name}</text>`)
    .join('');
  const weekdays = WEEKDAYS.map((name, d) =>
    d % 2 === 1 ? `<text x="${x0 - 8}" y="${GRID_TOP + d * STEP + 9}" text-anchor="end" class="muted">${name}</text>` : '',
  ).join('');
  const footer = `${total.toLocaleString('en-US')} contributions in the last year`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="t">
<title id="t">Contributions: ${footer}</title>
<style>
  text { font-family: ${FONT}; font-size: 11px; letter-spacing: 0.04em; }
  .muted { fill: ${theme.muted}; }
  .cap { fill: ${theme.muted}; font-size: 11px; letter-spacing: 0.08em; }
  .foot { fill: ${theme.text}; font-size: 12px; letter-spacing: 0; }
  .c { animation: c 0.5s ease-out both; }
  @keyframes c { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
</style>
<text x="0" y="14" class="cap">CONTRIBUTIONS</text>
${months}${weekdays}
<g transform="translate(${x0} 0)">${cells(weeks, theme, cuts)}</g>
<text x="${x0}" y="${HEIGHT - 12}" class="foot">${footer}</text>
</svg>
`;
}

const token = process.env.GITHUB_TOKEN;
const login = process.env.HEATMAP_USER;
const out = process.env.HEATMAP_OUT;
if (!token || !login || !out) throw new Error('set GITHUB_TOKEN, HEATMAP_USER and HEATMAP_OUT');

const weeks = await fetchCalendar(token, login);
if (weeks.length < 50) throw new Error(`expected a year of weeks, got ${weeks.length}`);
writeFileSync(join(out, 'heatmap-dark.svg'), render(weeks, THEMES.dark));
writeFileSync(join(out, 'heatmap-light.svg'), render(weeks, THEMES.light));
const total = weeks.flat().reduce((n, d) => n + d.count, 0);
console.log(`heatmap: ${weeks.length} weeks, ${total} contributions`);
