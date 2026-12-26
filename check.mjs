// Checks each site from outside its host and keeps one open issue per site that is down: opened when it goes
// down, a comment every few hours while it stays down, closed with the outage length when it answers again.
// SITES (a repository secret) is a JSON list of {name, url, expect}; logs and issues only ever show the name.
// daily.json, no secret, lists files made anew every day: {name, url, behind, expect}, where {year} and {day} in the
// address stand for the date `behind` days ago (UTC). Missing means the job that makes them has stopped.
// BEATS (a repository secret, optional) is a JSON list of {name, day, bad, due}: jobs on the owner's Mac that report
// in when they finish. No report by `due`, or a report with `bad` things to look at, opens an issue the same way.
import { appendFileSync, readFileSync } from 'node:fs';

const REPO = process.env.GITHUB_REPOSITORY;
const TOKEN = process.env.GITHUB_TOKEN;
const ATTEMPTS = 3;
const GAP_MS = 20_000;
const TIMEOUT_MS = 15_000;
const REMIND_MS = 3 * 3600_000;
const LABEL = 'down';

const sites = JSON.parse(process.env.SITES || '[]');
if (!Array.isArray(sites) || sites.length === 0) throw new Error('SITES is empty or not a JSON list');
for (const { behind, url, ...file } of JSON.parse(readFileSync(new URL('daily.json', import.meta.url), 'utf8'))) {
  const day = new Date(Date.now() - behind * 86_400_000).toISOString().slice(0, 10);
  sites.push({ ...file, url: url.replace('{year}', day.slice(0, 4)).replace('{day}', day) });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hkt = (when) =>
  new Date(when).toLocaleString('zh-CN', { timeZone: 'Asia/Hong_Kong', hour12: false }) + ' HKT';
const span = (ms) => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
};

async function probe(site) {
  const started = Date.now();
  try {
    const response = await fetch(site.url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': `uptime-check (+https://github.com/${REPO})` },
    });
    await response.body?.cancel();
    const expected = site.expect ?? [200];
    return { ok: expected.includes(response.status), detail: `HTTP ${response.status}`, ms: Date.now() - started };
  } catch (error) {
    // Only the error class or code: a message can carry the hostname.
    const detail = error?.name === 'TimeoutError' ? `${TIMEOUT_MS / 1000} 秒无响应` : error?.cause?.code || error?.name || 'error';
    return { ok: false, detail, ms: Date.now() - started };
  }
}

async function check(site) {
  let result;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt > 0) await sleep(GAP_MS);
    result = await probe(site);
    if (result.ok) break;
  }
  return { name: site.name, ...result };
}

async function github(path, init = {}) {
  const response = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  if (!response.ok) throw new Error(`GitHub API ${init.method || 'GET'} ${path}: ${response.status}`);
  return response.status === 204 ? null : response.json();
}

const title = (result) => (result.beat ? `${result.name} 要看一眼` : `${result.name} 无法访问`);
const beats = JSON.parse(process.env.BEATS || '[]').map(({ name, day, bad, due }) => {
  const late = Date.now() > Date.parse(due);
  const detail = late ? `最后一次报到是 ${day}，之后该来的没有来：机器没开、没联网，或任务自己停了` : bad ? `${day} 跑过了，有 ${bad} 件事要看` : `${day} 正常`;
  return { name, beat: true, ok: !late && !bad, detail, ms: 0 };
});
const results = [...(await Promise.all(sites.map(check))), ...beats];
const open = await github(`/issues?state=open&labels=${LABEL}&per_page=100`);
const now = Date.now();

for (const result of results) {
  const issue = open.find((candidate) => candidate.title === title(result));
  if (!result.ok && !issue) {
    await github('/issues', {
      method: 'POST',
      body: JSON.stringify({
        title: title(result),
        labels: [LABEL],
        body: result.beat
          ? `${result.detail}。\n\n细节在本机日志里。下次正常报到后这个 issue 会自动关闭。`
          : `${hkt(now)} 起从外部连续 ${ATTEMPTS} 次（间隔 ${GAP_MS / 1000} 秒）都没有得到预期回应：${result.detail}。\n\n恢复后这个 issue 会自动关闭。`,
      }),
    });
  } else if (!result.ok && now - Date.parse(issue.updated_at) >= REMIND_MS * (result.beat ? 8 : 1)) {
    await github(`/issues/${issue.number}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: `${result.beat ? '还没恢复' : '仍然无法访问'}（已 ${span(now - Date.parse(issue.created_at))}）：${result.detail}。` }),
    });
  } else if (result.ok && issue) {
    await github(`/issues/${issue.number}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: `${hkt(now)} 恢复，中断约 ${span(now - Date.parse(issue.created_at))}。` }),
    });
    await github(`/issues/${issue.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
  }
}

const rows = results.map((result) => `| ${result.name} | ${result.ok ? '正常' : result.beat ? '要看' : '无法访问'} | ${result.detail} | ${result.ms} ms |`);
const summary = ['| 站点 | 状态 | 回应 | 用时 |', '| --- | --- | --- | --- |', ...rows].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
