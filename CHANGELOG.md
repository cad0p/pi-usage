# Changelog

All notable changes to this project will be documented in this file.

## [0.14.0] - 2026-12-31

<!-- USER-EDITABLE SECTION START -->
**Everything says how much is used.** `piquota`, `piquota auth status` and Pi Roam's Usage panel said "33% left"; now they say "67% used", as pi's `/usage` already did, and a bar fills as you use it. A colour means one thing, how full: green under 50%, amber from 50 to 80%, red over 80%. "Used up" and 100% appear only when nothing is left.

**New: Pi Roam's Usage panel says which window is which.** Every window that can still be used is a row with its name (5 hours, week, month), how much is used and when it renews. An account that is used up is one line, and so is an API key.

- **A line on each bar** shows how much of the window's time is gone. A bar that ends before it has some to spare; with a bar past it, at this pace, the window runs out before it renews.
- **Which account to use first:** one sentence names the account whose week or month has the most unused compared with even use, from 25 points on. It never names an API key or a money budget.
- English and German. A page that is open during the update needs a reload.

**New: used-up accounts are noted for your chats.** After a read it makes anyway, pi-usage writes which accounts are used up, and until when, to `~/.pi/agent/used-up/`, one small file each. pi-fallback-provider reads them in its versions after 0.3.0: a chat then asks a used-up account once and goes on, where it used to try four times. No new request, no token and no e-mail address in them.

**Fixed: History in Pi Roam went on without your new answers.** In 0.13.0, once every chat had been read, new answers were counted in four chats only, and a few empty or unreadable chats could hold up all the others. Now every chat is read again when it has something new. The page also no longer says how many chats the whole server has.

**Antigravity's windows say how long they last:** `piquota --json` has `windowSeconds` for its 5 hours, day and week.
<!-- USER-EDITABLE SECTION END -->

### ⚙️ Miscellaneous Tasks

- A new build starts pi-config's own-packages run (closes #98)


## [0.13.0] - 2026-12-29

<!-- USER-EDITABLE SECTION START -->
**New: History in Pi Roam's Usage sheet.** See each piercloud's own chats by day or month for the last 7, 30 or 90 days, grouped by model with tokens, cost and chat counts. It reads each session store read-only and never reads chat text. Costs use providers' list prices; on a subscription plan, that is not money you paid.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A window at its reset says "resetting now", not "resetsting now" (closes #86)


## [0.12.0] - 2026-12-29

<!-- USER-EDITABLE SECTION START -->
**New: it's also a Pi Roam plugin.** `pi-roam plugin install npm:@cad0p/pi-usage` shows the plan limits and resets of this machine's accounts in the side panel and with `/usage`.

**New providers, by themselves when their key or sign-in is there:**

- **Mistral:** the monthly budgets and the plan, for the key pi already has. That means two requests to `api.mistral.ai` when the numbers are refreshed. A key that isn't allowed to see usage shows the plan and says so.
- **Devin:** the daily and weekly share, read from pi-devin's own file. Nothing is sent to Devin.

**What you must know if you come from 0.11.6:**

- **The first account is `#1` everywhere.** In `piquota --json`, `piquota stats --json` totals and the Omarchy records its name was an empty text before. A script that looks for the empty name must look for `#1`. Your saved history is read as before.
- **An API key beside a Claude or Codex sign-in is no longer an error.** `anthropic-1-api` and `openai-codex-1-api` come with `ok: true`, no windows and a note, because a pay-as-you-go key has no limits to show.
- **`piquota` in a pipe has no colours**, nor with `NO_COLOR` set. `--no-color` works as before.
- **The first run counts this machine's token history once more**, so it's slower.

Also new: the Omarchy bar plugin installs from GitHub with `omarchy plugin add https://github.com/cad0p/pi-usage --enable`. If you have the linked one, remove it first: both use the same name.
<!-- USER-EDITABLE SECTION END -->

### 🚀 Features

