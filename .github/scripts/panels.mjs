// The two panels the template has no card for, drawn to match the cards it makes:
// same fonts, same GitHub green ramp, same habit of growing things in on load.
//
//   activity  the last two months, one bar a day, across the README's content width
//   streaks   the streak numbers with the daily bars far larger than the card's own
//
// Both run in the cards workflow and land on the same `cards` branch, so they refresh on
// the same schedule. No dependencies: the APIs are the two over fetch.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.github.com/graphql';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";

const THEMES = {
  dark: {
    empty: '#21262d',
    ramp: ['#0e4429', '#006d32', '#26a641', '#39d353'],
    text: '#f0f6fc',
    muted: '#9198a1',
  },
  light: {
    empty: '#d1d9e0',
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
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

async function fetchDays(token, login, now = new Date()) {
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
  const days = weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount }));
  if (days.length < 100) throw new Error(`expected a year of days, got ${days.length}`);
  return weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
}

const flatten = (weeks) => weeks.flat();

/** GitHub's four shades: the quartiles of the busiest day. Zero stays empty. */
function shade(count, cuts) {
  if (count === 0) return -1;
  if (count <= cuts[0]) return 0;
  if (count <= cuts[1]) return 1;
  if (count <= cuts[2]) return 2;
  return 3;
}

function quartiles(days) {
  const max = Math.max(1, ...days.map((d) => d.count));
  return [max * 0.25, max * 0.5, max * 0.75];
}

/** A label at the day each month opens, left to right. */
function monthLabels(days, x) {
  const out = [];
  let last = -1;
  days.forEach((day, i) => {
    const month = new Date(`${day.date}T00:00:00Z`).getUTCMonth();
    if (month === last) return;
    last = month;
    out.push({ month, i });
  });
  return out
    .filter((label, n) => n === 0 || x(label.i) - x(out[n - 1].i) >= 36)
    .map(({ i, month }) => `<text x="${x(i)}" y="-6" class="muted">${MONTH_NAMES[month]}</text>`)
    .join('');
}

function style(theme, extra = '') {
  return `<style>
  text { font-family: ${FONT}; font-size: 11px; }
  .muted { fill: ${theme.muted}; }
  .cap { fill: ${theme.muted}; letter-spacing: 0.08em; }
  .foot { fill: ${theme.text}; font-size: 12px; }
  .big { fill: ${theme.text}; font-size: 19px; font-weight: 600; }
  .sub { fill: ${theme.muted}; font-size: 11px; }
  .bar { transform-box: fill-box; transform-origin: bottom; animation: grow 0.5s cubic-bezier(.2,.7,.2,1) both; }
  @keyframes grow { from { transform: scaleY(0); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }${extra}
</style>`;
}

// ---------------------------------------------------------------- activity

// Squares, as GitHub draws them: a column a week, a row a day. The window follows
// from the cell size, not the other way round, because square cells are what makes
// the grid legible: two months across 830px would want 86px cells and a 600px
// tall grid, so it shows the weeks that fit at a readable 24px.
const A = { WIDTH: 830, CELL: 24, GAP: 4, GUTTER: 42, HEADER: 20, MONTHS: 18, FOOTER: 20 };
A.STEP = A.CELL + A.GAP;
const A_WEEKS = Math.floor((A.WIDTH - 2 * A.GUTTER + A.GAP) / A.STEP);

