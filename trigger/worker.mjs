// Cloudflare's clock starts the check every ten minutes. GitHub's own schedule, asked for the same, comes about
// every five hours. GITHUB_TOKEN is a fine-grained token that can do one thing: run the actions of this repository.
const RUN = 'https://api.github.com/repos/billpwchan/uptime/actions/workflows/check.yml/dispatches';

export default {
  async scheduled(controller, env) {
    const answer = await fetch(RUN, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'uptime-trigger',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}: ${await answer.text()}`);
  },
};
