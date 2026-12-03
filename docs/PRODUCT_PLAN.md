# Mr Prompt — Product Plan

As of Dec 3, 2026. Exported from the live doc: https://claude.ai/artifact/SfbsDPwt58h5v9CanKxcaa

> Snapshot note: this export was taken before the week-1 fixes. "Where the product is today" still lists the release blockers as open; most are now fixed. See `NEXT_WEEK_PLAN.md` for the current status.

## Summary

Mr Prompt turns one rough line into a prompt that gets the right answer the first time, inside the AI tool people already use. It is a Chrome extension: type a line or press Alt+P, check the details, press Insert.

**Promise:** the right answer on the first try, with fewer retries and fewer tokens.

**Finished means:** a person installs it from the Chrome Web Store, gets a better prompt in under 10 seconds without reading instructions, and keeps using it a month later. No known security holes, no lost text, and no wrong answers served from cache.

The plan has four phases: harden what exists (2 weeks), private beta (4 weeks), public v1.0 launch, then grow with optional sync and a team plan.

## The problem and who has it

Most people write one vague line to an AI, get a generic answer, then spend several retries adding the context they skipped. Each retry costs time, and on paid plans it costs tokens or message limits.

| Who | What they do with AI | Their pain | What Mr Prompt gives them |
| --- | --- | --- | --- |
| Everyday user (student, job seeker) | Emails, resumes, study help | Does not know what to tell the AI | Tap a task, get a complete prompt |
| Professional (marketer, writer, analyst) | Posts, reports, slides daily | Retypes the same context every time | Remembers their usual audience, tone and format |
| Developer | Code, bugs, cloud setup | Answers miss the language or setup | Asks the one missing detail, then a precise prompt |
| Teacher | Lessons, worksheets | Time spent rephrasing | Ready lesson-plan prompts by age and length |
| Cost-conscious user | Paid API or capped plans | Retries burn credits | Fewer retries, cached repeats, short prompts |

**Evidence to collect:** none of these pains is measured yet. The beta should confirm them with 20 user interviews and retry counts before and after.

## Where the product is today

The core works in code and passes 47 unit tests, but it has never been run end to end in Chrome and it has known bugs that block a release.

**Built**

- Chrome extension (v0.1.0): Alt+P fix in any text box, a builder panel, Saved list, settings, 7 AI providers (OpenAI, Anthropic, Gemini, xKiro, custom, Ollama, LM Studio) and a Basic mode with no key.
- Local agent pipeline: Intent, Prompt, Critic and Recommender, plus on-device memory and a behaviour profile (opt-in).
- PromptCraft, a separate VS Code extension (v1.2.0) that suggests prompts from your code.
- An untracked TypeScript server written by another session. It is not part of the chosen design.

**Not built**

- Real AI rankings: "Best AI for this" uses sample data.
- Chrome Web Store listing, onboarding, privacy policy, support page.
- Accounts, sync between devices, payments, analytics.

**Blocks a release** (from the code review)

1. The server leaks its API key and lets anyone read or delete user memory.
2. The extension's server mode sends the user's API key over plain HTTP.
3. The cache can return a prompt with the wrong facts (Friday vs Monday) and can store empty answers.
4. AI calls have no timeout, so Alt+P can spin forever.
5. Anthropic calls likely fail without the browser-access header; switching provider keeps the OpenAI model name.
6. Insert can overwrite the wrong text box; two quick chip taps can show an older result.
7. VS Code extension: a repo's settings can redirect the API key, the webview can be script-injected, and `.env` files can be sent as context.
8. Many new files are untracked, so a commit would break CI.

## Principles and success metrics

The north star is **prompts inserted per weekly active user**: it counts prompts people trusted enough to use, not prompts generated.

**Principles**

1. Two or three actions, never more. One question at most, only when an essential detail is missing.
2. Private by default. Memory is opt-in, stays on the device, and can be viewed and deleted.
3. Never make things worse. Undo always works; nothing is inserted into the wrong box; a cached answer is never wrong.
4. Spend tokens only when they add value. No AI call for what keywords, templates or the cache can do.
5. Works without a key. Basic mode is useful on its own.

**Metrics** (targets are proposals for the beta, to be reset once there is real data)

| Metric | Target | How it is measured |
| --- | --- | --- |
| Prompts inserted per weekly active user | 5 or more | Insert and Copy events |
| Insert rate (inserted or copied ÷ made) | 60% or more | Same events |
| "Didn't work?" rate | Under 10% | Didn't-work events ÷ made |
| Time from typing to Insert | Under 10 seconds | Timestamps in the popup |
| AI calls per prompt | Under 1.2 on average | Pipeline call count |
| Week-4 retention | 30% or more | Active in week 4 ÷ installed |
| Store rating | 4.5 or more | Chrome Web Store |

All measurement needs opt-in, anonymous analytics, which is not built yet.

## Scope for v1.0

v1.0 ships the Chrome extension alone, local-first, with the user's own key or Basic mode. The VS Code extension and any server come after.

