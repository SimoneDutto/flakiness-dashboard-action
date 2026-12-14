// A run or job counts as failed when its conclusion is "failure" or "timed_out".
// Skipped, cancelled and neutral results are ignored, so they do not dilute the rate.
const FAIL = new Set(["failure", "timed_out", "startup_failure"]);
const SKIP = new Set(["skipped", "cancelled", "action_required", "stale", "neutral"]);

let allRuns = [];
let workflows = [];
// "w:<workflow>", "j:<workflow>::<job>", or null for all runs.
let selected = null;

const $ = id => document.getElementById(id);

fetch("data.json")
  .then(r => r.json())
  .then(data => {
    allRuns = data.runs.map(r => ({ ...r, day: r.created_at.slice(0, 10) }));
    $("repo").textContent = data.repo;
    $("updated").textContent = new Date(data.generated_at).toLocaleString();
    $("range").textContent = `${allRuns[0].day} → ${allRuns[allRuns.length - 1].day}`;
    $("tree-filter").addEventListener("input", renderTree);
    render();
  });

function currentRuns() {
  return allRuns;
}

// Full day range of the data, so the x axis never changes with the filters.
function dayRange() {
  const days = [];
  for (const d = new Date(allRuns[0].day); d <= new Date(allRuns[allRuns.length - 1].day); d.setDate(d.getDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

// Per-day failure counts: { days: Map(day -> {n, fail}), n, fail }.
function tally() {
  const days = new Map();
  return {
    days, n: 0, fail: 0,
    add(day, failed) {
      if (!days.has(day)) days.set(day, { n: 0, fail: 0 });
      const d = days.get(day);
      d.n++; this.n++;
      if (failed) { d.fail++; this.fail++; }
    },
  };
}

const rate = s => s.n ? s.fail / s.n : 0;
const pct = s => `${(100 * rate(s)).toFixed(0)}%`;

function group(runs) {
  const map = new Map();
  for (const r of runs) {
    if (!map.has(r.workflow)) map.set(r.workflow, { name: r.workflow, runs: tally(), jobs: new Map() });
    const w = map.get(r.workflow);
    w.runs.add(r.day, FAIL.has(r.conclusion));
    for (const j of r.jobs || []) {
      if (SKIP.has(j.conclusion)) continue;
      if (!w.jobs.has(j.name)) w.jobs.set(j.name, { name: j.name, stats: tally() });
      w.jobs.get(j.name).stats.add(r.day, FAIL.has(j.conclusion));
    }
  }
  return [...map.values()].sort((a, b) => rate(b.runs) - rate(a.runs) || b.runs.fail - a.runs.fail);
}

// The series currently shown in the chart.
function findSeries(key) {
  if (key === null) {
    const all = tally();
    for (const r of currentRuns()) all.add(r.day, FAIL.has(r.conclusion));
    return { name: "All runs", stats: all };
  }
  const kind = key.slice(0, 1), rest = key.slice(2);
  const [wname, jname] = rest.split("::");
  const w = workflows.find(w => w.name === wname);
  if (!w) return null;
  if (kind === "w") return { name: wname, stats: w.runs };
  const j = w.jobs.get(jname);
  return j ? { name: `${jname} — ${wname}`, stats: j.stats } : null;
}

function render() {
  workflows = group(currentRuns());
  if (selected && !findSeries(selected)) selected = null;
  renderTree();
  drawChart();
}

function renderTree() {
  const filter = $("tree-filter").value.toLowerCase();
  const allKey = "all";
  const all = findSeries(null).stats;
  const rows = workflows.map(w => {
    const jobs = [...w.jobs.values()].sort((a, b) => rate(b.stats) - rate(a.stats) || b.stats.fail - a.stats.fail);
    const showW = !filter || w.name.toLowerCase().includes(filter);
    const shownJobs = showW ? jobs : jobs.filter(j => j.name.toLowerCase().includes(filter));
    if (!showW && shownJobs.length === 0) return "";
    const key = `w:${w.name}`;
    const jobSelected = (selected || "").startsWith(`j:${w.name}::`);
    const open = filter || jobSelected;
    return `<div class="workflow">
      <div class="row ${selected === key ? "selected" : ""}" data-key="${esc(key)}">
        ${esc(w.name)}${bar(w.runs)}<span class="rate-cell">${pct(w.runs)} · ${w.runs.fail}/${w.runs.n}</span></div>
      <details class="jobs" ${open ? "open" : ""}>
        <summary>${jobs.length} jobs</summary>
        ${shownJobs.map(j => {
          const jkey = `j:${w.name}::${j.name}`;
          return `<div class="job ${selected === jkey ? "selected" : ""}" data-key="${esc(jkey)}">
            ${esc(j.name)}${bar(j.stats)}<span class="rate-cell">${pct(j.stats)} · ${j.stats.fail}/${j.stats.n}</span></div>`;
        }).join("")}
      </details>
    </div>`;
  }).join("");

  $("tree").innerHTML = `
    <div class="row all ${selected === null ? "selected" : ""}" data-key="${allKey}">
      All runs${bar(all)}<span class="rate-cell">${pct(all)} · ${all.fail}/${all.n}</span></div>
    ${rows || `<p class="empty">No runs match the current filters.</p>`}`;

  $("tree").onclick = e => {
    const el = e.target.closest("[data-key]");
    if (!el) return;
    selected = el.dataset.key === allKey ? null : el.dataset.key;
    render();
  };
}

const bar = s => `<span class="bar"><span style="width:${100 * rate(s)}%"></span></span>`;

function drawChart() {
  const svg = $("chart");
  const days = dayRange();
  const series = findSeries(selected);
  const W = svg.clientWidth || 800, H = 380, m = { top: 15, right: 15, bottom: 30, left: 40 };

  // The y axis spans 0 to the highest daily rate, rounded up to a whole
  // percent, so small differences between days stay visible.
  const daily = days.map(d => series.stats.days.get(d)).filter(Boolean).map(d => 100 * d.fail / d.n);
  const max = Math.max(1, Math.ceil(Math.max(...daily, 0)));
  const y = v => m.top + (1 - v / max) * (H - m.top - m.bottom);

  $("chart-title").textContent = series.name;
  $("chart-rate").textContent = pct(series.stats);
  $("chart-rate").classList.toggle("ok", rate(series.stats) === 0);
  $("chart-sub").textContent = `${series.stats.fail} failed out of ${series.stats.n} runs`;

  // One bar per day. Days without runs stay as grey bands, so a missing day
  // is not mistaken for a clean one.
  const step = (W - m.left - m.right) / days.length;
  const bars = days.map((d, i) => {
    const stats = series.stats.days.get(d);
    if (!stats) {
      return `<rect x="${m.left + i * step}" y="${m.top}" width="${step}" height="${H - m.top - m.bottom}" fill="#eaeef2"/>`;
    }
    const value = 100 * stats.fail / stats.n;
    const h = (value / max) * (H - m.top - m.bottom);
    return `<rect class="bar-day" x="${m.left + i * step + step * .15}" y="${y(value)}"
      width="${step * .7}" height="${h}" fill="#0969da" rx="2"/>`;
  }).join("");

  // Four grid lines between the baseline and the maximum.
  const grid = [0, 1, 2, 3, 4].map(i => {
    const v = max * i / 4;
    return `<line x1="${m.left}" x2="${W - m.right}" y1="${y(v)}" y2="${y(v)}" stroke="#d1d9e0"/>
     <text x="${m.left - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#59636e">${Math.round(v)}%</text>`;
  }).join("");
  const labels = days.map((d, i) =>
    `<text x="${m.left + (i + .5) * step}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#59636e">${d.slice(5)}</text>`).join("");

  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = bars + grid + labels;

  svg.onmousemove = e => {
    const rect = svg.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (W / rect.width);
    // Snap to the day band under the pointer, matching the bars.
    const best = Math.min(days.length - 1, Math.max(0, Math.floor((px - m.left) / step)));
    const day = days[best], d = series.stats.days.get(day);
    const tip = $("tooltip");
    tip.innerHTML = d ? `<b>${day}</b><div>${pct({ n: d.n, fail: d.fail })} failed · ${d.fail}/${d.n} runs</div>` : `<b>${day}</b><div>no runs</div>`;
    tip.style.display = "block";
    tip.style.left = `${e.clientX + 12}px`;
    tip.style.top = `${e.clientY + 12}px`;
  };
  svg.onmouseleave = () => { $("tooltip").style.display = "none"; };
}

function esc(s) { const e = document.createElement("span"); e.textContent = s; return e.innerHTML; }
