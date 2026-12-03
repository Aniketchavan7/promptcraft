# Mr Prompt — Next Week Plan

As of Dec 3, 2026. Week 1 (make it safe and correct) is done in code except the commit. Week 2 (make it usable by strangers) is next.

## Week 1 status: make it safe and correct

| Task | Status | Notes |
| --- | --- | --- |
| Remove the extension's server mode | Done | No server option, no `localhost:8787` permission, no server step in CI. The extension sends the API key only to the user's AI provider. `server/` itself is untouched; its fate is still the owner's decision. |
| Exact-match cache keyed on provider, model and checks; never cache empty or failed answers | Done | "before Friday" vs "before Monday" is now a test that must miss. |
| 25-second timeout on every AI call; the working card always clears | Done | The on-page card turns into an error after 40 seconds. |
| Anthropic browser header; model presets per provider | Done | Switching provider switches the model; a leftover OpenAI model name is replaced automatically. Gemini key moved from the URL to a header. |
| Insert into the focused box; ignore stale responses from quick chip taps | Done | Buttons are also disabled during a rewrite; an empty prompt is never inserted. |
| A test for each bug fixed | Done | 57 tests pass on Node 18 and 22 (was 47). |
| Commit every file CI needs so CI goes green | Waiting for the owner | A clean copy of the needed files passes all CI steps. Nothing is committed yet. |

Not covered by automated tests (needs the manual test in week 2): Insert into the focused box, the 40-second working-card error, the disabled buttons, dropping stale responses.

## Week 2: make it usable by strangers

Goal: a build you can hand to 30 beta users without a known bug that leaks data or loses text.

- [ ] **Manual test in Chrome** on ChatGPT, Claude, Gemini and Perplexity, with and without a key:
    - type a line → result with chips → Insert lands in the focused box
    - Alt+P replaces the text and Undo restores it
    - the same line twice → second answer says "From memory · no AI call"
    - switch provider in settings → model switches, Test the connection works
    - memory on → "Your usual" appears after a few prompts; settings can view, delete and clear it
- [ ] **First-run onboarding:** on install, open a short page that runs one sample line so the user sees the result in 30 seconds.
- [ ] **Real "Best AI" rankings:** replace the sample data in `data.js` with a sourced, dated list, and decide who refreshes it monthly.
- [ ] **Store readiness:** privacy policy, support page, store listing draft, three screenshots and a 30-second video.
- [ ] **Opt-in anonymous analytics** for the success metrics (insert rate, "Didn't work?" rate, AI calls per prompt, week-4 retention).
- [ ] **Recruit the first 30 beta users**, one community per persona.

## Decisions still open

- [ ] `server/`: move it to its own branch (recommended), fix it, or delete it.
- [ ] Commit the week-1 work on `feature/mr-prompt-0.1.0`.
- [ ] Where the real AI rankings come from, and who refreshes them.
- [ ] Whether PromptCraft (VS Code) stays in this repo. Its security fixes (settings scope, secret storage, webview CSP, no `.env` context) are not started.
- [ ] Product name for the store.
