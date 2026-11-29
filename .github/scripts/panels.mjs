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
  return days;
}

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
    .map(({ i, month }) => `<text x="${x(i)}" y="0" class="muted">${MONTH_NAMES[month]}</text>`)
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

const A = { WIDTH: 830, DAYS: 62, BAR: 11, GAP: 2, CHART: 56, HEADER: 20, MONTHS: 16, FOOTER: 20 };

function renderActivity(days, theme) {
  const shown = days.slice(-A.DAYS);
  const cuts = quartiles(shown);
  const step = A.BAR + A.GAP;
  const gridW = shown.length * step - A.GAP;
  const left = Math.round((A.WIDTH - gridW) / 2);
  const gridTop = A.HEADER + A.MONTHS;
  const height = gridTop + A.CHART + A.FOOTER;
  const max = Math.max(1, ...shown.map((d) => d.count));
  const total = shown.reduce((n, d) => n + d.count, 0);

  const bars = shown
    .map((day, i) => {
      const lv = shade(day.count, cuts);
      const fill = lv < 0 ? theme.empty : theme.ramp[lv];
      const h = day.count === 0 ? 2 : 4 + (day.count / max) * (A.CHART - 4);
      return (
        `<rect class="bar" x="${i * step}" y="${A.CHART - h}" width="${A.BAR}" height="${h}" rx="2" fill="${fill}" ` +
        `style="animation-delay:${(i * 0.012).toFixed(2)}s"><title>${day.date}: ${day.count}</title></rect>`
      );
    })
    .join('');

  const months = monthLabels(shown, (i) => i * step);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${A.WIDTH}" height="${height}" viewBox="0 0 ${A.WIDTH} ${height}" role="img" aria-labelledby="t">
<title id="t">Contributions per day over the last two months</title>
${style(theme)}
<text x="20" y="12" class="cap">DAILY CONTRIBUTIONS</text>
<g transform="translate(${left} ${A.HEADER + 12})">${months}</g>
<g transform="translate(${left} ${gridTop})">${bars}</g>
<text x="20" y="${height - 6}" class="foot">${total.toLocaleString('en-US')} contributions in the last two months</text>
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

const days = await fetchDays(token, login);
for (const [name, theme] of Object.entries(THEMES)) {
  writeFileSync(join(out, `activity-${name}.svg`), renderActivity(days, theme));
  writeFileSync(join(out, `streaks-${name}.svg`), renderStreaks(days, theme));
}
console.log(`panels: ${days.length} days, ${days.reduce((n, d) => n + d.count, 0)} contributions`);
