// Draws the profile's stat cards as SVG from the GitHub GraphQL API.
// No dependencies. Runs in .github/workflows/profile.yml and writes to dist/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const LOGIN = process.env.GH_LOGIN;
const TOKEN = process.env.GITHUB_TOKEN;
const OUT = "dist";

const INK = "#121722", LINE = "#232B3A", TRACK = "#1E2636", TEXT = "#F2EFE9", MUTED = "#9AA5B5";
const AMBER = "#FFB454", CORAL = "#FF7A59", MINT = "#5CE1C6", SKY = "#7AA8FF";

async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors ?? json));
  return json.data;
}

const CONTRIB = `contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}`;

async function load() {
  const { user } = await gql(
    `query($l:String!){user(login:$l){createdAt
      pullRequests{totalCount} merged:pullRequests(states:MERGED){totalCount}
      contributionsCollection{contributionYears totalCommitContributions ${CONTRIB}}
      repositories(first:100,ownerAffiliations:OWNER,isFork:false,privacy:PUBLIC){totalCount
        nodes{name languages(first:12,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}}}}`,
    { l: LOGIN });

  const days = new Map();
  let commits = 0, total = 0;
  for (const y of user.contributionsCollection.contributionYears) {
    const { user: u } = await gql(
      `query($l:String!,$f:DateTime!,$t:DateTime!){user(login:$l){contributionsCollection(from:$f,to:$t){totalCommitContributions ${CONTRIB}}}}`,
      { l: LOGIN, f: `${y}-01-01T00:00:00Z`, t: `${y}-12-31T23:59:59Z` });
    const c = u.contributionsCollection;
    commits += c.totalCommitContributions;
    total += c.contributionCalendar.totalContributions;
    for (const w of c.contributionCalendar.weeks)
      for (const d of w.contributionDays) days.set(d.date, d.contributionCount);
  }

  const langs = new Map();
  for (const r of user.repositories.nodes)
    for (const { size, node } of r.languages.edges) {
      const l = langs.get(node.name) ?? { name: node.name, color: node.color ?? MUTED, size: 0 };
      l.size += size;
      langs.set(node.name, l);
    }

  const year = user.contributionsCollection.contributionCalendar;
  return {
    active: year.weeks.flatMap((w) => w.contributionDays).filter((x) => x.contributionCount > 0).length,
    year,
    days: [...days].sort(([a], [b]) => (a < b ? -1 : 1)),
    total, commits,
    prs: user.pullRequests.totalCount,
    merged: user.merged.totalCount,
    repos: user.repositories.totalCount,
    since: Math.min(...user.contributionsCollection.contributionYears),
    langs: [...langs.values()].sort((a, b) => b.size - a.size),
  };
}

function streaks(days) {
  const today = new Date().toISOString().slice(0, 10);
  const past = days.filter(([d]) => d <= today);
  let longest = 0, run = 0;
  for (const [, n] of past) { run = n > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  // A day without contributions yet does not break the current streak.
  let i = past.length - 1;
  if (past[i]?.[1] === 0) i--;
  let current = 0;
  while (i >= 0 && past[i][1] > 0) { current++; i--; }
  return { current, longest };
}

// ---------- drawing
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const fmt = (n) => n.toLocaleString("en-US");
const fonts = [400, 600, 800].map((w) =>
  `@font-face{font-family:B;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(new URL(`../assets/fonts/bricolage-${w}.woff2`, import.meta.url)).toString("base64")}) format('woff2')}`).join("");

const T = (x, y, s, size, fill = TEXT, weight = 400, anchor = "start") =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;

function save(file, w, h, title, body) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${file}`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}"><title>${esc(title)}</title><style>${fonts}
text{font-family:B,'Segoe UI',system-ui,sans-serif}
.gx{transform-box:fill-box;transform-origin:left;animation:gx .9s cubic-bezier(.2,.8,.2,1) both}
.gy{transform-box:fill-box;transform-origin:bottom;animation:gy .7s cubic-bezier(.2,.8,.2,1) both}
@keyframes gx{from{transform:scaleX(0)}}@keyframes gy{from{transform:scaleY(0)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}</style>
<rect x=".75" y=".75" width="${w - 1.5}" height="${h - 1.5}" rx="18" fill="${INK}" stroke="${LINE}" stroke-width="1.5"/>${body}</svg>`);
}

function overview(d, s) {
  const stat = (x, y, n, label, c) => T(x, y, fmt(n), 44, c, 800) + T(x, y + 28, label, 19, MUTED);
  save("overview.svg", 600, 300, `${fmt(d.year.totalContributions)} contributions in the last year`,
    T(32, 52, "GitHub stats", 24, TEXT, 600) +
    stat(32, 128, d.year.totalContributions, "contributions, last year", AMBER) +
    stat(330, 128, d.commits, "commits since " + d.since, CORAL) +
    (d.prs ? stat(32, 226, d.prs, "pull requests opened", MINT) : stat(32, 226, d.active, "active days, last year", MINT)) +
    stat(330, 226, d.repos, "public repositories", SKY));
}