| Feature | Priority | Why |
| --- | --- | --- |
| Fix every release-blocking bug listed above | Must | Trust: no leaks, no wrong or lost text |
| Alt+P fix and 2–3 action builder with chips | Must | The core promise |
| Basic mode with no key | Must | First use works before any setup |
| First-run onboarding: try it on a sample line in 30 seconds | Must | Most installs never open settings |
| Provider setup with model presets per provider and a working connection test | Must | Today's setup fails on model names |
| Exact-match cache and AI call timeouts | Must | Token saving without wrong answers |
| Real "Best AI" rankings with source and date, refreshed monthly | Must | Sample data cannot ship to users |
| Privacy policy, store listing, support page | Must | Required for the Chrome Web Store |
| Opt-in memory (usual details, usual tasks, favourite AI) | Should | The "gets better the more you use it" reason to stay |
| Opt-in anonymous analytics for the metrics | Should | Needed to know if it works |
| Works in Edge and Brave (same Chromium build) | Should | Free reach |
| More languages in the interface | Later | After demand is shown |
| Sync across devices (FastAPI + pgvector server) | Later | Needs accounts, auth and a security review |
| Team plan: shared prompt library | Later | The paid tier |
| PromptCraft VS Code extension security fixes and Marketplace release | Later | Separate product, separate launch |

## Architecture

![Mr Prompt architecture: local-first pipeline, optional sync later](images/architecture.png)

Each step stops as early as it can: a cache hit ends the request with no AI call, and the AI is reached only for unclear requests and for writing. The sync server stays out of v1.0.

## Roadmap

![Roadmap: 4 phases, 3 gates](images/roadmap.png)

Dates are proposals: each phase starts only when the gate before it passes, so a failed gate moves everything after it.

## Business model and pricing

Recommended: free forever for individuals with their own key, and paid only for what costs money to run. Prices are proposals to test in the beta.

| Tier | Price (proposal) | What it includes | Our cost |
| --- | --- | --- | --- |
| Free | $0 | Everything in v1.0, own key or Basic mode, on-device memory | Near zero: no server |
| Pro | About $4 a month | No key needed (we pay the AI calls, with a monthly cap), sync across devices, larger prompt library | AI calls + hosting |
| Team | About $8 per user a month | Shared prompt library, admin controls, usage insights | Hosting + support |

Pro and Team need the server, accounts and payments, so they start after v1.0. Until then, the free tier builds the user base and the evidence.

## Go-to-market and launch

Launch where people already struggle with prompts, and let the before-and-after speak.

1. **Private beta (4 weeks, 30–50 users):** friends, classmates, colleagues, one community per persona. Weekly check-in, 20 interviews, fix the top 5 issues each week.
2. **Store listing:** a 30-second video of one rough line becoming a prompt, three screenshots, and a plain privacy summary ("your key and memory stay on your device").
3. **Public launch:** Product Hunt, relevant Reddit and Discord communities, LinkedIn and X posts showing real before-and-after prompts.
4. **Content loop:** a weekly "prompt of the week" post per persona, made with Mr Prompt.
5. **Word of mouth:** a "Share this prompt" link on the result screen (later).

Gate to go public: insert rate of 60% or more and no open release-blocking bug during the last two beta weeks.

## Risks and open decisions

| Risk | Effect | Mitigation |
| --- | --- | --- |
| AI tools add their own prompt helpers | Less reason to install | Win on working across every AI site, memory, and the "best AI" pick |
| Chat sites change their text editors | Insert or Alt+P breaks | Per-site tests on ChatGPT, Claude and Gemini before each release; Copy as fallback |
| Users will not bring an API key | Only Basic mode gets used | Make Basic mode good; Pro tier with no key later |
| A privacy incident | Loss of trust, store removal | Local-first, no key ever leaves the device, security review before any server |
| Rankings go stale or look biased | Recommendations ignored | Cite source and date, refresh monthly |

**Decisions for the owner**

- [ ] What happens to the TypeScript `server/`: move it to its own branch (recommended), fix it, or delete it.
- [ ] Cache: exact match only (recommended) instead of fuzzy match.
- [ ] Where the real AI rankings come from, and who refreshes them monthly.
- [ ] Whether PromptCraft (VS Code) stays in this repo or becomes its own product.
- [ ] Pricing for Pro and Team, to test in the beta.
- [ ] Product name for the store: "Mr Prompt" or something else.

## Next two weeks

Goal: a build you can hand to 30 beta users without a known bug that leaks data or loses text.

**Week 1: make it safe and correct**

- [ ] Decide on `server/` and remove the extension's server mode from the main branch
- [ ] Exact-match cache keyed on provider, model and checks; never cache empty or failed answers
- [ ] 25-second timeout on every AI call; the working card always clears
- [ ] Anthropic browser header; model presets per provider
- [ ] Insert into the focused box; ignore stale responses from quick chip taps
- [ ] A test for each bug fixed; commit every file CI needs so CI goes green

**Week 2: make it usable by strangers**

- [ ] Manual test on ChatGPT, Claude, Gemini and Perplexity, with and without a key
- [ ] First-run onboarding with a sample line
- [ ] Replace sample rankings with a sourced, dated list
- [ ] Privacy policy and support page; store listing draft and screenshots
- [ ] Opt-in anonymous analytics for the metrics
- [ ] Recruit the first 30 beta users
