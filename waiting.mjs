// Once a week: who has written in one of my public repositories and is still waiting for me? One open issue lists
// them; it is rewritten every week, gets a comment when somebody new appears (GitHub sends no notice for an edited
// body), and is closed when nobody waits. Issues, pull requests and discussions count, closed ones too if somebody
// wrote after the closing.
import { appendFileSync } from 'node:fs';

const REPO = process.env.GITHUB_REPOSITORY;
const OWNER = REPO.split('/')[0];
const DAYS = 7;
const GIVEN_UP = 365; // after a year an answer helps nobody
const TITLE = '有人在等你回复';
const LABEL = 'waiting';
// Repositories made after this date should carry the baseline settings; the older ones were sorted by hand.
const SINCE = '2026-12-24';

async function api(path, init = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  if (!response.ok) throw new Error(`GitHub API ${init.method || 'GET'} ${path}: ${response.status}`);
  return response.json();
}

const said = 'createdAt author { login __typename }';
const thread = (inside = '', more = '') => `nodes { number title url closedAt ${said} ${more}
  comments(last: 10) { nodes { ${said} ${inside} } } }`;
const recent = 'first: 25, orderBy: { field: UPDATED_AT, direction: DESC }';
const query = `query($owner: String!) { user(login: $owner) {
  repositories(first: 100, privacy: PUBLIC, isFork: false, isArchived: false, ownerAffiliations: OWNER) {
    pageInfo { hasNextPage }
    nodes { name createdAt defaultBranchRef { name }
      issues(${recent}) { ${thread()} }
      pullRequests(${recent}) { ${thread('', `reviews(last: 10) { nodes { ${said} } }`)} }
      discussions(${recent}) { ${thread(`replies(last: 5) { nodes { ${said} } }`)} } } } } }`;
const { data, errors } = await api('/graphql', { method: 'POST', body: JSON.stringify({ query, variables: { owner: OWNER } }) });
if (errors) throw new Error(errors.map((error) => error.message).join('; '));
const { nodes: repos, pageInfo } = data.user.repositories;
if (pageInfo.hasNextPage) throw new Error('More than 100 repositories: this check needs paging');

const human = (author) => author?.__typename !== 'Bot';
const days = (when) => Math.floor((Date.now() - Date.parse(when)) / 86_400_000);
const lines = [];
for (const repo of repos) {
  for (const item of [...repo.issues.nodes, ...repo.pullRequests.nodes, ...repo.discussions.nodes]) {
    const words = [item, ...(item.reviews?.nodes ?? []), ...item.comments.nodes.flatMap((comment) => [comment, ...(comment.replies?.nodes ?? [])])]
      .filter((entry) => human(entry.author))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    // whatever others wrote after my last word, or after the closing, is unanswered; the wait starts with the first of it
    const mine = words.findLastIndex((entry) => entry.author?.login === OWNER);
    const first = words.slice(mine + 1).find((entry) => !item.closedAt || entry.createdAt > item.closedAt);
    if (!first || days(first.createdAt) < DAYS || days(first.createdAt) > GIVEN_UP) continue;
    // redirect.github.com, because a direct link would show up in their thread as a mention
    const link = item.url.replace('https://github.com/', 'https://redirect.github.com/');
    lines.push([days(first.createdAt), `- ${days(first.createdAt)} 天：[${repo.name} #${item.number}](${link}) ${item.title.replace(/[[\]<>@#`]/g, ' ').slice(0, 80)}`]);
  }
}
lines.sort((a, b) => b[0] - a[0]);

const bare = [];
for (const repo of repos.filter((candidate) => candidate.createdAt >= SINCE && candidate.defaultBranchRef)) {
  const rules = await api(`/repos/${OWNER}/${repo.name}/rules/branches/${encodeURIComponent(repo.defaultBranchRef.name)}`);
  if (!rules.some((rule) => rule.type === 'deletion')) bare.push(`- ${repo.name}：加进 fleet.toml，再跑 ./fleet.py apply ${repo.name}`);
}

const parts = [];
if (lines.length) parts.push(`这些人等了 ${DAYS} 天以上：\n\n${lines.map(([, text]) => text).join('\n')}`);
if (bare.length) parts.push(`新 repo 还没套基础设置：\n\n${bare.join('\n')}`);
const body = parts.join('\n\n');
const [open] = await api(`/repos/${REPO}/issues?state=open&labels=${LABEL}&per_page=1`);
const send = (path, method, payload) => api(`/repos/${REPO}/issues${path}`, { method, body: JSON.stringify(payload) });
if (body && !open) await send('', 'POST', { title: TITLE, labels: [LABEL], body: `${body}\n\n每周一更新，都回了会自动关闭。` });
else if (body) {
  const fresh = body.split('\n').filter((line) => line.startsWith('- ') && !open.body.includes(line.match(/\]\(.+?\)/)?.[0] ?? line));
  await send(`/${open.number}`, 'PATCH', { body: `${body}\n\n每周一更新，都回了会自动关闭。` });
  if (fresh.length) await send(`/${open.number}/comments`, 'POST', { body: `这周新增：\n\n${fresh.join('\n')}` });
} else if (open) await send(`/${open.number}`, 'PATCH', { state: 'closed', state_reason: 'completed' });

const summary = `${repos.length} 个公开 repo。${body || '没有人在等。'}`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