function streak(d, s) {
  const bar = (y, n, label, c, max) => T(32, y, fmt(n), 40, c, 800) + T(568, y - 4, label, 19, MUTED, 400, "end") +
    `<rect x="32" y="${y + 13}" width="536" height="10" rx="5" fill="${TRACK}"/><rect class="gx" x="32" y="${y + 13}" width="${Math.max(10, 536 * n / Math.max(1, max))}" height="10" rx="5" fill="${c}"/>`;
  const active = d.year.weeks.filter((w) => w.contributionDays.some((x) => x.contributionCount > 0)).length;
  save("streak.svg", 600, 300, `Current streak ${s.current} days, longest ${s.longest} days`,
    T(32, 52, "Streaks", 24, TEXT, 600) +
    bar(106, s.current, "day current streak", AMBER, s.longest) +
    bar(178, s.longest, "day longest streak", MINT, s.longest) +
    bar(250, active, "active weeks, last year", SKY, d.year.weeks.length));
}

function languages(d) {
  const top = d.langs.slice(0, 6), sum = d.langs.reduce((a, l) => a + l.size, 0) || 1;
  let x = 32, bar = "", rows = "";
  top.forEach((l, i) => {
    const w = 536 * l.size / sum;
    bar += `<rect x="${x.toFixed(1)}" y="80" width="${Math.max(2, w).toFixed(1)}" height="14" fill="${l.color}"/>`;
    x += w;
    const cx = i % 2 ? 316 : 32, cy = 142 + Math.floor(i / 2) * 50;
    const p = 100 * l.size / sum;
    rows += `<circle cx="${cx + 8}" cy="${cy - 7}" r="8" fill="${l.color}" stroke="#4A5870"/>` + T(cx + 28, cy, l.name, 21, TEXT, 600) +
      T(cx + 252, cy, p < 0.1 ? "<0.1%" : p.toFixed(1) + "%", 20, MUTED, 400, "end");
  });
  save("languages.svg", 600, 300, "Most used languages: " + top.map((l) => l.name).join(", "),
    T(32, 52, "Languages in public repositories", 24, TEXT, 600) +
    `<clipPath id="r"><rect x="32" y="80" width="536" height="14" rx="7"/></clipPath><rect x="32" y="80" width="536" height="14" rx="7" fill="${TRACK}"/><g clip-path="url(#r)"><g class="gx">${bar}</g></g>${rows}`);
}

// Each medal shows the highest milestone passed and progress to the next one.
function trophies(d, s) {
  const items = [
    ["Contributions", d.total, [50, 100, 250, 500, 1000, 2500, 5000], AMBER],
    ["Commits", d.commits, [50, 100, 250, 500, 1000, 2500, 5000], CORAL],
    ["Merged PRs", d.merged, [1, 5, 10, 25, 50, 100, 250, 500], MINT],
    ["Best streak", s.longest, [3, 7, 14, 30, 60, 100, 365], SKY],
    ["Repositories", d.repos, [5, 10, 20, 50, 100], AMBER],
    ["Languages", d.langs.length, [2, 4, 6, 8, 12, 16, 24], CORAL],
    ["Active days", d.active, [10, 25, 50, 100, 200, 300], MINT],
  ].filter(([, v, steps]) => v >= steps[0]).slice(0, 6); // leave out anything not started yet
  save("trophies.svg", 600, 300, "Milestones: " + items.map(([n, v]) => `${n} ${v}`).join(", "),
    T(32, 52, "Milestones", 24, TEXT, 600) + items.map(([name, v, steps, c], i) => {
      const cx = 122 + (i % 3) * 178, cy = 112 + Math.floor(i / 3) * 112, R = 32;
      const got = steps.filter((t) => v >= t).at(-1), next = steps.find((t) => v < t) ?? v;
      const C = 2 * Math.PI * R, p = Math.min(1, v / (next || 1)), label = fmt(got ?? v);
      return `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${TRACK}" stroke-width="7"/>
<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(C * p).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>` +
        T(cx, cy + 7, label, label.length > 3 ? 17 : 21, TEXT, 800, "middle") +
        T(cx, cy + 60, name, 18, MUTED, 600, "middle");
    }).join(""));
}

function activity(d) {
  const weeks = d.year.weeks.map((w) => ({ date: w.contributionDays[0].date, n: w.contributionDays.reduce((a, x) => a + x.contributionCount, 0) }));
  const max = Math.max(1, ...weeks.map((w) => w.n)), step = 1136 / weeks.length, H = 150, base = 238;
  let last = "", out = "";
  weeks.forEach((w, i) => {
    const x = 32 + i * step, h = w.n ? Math.max(5, H * w.n / max) : 3;
    out += `<rect class="gy" style="animation-delay:${(i * 0.015).toFixed(2)}s" x="${x.toFixed(1)}" y="${(base - h).toFixed(1)}" width="${(step - 5).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${w.n === max ? CORAL : w.n ? AMBER : "#2B3548"}"/>`;
    const m = new Date(w.date + "T00:00:00Z").toLocaleString("en", { month: "short", timeZone: "UTC" });
    if (m !== last && i < weeks.length - 2 && i > 0) out += T(x.toFixed(1), 268, m, 18, MUTED);
    last = m;
  });
  save("activity.svg", 1200, 292, "Contributions per week over the last year",
    T(32, 48, "Contributions per week", 24, TEXT, 600) + T(1168, 48, `best week: ${fmt(max)}`, 20, CORAL, 600, "end") + out);
}

const data = process.env.METRICS_FIXTURE ? JSON.parse(readFileSync(process.env.METRICS_FIXTURE)) : await load();
const st = streaks(data.days);
overview(data, st); streak(data, st); languages(data); trophies(data, st); activity(data);
console.log(`Cards written for ${LOGIN}: ${data.year.totalContributions} contributions, streak ${st.current}/${st.longest}`);