- Mistral quota from the billing API (closes #36)
- Devin quota from pi-devin's snapshot (closes #37)
- *(mistral)* Keys of one organisation share one row (closes #49)
- *(omarchy)* Install the bar plugin from GitHub (closes #51)
- *(piercloud)* The same package runs in a piercloud slice, fed by the model relay (closes #53)

### 🐛 Bug Fixes

- Base account is #1, label column fits, API-key sibling is not down (closes #38, closes #39, closes #40)
- *(cli)* Cut coloured rows by visible width; colour follows the terminal (closes #46)
- *(release)* Signed pc-v release with pc.json, and the Provider usage page (closes #55)
- *(release)* The pc release is the reproducible archive and its sha256, with no signature and no secret (closes #57)
- *(pc)* The home card answers a sentence in every state, and the no-key one says where the key is set (closes #59) ([#60](https://github.com/cad0p/pi-usage/pull/60))
- *(bb)* No surface draws the relay's model-call count, and a key with no plan says so ([#62](https://github.com/cad0p/pi-usage/pull/62))

### 💼 Other

- /usage in Pi Roam, for every account (closes #63)


## [0.11.6] - 2026-11-03

<!-- USER-EDITABLE SECTION START -->
`/usage` refreshes inside pi with no CLI child, each provider on its own, and every key works under the kitty keyboard protocol.

- **In-process refresh:** `/usage` runs the engine inside pi instead of spawning `piquota`, so it paints in about 0.35 s and `r` finishes in under a second. Each provider updates on its own, so a slow one never holds the others back. The token-stats scan runs in a worker thread and never blocks the TUI. The systemd timer still uses the read-only CLI.
- **Logins stay valid:** inside pi, Claude and Codex tokens come from pi's own `getProviderAuth`, which renews them under pi's lock exactly as when you use the model. Antigravity, which pi 1.5 no longer resolves, keeps its renewed token in memory for its lifetime; nothing is written back.
- **Kitty keyboard protocol (Ghostty, kitty, foot):** arrows, Esc, Enter, Tab, Space and every legend key work in their CSI-u form on both tabs. Key releases never act, repeats do. A drift test compares the decoder with the installed pi-tui matcher.
- **History all-time counts today once**, and an all-time figure that lags behind the month files is shown dimmed with a note instead of disappearing.
- **Antigravity header:** no repeated project, and no false "token expired" while the account works.
<!-- USER-EDITABLE SECTION END -->

### 🚀 Features

- In-process /usage refresh, each provider on its own (closes #26)

### 🐛 Bug Fixes

- History all-time counts today once; Antigravity header without the false expiry (closes #29)
- *(extension)* /usage keys work under the kitty keyboard protocol (closes #33)


## [0.11.5] - 2026-11-03

<!-- USER-EDITABLE SECTION START -->
A fullscreen `/usage` with browsable history, and a refresh about three times faster.

- **Fullscreen `/usage`:** bare `/usage` opens a view like `/context`. It paints at once from the last report (`refreshing …` until the new one lands, then `updated HH:MM`), keeps an always-visible key legend, folds provider sections, and scrolls with the arrows, `j`/`k`, PgUp/PgDn, `g`/`G` and the mouse wheel. Rows wrap instead of being clipped, so resets stay visible at 64 columns. Folds, page and month persist for the pi session; `esc`/`q` leaves a clean editor.
- **History:** `tab` (or `1`/`2`) switches to month history: days, models and per-account tokens, `←`/`→` and `[`/`]` walk the months, and today merges from the live report exactly once. Backed by the new read-only `piquota stats --json [--month YYYY-MM]`.
- **No invented `#1`:** the unnumbered base account carries no suffix on any surface.
- **Faster refresh:** a provider's accounts are queried in parallel (default 8, `PI_QUOTA_ACCOUNT_CONCURRENCY` 1–32): a forced refresh went from ~2.9 s to ~1.0 s, OpenCode Go's 14 keys from ~3.8 s to ~0.9 s.
- **User-Agent:** every request sends `pi-usage/<version> (+https://github.com/cad0p/pi-usage)` instead of Node's generic `node` (Antigravity keeps its CLI agent).
<!-- USER-EDITABLE SECTION END -->

### 🚀 Features

- Fullscreen /usage with month history; no invented "#1" (closes #21, closes #22)

### ⚡ Performance

- Query a provider's accounts in parallel; send the package User-Agent (closes #23)


## [0.11.4] - 2026-11-03

<!-- USER-EDITABLE SECTION START -->
Token history, a scrolling bar panel, and Antigravity from Pi's own login.

- **Token stats from Pi's sessions:** tokens by day and by model per provider and account, read from `~/.pi/agent/sessions` with no extra credential. Incremental (a warm run reads only appended bytes) and durable: finished days are frozen into `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-usage/` (`totals.json` + `tokens-YYYY-MM.json`) and survive session deletion and cache loss. Shown in `/usage` and in the Omarchy records; `piquota stats` inspects the history.
- **AI Usage bar plugin (`cad0p.pi-usage`):** looks like Omarchy's Agents panel, but every provider is a collapsible section of one scrolling panel, multi-account providers list every window of every account, and tokens by day and by model are drawn as in the built-in. `install.sh --omarchy-plugin` links it from the pi package, so `pi update` updates it.
- **No more writes into other Omarchy plugins:** `piquota omarchy` stopped copying provider marks into every `~/.config/omarchy/plugins/*/assets`.
- **`/usage` glance:** bare `/usage` closes on the next prompt or a second `/usage` (`/usage panel` still pins), and each account line shows session, week and month.
- **Antigravity:** read from Pi's `google-antigravity` login (the legacy `antigravity` key still works).
- `docs/verification.md`: the checklist every change follows.
<!-- USER-EDITABLE SECTION END -->

### 🚀 Features

- *(local)* Token stats by day and by model from Pi's session files (closes #16)
- *(omarchy)* AI Usage bar plugin, every provider a collapsible section (closes #18)

### 🐛 Bug Fixes

- *(extension)* /usage glance closes on the next prompt; every window per account (closes #9)
- *(auth)* Read Antigravity from Pi's google-antigravity login (closes #12)

### 📚 Documentation

- Add the verification checklist every change follows (closes #14)


## [0.11.3] - 2026-11-02

<!-- USER-EDITABLE SECTION START -->
First fix release of the fork. With Claude Code uninstalled, Claude now reads Pi's own login instead of a dead Claude Code store, and `/usage` shows every OpenCode Go account.

- **Claude source:** `auto` passes over an expired Claude Code token when Pi's `anthropic` login is fresh, and adds a warning naming the switch. `PI_QUOTA_CLAUDE_SOURCE=claude-code` still pins the CLI store. The report cache is keyed by the Claude source setting, so a switch refetches.
- **Multi-account panel:** a provider with several accounts is one header plus one line per account (its fullest window, or `key rejected` / `no Go plan`), rendered as a component so Pi's ten-line widget cap no longer truncates it.
- **Summary:** `OP-Go: 7/14 ok · lowest 24% (#7)` instead of account #1's number.
- `piquota --version` reads `package.json`.
<!-- USER-EDITABLE SECTION END -->

### 🐛 Bug Fixes

- /usage live bugs — dead Claude store, truncated panel, account-#1 summary (closes #5)


