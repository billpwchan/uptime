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

Cloudflare's Bot Fight Mode answers GitHub's runners with 403 at the edge. A site behind it has to be checked on a
hostname that reaches its host directly, or have the mode turned off.

GitHub's own schedule runs far less often than every ten minutes on a new repository, so a launch agent on an
always-on Mac (`~/Library/LaunchAgents/local.uptime.dispatch.plist`, `StartInterval` 600) runs
`gh workflow run check.yml --repo billpwchan/uptime`; runs never overlap (one concurrency group).

Run it by hand with `gh workflow run check.yml`. To try a change locally:
`SITES="$(cat sites.json)" GITHUB_REPOSITORY=owner/repo GITHUB_TOKEN=... node check.mjs`.