function renderActivity(weeks, theme) {
  const shown = weeks.slice(-A_WEEKS);
  const cells = shown.flat();
  const cuts = quartiles(cells);
  const gridW = shown.length * A.STEP - A.GAP;
  const gridH = 7 * A.STEP - A.GAP;
  const left = Math.round((A.WIDTH - gridW) / 2);
  const gridTop = A.HEADER + A.MONTHS;
  const height = gridTop + gridH + A.FOOTER;
  const total = cells.reduce((n, d) => n + d.count, 0);

  const squares = shown
    .map((days, w) =>
      days
        .map((day, d) => {
          const lv = shade(day.count, cuts);
          const fill = lv < 0 ? theme.empty : theme.ramp[lv];
          return (
            `<rect class="sq" x="${w * A.STEP}" y="${d * A.STEP}" width="${A.CELL}" height="${A.CELL}" rx="3" ` +
            `fill="${fill}" style="animation-delay:${(w * 0.02).toFixed(2)}s">` +
            `<title>${day.date}: ${day.count}</title></rect>`
          );
        })
        .join(''),
    )
    .join('');

  const months = monthLabels(shown.map((days) => days[0]), (i) => i * A.STEP);
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    .map((name, d) =>
      d % 2 === 1
        ? `<text x="-10" y="${d * A.STEP + A.CELL * 0.72}" text-anchor="end" class="muted">${name}</text>`
        : '',
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${A.WIDTH}" height="${height}" viewBox="0 0 ${A.WIDTH} ${height}" role="img" aria-labelledby="t">
<title id="t">Contributions over the last ${Math.round((shown.length * 7) / 30.44)} months</title>
${style(theme, '\n  .sq { transform-box: fill-box; transform-origin: center; animation: pop 0.45s ease-out both; }\n  @keyframes pop { from { opacity: 0; transform: scale(0.4); } }')}
<text x="20" y="12" class="cap">CONTRIBUTIONS</text>
<g transform="translate(${left} ${gridTop})">${months}${weekdays}${squares}</g>
<text x="20" y="${height - 8}" class="foot">${total.toLocaleString('en-US')} contributions in the last ${Math.round((shown.length * 7) / 30.44)} months</text>
</svg>
`;
}

// ---------------------------------------------------------------- streaks

const S = { WIDTH: 450, HEIGHT: 195, CHART: 48, BAR: 3, GAP: 1 };
const CHART_TOP = S.HEIGHT - 12 - S.CHART;

function renderStreaks(days, theme) {
  const cuts = quartiles(days);
  const total = days.reduce((n, d) => n + d.count, 0);

  // Current streak counts back from today; the longest runs anywhere in the year.
  let current = 0;
  for (let i = days.length - 1; i >= 0 && days[i].count > 0; i--) current++;
  let longest = 0;
  let run = 0;
  for (const day of days) {
    run = day.count > 0 ? run + 1 : 0;
    if (run > longest) longest = run;
  }

  const busiest = days.reduce((best, d) => (d.count > best.count ? d : best), days[0]);
  const months = new Map();
  for (const d of days) months.set(d.date.slice(0, 7), (months.get(d.date.slice(0, 7)) ?? 0) + d.count);
  const [topMonth] = [...months.entries()].sort((a, b) => b[1] - a[1]);
  const monthName = `${MONTH_NAMES[+topMonth[0].slice(5, 7) - 1]} ${topMonth[0].slice(0, 4)}`;
  const busiestDate = `${MONTH_NAMES[+busiest.date.slice(5, 7) - 1]} ${+busiest.date.slice(8, 10)}`;

  // The chart mirrors the strip above the cards: the same two months, at card scale.
  const shown = days.slice(-60);
  const max = Math.max(1, ...shown.map((d) => d.count));
  const step = S.BAR + S.GAP;
  const bars = shown
    .map((day, i) => {
      const lv = shade(day.count, cuts);
      const fill = lv < 0 ? theme.empty : theme.ramp[lv];
      const h = day.count === 0 ? 1.5 : 3 + (day.count / max) * (S.CHART - 3);
      return (
        `<rect class="bar" x="${i * step}" y="${S.CHART - h}" width="${S.BAR}" height="${h}" rx="1" fill="${fill}" ` +
        `style="animation-delay:${(i * 0.008).toFixed(2)}s"><title>${day.date}: ${day.count}</title></rect>`
      );
    })
    .join('');

  const stat = (x, y, label, value) =>
    `<text x="${x}" y="${y}" class="sub">${label}</text><text x="${x}" y="${y + 22}" class="big">${value}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S.WIDTH}" height="${S.HEIGHT}" viewBox="0 0 ${S.WIDTH} ${S.HEIGHT}" role="img" aria-labelledby="t">
<title id="t">Streaks: ${current} days current, ${longest} days longest, ${busiest.count} on the busiest day</title>
${style(theme)}
<text x="20" y="20" class="cap">STREAKS</text>
<text x="${S.WIDTH - 20}" y="20" class="sub" text-anchor="end">Last two months</text>
${stat(20, 44, 'CURRENT STREAK', `${current} ${current === 1 ? 'day' : 'days'}`)}
${stat(20, 96, 'LONGEST STREAK', `${longest} days`)}
${stat(244, 44, `BUSIEST DAY · ${busiestDate.toUpperCase()}`, busiest.count)}
${stat(244, 96, 'BUSIEST MONTH', monthName)}
<g transform="translate(20 ${CHART_TOP})">${bars}</g>
</svg>
`;
}

// ---------------------------------------------------------------- run

const token = process.env.CARDS_TOKEN ?? process.env.GITHUB_TOKEN;
const login = process.env.CARDS_USER;
const out = process.env.CARDS_OUT;
if (!token || !login || !out) throw new Error('set CARDS_TOKEN (or GITHUB_TOKEN), CARDS_USER and CARDS_OUT');

const weeks = await fetchDays(token, login);
const days = flatten(weeks);
for (const [name, theme] of Object.entries(THEMES)) {
  writeFileSync(join(out, `activity-${name}.svg`), renderActivity(weeks, theme));
  writeFileSync(join(out, `streaks-${name}.svg`), renderStreaks(days, theme));
}
console.log(`panels: ${days.length} days, ${days.reduce((n, d) => n + d.count, 0)} contributions`);
