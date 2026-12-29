## What you get

Usage shows how much of each AI account you already pay for is used, and when each window resets. It reads the accounts on this machine, the same ones the pi CLI's `/usage` reads:

- Claude subscriptions and API keys (Pi's login or the Claude Code CLI)
- ChatGPT sign-ins (Codex)
- Google Antigravity accounts
- OpenCode Go keys, including several keys under one provider
- Mistral keys and their plan budgets
- Devin accounts
- GitHub Actions minutes when enabled

## How it works

The numbers are asked at each provider with the credentials already stored on this machine, read-only. Every account shows its windows with the percent left, the reset time and the same green, yellow and red thresholds the pi CLI uses. A provider whose sign-in expired or whose answer could not be read says so on its own row, without hiding the accounts that did answer.

In bb, the plugin adds a **Usage** entry to the sidebar footer and the Provider usage page, which publish the same accounts as a `provider-usage.v1` resource so bb draws them in its own Provider usage card and adds the tightest window to the start page. In Pi Roam, the side panel shows the open chat's account and window closest to its limit, `/usage` opens the full list, and the same page lists every account.

## Requirements

You need at least one account already signed in for the pi CLI or Claude Code on the machine where the app or its server runs. The plugin makes read-only requests to the providers' own usage endpoints; it never writes an auth file and never shows a token or a key in the interface or logs. An account without a subscription window (an API key with no plan budget) says so instead of drawing an empty bar.
