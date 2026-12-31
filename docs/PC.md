# pi-usage in a piercloud slice

The same package that gives Pi `/usage` and the Omarchy panel also runs inside a piercloud tenant slice, as two halves released with one tag:

| part | path | runs in | what it does |
| --- | --- | --- | --- |
| manifest | `pc.json` | the slice's converge | name, version, the durable entry and its tools, the bb entry, the authority it needs, the one-line disclosure for the tenant's opt-in card |
| durable half | `durable/index.js` | pc-agentd (pi-durable Harness, user `pc-agent`) | the tool `provider_usage`: the agent can answer "how much of my plan is left"; and pc-agentd's `usage` op, which the bb half asks |
| bb half | `bb/` | bb's server (user `pc-bb`) and the bb app | publishes each account that reports usage as a `provider-usage.v1` resource, as the pi CLI lists them, so bb's own **Provider usage** card (the sidebar footer's chart icon, and Settings, Installed plugins, Provider usage) shows every plan's windows; for the account a new chat starts on it adds one line to the home page with the tightest window, and the **Provider usage** page (`/plugins/pi-usage/usage`, the nav panel the Featured card opens) with every window, its bar and its reset |

The home page's **Usage** card never draws a heading with nothing under it: every state answers a sentence (`bb/home-line.js`, one function the test runs the live bodies through). A slice with no model key draws "No model is chosen yet. Set one under Pi (durable), Configuration, Model." — the wording of the page that sets it, whose headings are exactly "Pi (durable)", "Configuration", "Model". A route that does not answer draws "Usage could not be read just now; reload this page to try again.", and before the first answer the card draws "Reading your model relay…". The server's own reason ("The sign-in expired; sign in again.") is the line whenever it sends one.
| shared parser | `src/pc/relay-usage.js` | both halves | turns the relay's answer into pi-usage's `QuotaResult` by running the same provider parsers the laptop runs (`src/providers/*.js`) |

`bb/lib/` is a byte copy of the modules the bb half reaches (bb installs a path plugin by copying its directory, so it cannot import `../src`). `npm run pc:vendor` refreshes it and `npm run pc:check` fails on drift; the release archive is built by `scripts/pack-pc.sh`, which runs the check first.

Pi Roam from npm isn't a piercloud: `scripts/pack-roam.sh --folder` packs `roam/` for it with the files of `roam/plain/` in place of the same ones here. `ask.mjs` there runs the CLI's engine from the package's own `src/`, in a short process beside Pi Roam's server, and that engine reads the machine's own credentials. On a slice nothing starts it: `ask.mjs` is in neither archive, and `bb/lib` and `roam/lib` don't have the engine. (The bb archive's `src/` carries the engine, as it always did; no slice half imports it.)

## Release

Every calver release `v<version>` gets a sibling release `pc-v<version>` at the same commit carrying `pi-usage-<version>-pc.tar.gz` and its `.sha256`. The archive is reproducible from the tag, and pc-tenant pins its exact sha256 and checks it before it unpacks anything. There is no signature and no release key (Pier, 2026-12-15: "A GitHub secret should not be required for any of this"). The manifest is `pc.json`.

## Where the numbers come from

An account is either on **pc-model-relay** or behind the secret gate (below). Whichever has it is the only one that holds its credential; no page, app or agent does. On the relay, the credential is whatever the tenant gave it: an API key pasted in Settings, Model, or a provider sign-in from the "Which AI do you already use?" step (Claude Pro/Max, ChatGPT Plus/Pro, GitHub Copilot). Either way it lives in the slice's OpenBao record `secret/pc-tenant/models/active`, and the relay is its only reader.

So the relay makes the provider's usage request itself and answers the numbers:

- admin socket `GET /v1/usage` (root and `pc-model-admin`, which includes `pc-bb`): the answer with the account label the person signed in as;
- model socket `GET /.pc-model-relay/usage` (`pc-agent`): the same numbers, no account label.

| active record | provider read the relay makes | credential it uses |
| --- | --- | --- |
| Claude sign-in | `GET api.anthropic.com/api/oauth/usage` | the access token (renewed first if near expiry) |
| ChatGPT sign-in | `GET chatgpt.com/backend-api/wham/usage`, and `GET …/wham/rate-limit-reset-credits` when it has usage resets (their dates) | the access token and the `chatgpt-account-id` |
| GitHub Copilot sign-in | `GET api.github.com/copilot_internal/user` | the GitHub token (not the short-lived Copilot token) |
| Mistral key | `GET api.mistral.ai/v1/billing/subscription` and `/budget` | the key |
| Anthropic key | none (an API key has no plan windows) | none |
| any other row | none ("this provider reports no usage") | none |

What the card shows is the provider's own numbers: the plan's windows with a whole percent and the time to reset. The relay's call count is **not** drawn on any surface (pier, 2026-12-23: the home card answered a Claude API key with "20 model calls through your relay", a counter that restarts with the relay — so it measures the relay's uptime, not the person's plan). A provider with no percentage to show gets one sentence instead, the same words on the card, bb's pane and its sidebar: "Claude: paid per use with your API key." for a key (its windows are empty by design, see the row above), and "no usage limits were reported" when the provider answered and sent nothing this page can measure. The relay keeps no spend budget of its own: what limits a tenant is the provider's plan or the key's own budget.

### Accounts behind the secret gate

An account that left the relay is asked about at its provider, by the laptop's own reader for that provider (`src/providers/`), and the slice's secret gate swaps the account's stand-in for the key on the way out, so nothing here holds a key.

- **Pi Roam**: `roam/gate.ts` takes the accounts and their stand-ins from the files Pi Roam's own model calls use (`/etc/pi`).
- **bb and the agent's tool**: the durable half asks inside pc-agentd, through `host.gate` (pc-tenant `pc-agentd/src/gateread.ts`). pc-agentd puts the stand-in in and lets a read go to the account's own provider alone. bb gets the numbers from pc-agentd's `usage` op, so pc-bb never holds a stand-in.

`src/pc/gate-usage.js` answers in the relay's shape and keeps the relay's rules: one minute per answer (five for Claude, 30 s after a failure, after a 429 five minutes or as long as the provider says, up to 30, which a refresh by hand doesn't cut short), 15 s for a refresh by hand, 10 s per call, and the last numbers of a provider that doesn't answer. Accounts still on the relay come from its answer. A slice without a relay shows the gate's accounts alone.

GitHub Copilot isn't asked this way: its quota needs the long-lived GitHub token, which the gate lets out only to be traded for a short one. Without the relay it says "This provider reports no usage."

## Threat model

**Assets.** The model credential (an API key, or an OAuth access + refresh token pair); the account label (an email or a GitHub login); the usage numbers.

**Who holds the credential.** pc-model-relay for its accounts, the secret gate for its own. Neither half of this extension, nor pc-agentd, nor bb, nor the page ever receives it: there is no verb on either socket that returns it, and the usage verb adds none. The extension holds no key and reads no `auth.json`, which the extensions decision forbids in a slice.

**What a request can choose.** Nothing that reaches the provider. pc-agentd's `usage` op takes one flag (`fresh`), and the tool takes no input. The addresses are the ones in `src/providers/`, and pc-agentd refuses a read at any other site than the account's own provider, so the stand-in goes nowhere else. That stops mistakes, not a hostile extension: one runs as pc-agentd's own user, which can read the stand-ins (never a key). On the relay: The usage verb takes no body and one flag (`refresh=1`). The URL, the method, the headers and which credential is used are code constants per row in the relay (`agent/internal/modelrelay/usage.go`), dialled through the relay's public-address dial guard (R-PUB) with redirects refused. The usage hosts are the providers' own and are the same organisations the credential already goes to (Copilot's quota document is on `api.github.com`, which the Copilot sign-in already dials).

**What leaves the relay, and `gate-usage.js`.** The provider's JSON passes an allowlist before it is answered: only the field names pi-usage's parsers read, only numbers, booleans, null and single-line strings of at most 64 characters, to a bounded depth and width. A provider that echoes a token, an id or an email in an unlisted field or a long string has it dropped. The relay's Go tests feed it a provider answer that echoes the access token and an email and assert neither survives, and that no token reaches an answer or a log line. The relay never logs a response body: one line per read with the provider and the HTTP status text.

**Agent side.** The model socket is the side a prompt can steer. Through it an agent can learn the plan's percentages and reset times, which is the point of the tool, and nothing else: no account label, no credential, no URL. It cannot use the verb to send anything to a provider: it has no input.

**Abuse as a poller.** Each answer is cached per record for 60 s (five minutes for Claude, 30 s after a failure, after a 429 five minutes or as long as the provider says, up to 30) and a forced refresh is honoured at most every 15 s and never in that last pause, so neither socket can turn the relay into a provider poller that gets the person's account flagged. The bb server adds its own 15 s floor and 60 s cache in front.

**Renewal.** A sign-in near expiry is renewed through the relay's existing `fresh()` path before the usage read, exactly as before a model call, and the rotated pair is written back with the same compare-and-set. A failed renewal is reported as "expired"; it never falls back to another credential.

**The bb half.** It runs as `pc-bb`, inside the slice's gate, and reads the admin socket's usage verb. pc-bb could already set and delete the key; it gains a read of numbers, not of the key. The browser page reads only bb's own route and rpc; it never sees anything the server did not choose to answer.

**Not covered.** A provider changing its usage document's shape shows as "no usage limits were reported", never as 0 %. A provider restricting third-party use of a subscription token affects model calls and usage reads alike; the card then says the provider refused.
