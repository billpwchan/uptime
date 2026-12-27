# uptime

Every ten minutes a GitHub Actions run fetches each site from outside its host. A site that fails three
attempts in a row (20 s apart) gets an issue labelled `down`, which GitHub sends as an email and a mobile
notification; while it stays down the issue gets a comment every three hours, and once it answers again the
issue is closed with the length of the outage.

The sites live in the repository secret `SITES`, a JSON list:

```json
[{ "name": "example", "url": "https://example.com/", "expect": [200] }]
```

`expect` lists the statuses that count as up (a redirect or an auth wall is a fine answer for some sites);
redirects are not followed. Logs, run summaries and issues show only the `name`.

Files that a job makes anew every day are in [`daily.json`](daily.json): `{year}` and `{day}` in the address stand for
the date `behind` days ago, so a job that stopped shows up as a file that isn't there.

Cloudflare's Bot Fight Mode answers GitHub's runners with 403 at the edge. A site behind it has to be checked on a
hostname that reaches its host directly, or have the mode turned off.

GitHub's own schedule, asked for every ten minutes, comes about every five hours (median over two weeks), so
something else has to start the runs. [`trigger/`](trigger) is a Cloudflare Worker whose clock does it, with a
fine-grained token that can only run this repository's actions:

```sh
cd trigger
npx wrangler@4 login
npx wrangler@4 deploy
npx wrangler@4 secret put GITHUB_TOKEN
```

Until it is deployed, a launch agent on an always-on Mac (`~/Library/LaunchAgents/local.uptime.dispatch.plist`,
`StartInterval` 600) runs `gh workflow run check.yml --repo billpwchan/uptime`. Runs never overlap (one concurrency
group).

The optional secret `BEATS` lists jobs that report in when they finish: `[{ "name": "nightly", "day": "2026-12-24", "bad": 0, "due": "2026-12-28T23:30:00Z" }]`. The job rewrites it after each run; no report by `due`, or `bad` above zero, opens an issue.

Run it by hand with `gh workflow run check.yml`. To try a change locally:
`SITES="$(cat sites.json)" GITHUB_REPOSITORY=owner/repo GITHUB_TOKEN=... node check.mjs`.
