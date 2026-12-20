# Dashboard Redesign, Phase 7: Remaining Screens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every screen without a mockup (Settings, Billing, admin, the agent bridge page, sign-in and sign-up, legal pages, onboarding, the setup wizard, quota notices, dialogs, the shared UI kit and the styleguide) follows the new design with its layout kept, the emails follow the palette, and the brand-named colour tokens are gone.

**Architecture:** No new screens and no layout changes: each area is restyled to the rules below and its copy brought in line, one reviewable task per area. Plan wording gets one source (`lib/plan.ts`). The last task migrates every remaining brand-named colour class to semantic tokens, deletes the tokens no file uses, adds a lint rule so they cannot return, restyles the email templates and rewrites the design section of the root `CLAUDE.md`.

**Tech Stack:** Next.js 15, React 18, Tailwind 3.4, Clerk v6, vitest + Testing Library; FastAPI email templates (`string.Template`), pytest golden files.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md` (decision 2 "restyled, layout kept"; "Known gaps"). Visual reference for the rules: `docs/design-directions/merged.html` (buttons `.btn`, `.btn.quiet`, `.link`, `.lead`, `.panel`, the sidebar `.foot`). Roadmap: `2026-12-20-dashboard-redesign-roadmap.md`. Consumes Phase 1 (`AppShell`, `SidebarNav`, `Wordmark`, the tokens `status-sent`, `status-sent-bg`, `status-wait`, `font-display`) by the names its plan defines.

## The rules every task applies

- Headings in `font-display` (Bricolage, weight 700, `-0.02em`); everything else Hanken.
- Buttons are ink: `Button variant="primary"` (ink fill) for the one main action, `secondary` (hairline, ink text) otherwise, text buttons for minor actions. No icons with arrows, no coloured fills.
- Colour for status only: green (`status-sent` on `status-sent-bg`) for sent / connected / done; terracotta (`status-wait`) for a problem or something in progress. Everything else is ink, soft (`muted-foreground`), `muted`, `secondary`, `border`.
- Hairline borders (`border-border`), radius `rounded-card` / `rounded-control`; no `shadow-card`, `shadow-raised` or `shadow-lg` on cards and panels (dialogs keep `shadow-modal`, they float).
- No all-caps labels, no `tracking-wider`; sentence case for headings, buttons and badges.
- "transcribed", never "OCR"; the legal pages' text (`app/legal/privacy`, `app/legal/terms`) is legal copy and is not changed, only their layout.

## Decisions taken in this plan

- **Plan wording:** one function, `planLabel(tier, isBeta)`, returns "Beta", "Free", "Pro" or "Enterprise". Settings shows it as the value of a "Plan" row; Billing heads its first card "{label} plan". This replaces "FREE" and "Beta Tier".
- **Pro:** the card says "Pro", "Not available yet" in soft text, and keeps its price; `PRO_TIER.launchDate` is deleted.
- **Quota notices** point to `/billing` with "See plans" instead of "Upgrade to Pro" (there is nothing to upgrade to yet). The exceeded dialog lists Notion, Obsidian and Todoist instead of Readwise, which is not built.
- **Badge** keeps its API; `solid` loses uppercase and letter spacing; tones map to status tokens (below).
- **A lint rule** (`brand-token`) rejects class names built from `terracotta`, `amber`, `sage`, `soft-cream` or `warm-` outside the exempt landing files, so removed tokens cannot come back.
- **Email cards** lose their shadow for a hairline border, like the dashboard; callouts lose their coloured left edge.
- **Dev-auth mode** shows plain links "Settings", "Billing" and "Admin" in the sidebar foot where the account menu would be.

## Global Constraints

- Commit directly on branch `redesign` in `/Users/gottino/Code/rmirror-redesign`. Stage files by path; never stage untracked files you did not create. No push, no PR. Commit with the personal (gmail) git identity; check `git config user.email` before the first commit. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Backend commands run in `backend/` through `poetry run`. Before every backend commit: `poetry run ruff check .` and `SECRET_KEY=test-only-key poetry run pytest -x -q --ignore=test_notion_properties.py`, both green.
- Dashboard commands run in `dashboard/`. Before every dashboard commit: `npm test` (7 known failures under local Node 25 in the apiClient / useApiToken tests are pre-existing; nothing else may fail), `npm run lint` (includes the design lint), and the build as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_test_$(printf 'example.clerk.accounts.dev$' | base64)" NEXT_PUBLIC_API_URL=https://rmirror.io npm run build`.
- Colour only through token classes. `EXEMPT` in `design/check-styles.mjs` keeps exactly `app/page.tsx`, `components/MacWindowFrame.tsx`, `app/styleguide/page.tsx`; nothing is added.
- The landing page (`app/page.tsx`, `components/MacWindowFrame.tsx`) is not touched.
- Blocking calls stay off the event loop (`run_off_loop`); this phase adds none.
- No secrets in code, logs, commits or chat.
- No endpoint or route changes. The root `CLAUDE.md` changes in Task 6 only (design section).
- Restyle tasks are verified by the existing tests staying green, `npm run lint`, the build, and component tests where behaviour or copy changes. Each task ends with screenshots at 1440 px and 375 px of the screens it touched, compared with the mockup's sidebar and buttons.

## Review Focus

1. A beta user on the free tier opens Settings and then Billing: both say "Beta", from the same function (Tasks 2 and 3).
2. A brand-named class such as `bg-terracotta-light` added anywhere outside the landing files: `npm run lint` fails (Task 6).
3. Local development with dev-auth mode (no Clerk account menu): Settings, Billing and Admin are still reachable from the sidebar (Task 5).
4. An admin alert of severity "warning" and every email button: the warning uses `status-wait`, no button has a terracotta glow, no template uses a removed token (Task 6).
5. A signed-in page still loading on a 375 px phone: the top bar and menu button are there, because loading renders inside the shell, and the shell fills the visible height (`h-dvh`) (Task 5).

## File Structure

| Area | Files |
|---|---|
| UI kit | `components/ui/Button.tsx`, `Badge.tsx`, `Card.tsx`, `Input.tsx`, `Modal.tsx`, `PageHeader.tsx`, `components/Skeleton.tsx`, `app/styleguide/page.tsx`, `app/styleguide/ModalDemo.tsx` |
| Quota and dialogs | `components/QuotaDisplay.tsx`, `QuotaWarning.tsx`, `QuotaExceededModal.tsx`, `ProTierInfoCard.tsx`, `DeleteNotebookModal.tsx`, `TermsAcceptanceModal.tsx`, `lib/constants.ts`, `lib/plan.ts` (create) |
| Account pages | `app/settings/page.tsx`, `app/billing/page.tsx`, `app/admin/waitlist/page.tsx`, `app/admin/waitlist/AdminUsersTab.tsx` |
| Onboarding | `components/OnboardingChecklist.tsx`, `app/dashboard/components/SetupWizard.tsx`, `components/AgentStatusPanel.tsx` |
| Frame | `components/shell/AppShell.tsx`, `components/shell/SidebarNav.tsx`, `app/layout.tsx` (Clerk appearance), `app/sign-in/[[...sign-in]]/page.tsx`, `app/sign-up/[[...sign-up]]/page.tsx`, `app/legal/layout.tsx`, `app/agent/page.tsx`, the `Suspense` fallbacks of `app/dashboard/page.tsx` and `app/notebooks/[id]/page.tsx` |
| Tokens and email | `design/tokens.json`, `design/contrast-pairs.json`, `design/check-styles.mjs`, generated `app/tokens.css` and `../backend/app/templates/email/tokens.json`, `../backend/app/templates/email/*.html`, `../backend/app/utils/email.py`, `../backend/tests/fixtures/email_golden/*`, `CLAUDE.md` (root) |

All dashboard paths are under `dashboard/`.

---

### Task 1: UI kit and styleguide

**Files:**
- Modify: the UI kit files above
- Test: `dashboard/__tests__/components/ui/ui.test.tsx` (update the Badge cases)

**Interfaces:**
- Produces: unchanged component APIs. Badge tone classes:

| tone | soft | solid |
|---|---|---|
| `success` | `bg-status-sent-bg text-status-sent` | `bg-status-sent text-primary-foreground` |
| `warning`, `danger` | `bg-muted text-status-wait` | `bg-status-wait text-primary-foreground` |
| `neutral` | `bg-muted text-muted-foreground` | `bg-secondary text-foreground` |
| `brand` | `bg-secondary text-foreground` | `bg-primary text-primary-foreground` |

Button: `primary` stays ink; `danger` becomes `bg-status-wait text-primary-foreground hover:brightness-90`; `danger-soft` becomes `border-input bg-background text-status-wait hover:bg-muted`. Card: no shadow. CardInset: `bg-muted`, no border. PageHeader: no sticky bar fill or bottom border; title `font-display text-[30px] font-bold leading-none tracking-tight` (the Phase 1 headline style), subtitle soft. Input: hairline `border-input`, ink focus ring (`focus:ring-ring`). Skeleton: `bg-secondary`. The styleguide page shows the new tokens by role (ink, soft, paper, chrome, raised, line, sent, wait) and drops the brand swatches.

- [ ] **Step 1: Update the failing tests**

```tsx
// ui.test.tsx (Badge)
it('uses the status colours for success', () => {
  render(<Badge tone="success">Sent</Badge>);
  expect(screen.getByText('Sent').className).toContain('bg-status-sent-bg');
  expect(screen.getByText('Sent').className).toContain('text-status-sent');
});
it('is never upper case, solid or not', () => {
  render(<Badge tone="success" solid>Active</Badge>);
  expect(screen.getByText('Active').className).not.toMatch(/uppercase|tracking-wider/);
});
it('uses terracotta text for a problem', () => {
  render(<Badge tone="danger">Failed</Badge>);
  expect(screen.getByText('Failed').className).toContain('text-status-wait');
});
```

Add a contrast pair `primary-foreground` on `status-sent` (4.5) and on `status-wait` (4.5) to `design/contrast-pairs.json`.

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- ui tokens`
Expected: FAIL on the Badge cases.

- [ ] **Step 3: Implement** the class changes and the styleguide.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build` (build command as in Global Constraints).
Expected: green apart from the known failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/ui dashboard/components/Skeleton.tsx dashboard/app/styleguide dashboard/design/contrast-pairs.json dashboard/__tests__/components/ui/ui.test.tsx
git commit -m "feat(design): UI kit in ink and status colours, no card shadows"
```

---

### Task 2: Plan wording, quota notices and dialogs

**Files:**
- Create: `dashboard/lib/plan.ts`
- Modify: `components/QuotaDisplay.tsx`, `QuotaWarning.tsx`, `QuotaExceededModal.tsx`, `ProTierInfoCard.tsx`, `DeleteNotebookModal.tsx`, `TermsAcceptanceModal.tsx`, `lib/constants.ts`
- Test: `dashboard/__tests__/lib/plan.test.ts` (create); `__tests__/components/QuotaDisplay.test.tsx`, `QuotaWarning.test.tsx`, `QuotaExceededModal.test.tsx`, `ProTierInfoCard.test.tsx` (update copy)

**Interfaces:**
- Produces:

```ts
// lib/plan.ts
export type PlanLabel = 'Beta' | 'Free' | 'Pro' | 'Enterprise';
export function planLabel(tier: string | null | undefined, isBeta: boolean | undefined): PlanLabel;
```

`planLabel`: `pro` → Pro, `enterprise` → Enterprise (case-insensitive); anything else → Beta when `isBeta`, else Free.

Copy (old → new):

| Where | Old | New |
|---|---|---|
| QuotaDisplay heading | `OCR Quota` | `Pages transcribed` |
| QuotaDisplay state | `Available` / `Near limit` / `Quota exhausted` (upper case) | `Available` / `Almost used up` / `Used up` (sentence case; `status-wait` for the last two) |
| QuotaDisplay stats | `pages used this month`, `{n} remaining` | `transcribed this month`, `{n} left` |
| QuotaWarning near | `Approaching Quota Limit`; `You've used {used} of {limit} free pages ({p}%). Only {n} pages remaining this month.` | `Most of this month’s pages are used`; `{used} of {limit} pages transcribed this month. {n} left.` (`1 left`) |
| QuotaWarning exhausted | `Free Tier Quota Exhausted`; body about OCR | `This month’s pages are used up`; `New pages still sync and wait. They are transcribed and sent on from {reset date}.` |
| QuotaWarning actions | `Upgrade to Pro` / `View Upgrade Options`; `View quota details` | `See plans` (both states, `/billing`); `View quota details` unchanged |
| QuotaExceededModal list | ✓/✗ items with `OCR transcription is paused`, `Integrations (Notion, Readwise) are paused` | `Your notebooks keep syncing.`, `Original pages stay available.`, `Transcription waits until {reset date}.`, `Sending to Notion, Obsidian and Todoist waits too.` (no glyphs) |
| ProTierInfoCard | `Pro Tier`, badge `Coming Soon`, `Launching {date}`, `Expected Pricing` | `Pro`, soft line `Not available yet`, no launch line, `Expected price` |
| constants `PRO_TIER.features` | `500 pages/month OCR transcription` (and the `(16x more!)` variant) | `500 pages transcribed a month` |
| DeleteNotebookModal | `{n} pages with OCR text`; `…OCR quota will be consumed again.`; `Delete Permanently` | `{n} pages and their transcripts`; `…transcribing them again uses this month’s pages again.`; `Delete for good` |
| TermsAcceptanceModal | `Terms & Privacy Policy`, `Accepting...` | `Terms and privacy policy`, `Accepting…` |

Glyphs (`AlertTriangle` and similar) may stay as ink or `status-wait` icons; banners lose amber and terracotta fills (`bg-muted`, hairline border).

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/plan.test.ts
it.each([
  ['free', true, 'Beta'], ['free', false, 'Free'], [null, true, 'Beta'], [undefined, undefined, 'Free'],
  ['pro', true, 'Pro'], ['Enterprise', false, 'Enterprise'],
])('planLabel(%s, %s) is %s', (tier, beta, label) => expect(planLabel(tier, beta)).toBe(label));
```

```tsx
// QuotaWarning.test.tsx (update)
expect(screen.getByText('Most of this month’s pages are used')).toBeInTheDocument();
expect(screen.getByText('24 of 30 pages transcribed this month. 6 left.')).toBeInTheDocument();
expect(screen.getByText('See plans').closest('a')).toHaveAttribute('href', '/billing');
// QuotaDisplay.test.tsx: 'Almost used up', 'Used up', '15 left', /transcribed this month/
// QuotaExceededModal.test.tsx: 'Sending to Notion, Obsidian and Todoist waits too.'; queryByText(/Readwise|OCR/) is null
// ProTierInfoCard.test.tsx: heading 'Pro'; 'Not available yet'; queryByText(/Launching/) is null
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- plan Quota ProTier`
Expected: FAIL.

- [ ] **Step 3: Implement** `lib/plan.ts`, the copy and the restyle; delete `launchDate` from `PRO_TIER`.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`; `grep -rn "OCR" components lib` finds nothing.
Expected: green apart from the known failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/plan.ts dashboard/lib/constants.ts dashboard/components/QuotaDisplay.tsx dashboard/components/QuotaWarning.tsx dashboard/components/QuotaExceededModal.tsx dashboard/components/ProTierInfoCard.tsx dashboard/components/DeleteNotebookModal.tsx dashboard/components/TermsAcceptanceModal.tsx dashboard/__tests__
git commit -m "feat(dashboard): one plan name, quota notices and dialogs in the new words"
```

---

### Task 3: Settings, Billing and admin

**Files:**
- Modify: `app/settings/page.tsx`, `app/billing/page.tsx`, `app/admin/waitlist/page.tsx`, `app/admin/waitlist/AdminUsersTab.tsx`
- Test: `dashboard/__tests__/app/account-pages.test.tsx` (create)

**Interfaces:**
- Consumes: `planLabel` (Task 2); `useQuota` (`quota.is_beta`); `getAccountDataSummary` (`subscription`).

Settings: the "Subscription" row becomes "Plan" with `planLabel(dataSummary?.subscription, quota?.is_beta)` as plain text (no solid badge); the export description says "transcripts as text files" instead of "OCR text files"; sections are hairline-bordered blocks with `font-display` headings; the delete-account action keeps its confirmation flow and becomes `Button variant="danger"`. Billing: first card heading `{planLabel(null, quota?.is_beta)} plan`, feature line `200 pages transcribed a month` (beta) / `30 pages transcribed a month`; the quota block reuses `QuotaDisplay`. Admin: tables with hairline rows, status words as `Badge` (approved: success; pending: neutral; rejected: danger), no upper-case headers. Each page's loading state renders inside its `AppShell` (they already do; keep it).

- [ ] **Step 1: Write the failing tests**

```tsx
// __tests__/app/account-pages.test.tsx (mock useQuota with is_beta true, getAccountDataSummary with subscription 'free', AppShell as a passthrough)
it('Settings shows the plan as "Beta"', async () => {
  render(<SettingsPage />);
  expect(await screen.findByText('Plan')).toBeInTheDocument();
  expect(screen.getByText('Beta')).toBeInTheDocument();
  expect(screen.queryByText(/^free$/i)).toBeNull();
});
it('Billing heads the card "Beta plan" and has no launch date', () => {
  render(<BillingPage />);
  expect(screen.getByRole('heading', { name: 'Beta plan' })).toBeInTheDocument();
  expect(screen.queryByText(/Launching|March 2026/)).toBeNull();
  expect(screen.getByText('200 pages transcribed a month')).toBeInTheDocument();
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- account-pages`
Expected: FAIL.

- [ ] **Step 3: Implement** the three pages.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`.
Expected: green apart from the known failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/app/settings/page.tsx dashboard/app/billing/page.tsx dashboard/app/admin/waitlist dashboard/__tests__/app/account-pages.test.tsx
git commit -m "feat(dashboard): Settings, Billing and admin restyled; one plan name"
```

---

### Task 4: Onboarding checklist, setup wizard, agent status

**Files:**
- Modify: `components/OnboardingChecklist.tsx`, `app/dashboard/components/SetupWizard.tsx`, `components/AgentStatusPanel.tsx`
- Test: `__tests__/components/SetupWizard.test.tsx`, `__tests__/components/AgentStatusPanel.test.tsx` (must stay green; update only copy that changes), `dashboard/__tests__/components/OnboardingChecklist.test.tsx` (create)

Copy: `Complete OCR first` → `Transcribe a page first`; `We'll OCR your pages so you can search your notes and copy text from your handwriting.` → `Your pages are transcribed so you can search your notes and copy text from your handwriting.`; `OCR complete` → `First page transcribed`; `Set up \u2192` → `Set up`; every other `→`, `ArrowRight` and `ExternalLink` icon on a button or link is removed. Steps: done steps show a `status-sent` tick and soft text, the active step ink, later steps soft; the card loses `shadow-raised`. The wizard keeps its steps and logic; its step indicator is ink dots, its download button `primary`.

- [ ] **Step 1: Write the failing test**

```tsx
// OnboardingChecklist.test.tsx
it('speaks of transcribing, never OCR, and has no arrows', () => {
  render(<OnboardingChecklist steps={getDefaultOnboardingSteps({ hasOcr: false, hasNotion: false })} onDismiss={vi.fn()} />);
  expect(document.body.textContent).not.toMatch(/OCR|→/);
  expect(screen.getByText('Transcribe a page first')).toBeInTheDocument();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- OnboardingChecklist`
Expected: FAIL.

- [ ] **Step 3: Implement** the three components.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`.
Expected: green apart from the known failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/OnboardingChecklist.tsx dashboard/app/dashboard/components/SetupWizard.tsx dashboard/components/AgentStatusPanel.tsx dashboard/__tests__/components
git commit -m "feat(dashboard): onboarding checklist and setup wizard restyled"
```

---

### Task 5: Shell leftovers, sign-in, legal and the agent page

**Files:**
- Modify: `components/shell/AppShell.tsx`, `components/shell/SidebarNav.tsx`, `app/layout.tsx`, `app/sign-in/[[...sign-in]]/page.tsx`, `app/sign-up/[[...sign-up]]/page.tsx`, `app/legal/layout.tsx`, `app/agent/page.tsx`, `app/dashboard/page.tsx` (`DashboardLoading`), `app/notebooks/[id]/page.tsx` (`Suspense` fallback)
- Test: `dashboard/__tests__/components/shell/AppShell.test.tsx` (extend)

- `AppShell` root: `h-dvh` instead of `h-screen`.
- `SidebarNav` dev-auth mode: where it shows "Dev mode" today, show links "Settings" (`/settings`), "Billing" (`/billing`) and "Admin" (`/admin/waitlist`), soft, one per line.
- Loading: `DashboardLoading` and the notebook page's `Suspense` fallback render `<AppShell>` with the existing `Skeleton` lines inside instead of a bare full-screen spinner (`border-terracotta` goes).
- Clerk appearance: `card` hairline border without `shadow-lg`; `formButtonPrimary` ink; headings `font-display`; `colorPrimary` the `primary` token (as today, through the existing constant).
- Sign-in and sign-up pages: the `Wordmark` above the Clerk card on `bg-background`.
- Legal layout: header with the `Wordmark` linking to `/`, nav links soft, hairline border, no card fill; content width unchanged.
- `/agent` bridge page: `Wordmark` instead of `/rm-icon.png`, panels without `shadow-lg`, hairline border, ink buttons; its states and logic unchanged.

- [ ] **Step 1: Write the failing tests**

```tsx
// AppShell.test.tsx (extend; mock isDevAuthMode -> true and window.location.hostname 'localhost')
it('offers Settings, Billing and Admin as links in dev-auth mode', () => {
  renderShell();
  expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  expect(screen.getByRole('link', { name: 'Billing' })).toHaveAttribute('href', '/billing');
  expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin/waitlist');
});
it('fills the visible viewport height', () => {
  const { container } = render(<AppShell><p /></AppShell>);
  expect(container.firstElementChild).toHaveClass('h-dvh');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- AppShell`
Expected: FAIL.

- [ ] **Step 3: Implement** the changes listed above.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build && npm run test:e2e` (the Playwright specs cover sign-in and must not regress).
Expected: green apart from the known failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/shell dashboard/app/layout.tsx dashboard/app/sign-in dashboard/app/sign-up dashboard/app/legal/layout.tsx dashboard/app/agent/page.tsx dashboard/app/dashboard/page.tsx "dashboard/app/notebooks/[id]/page.tsx" dashboard/__tests__/components/shell/AppShell.test.tsx
git commit -m "feat(dashboard): loading inside the shell, dev-mode links, sign-in, legal and agent pages"
```

---

### Task 6: Remove brand-named tokens; emails; design docs

**Files:**
- Modify: `design/tokens.json`, `design/contrast-pairs.json`, `design/check-styles.mjs`, every dashboard file the migration below touches, `../backend/app/templates/email/*.html`, `../backend/app/utils/email.py` (`send_admin_alert` severity colours), `CLAUDE.md` (root, "Design System")
- Generated (commit them): `app/tokens.css`, `../backend/app/templates/email/tokens.json`, `../backend/tests/fixtures/email_golden/*`
- Test: `dashboard/__tests__/design/check-styles.test.ts` (extend), `backend/tests/unit/test_email_golden.py` (extend)

**Interfaces:**
- Produces: lint rule `{ id: 'brand-token', message: 'brand-named colour token; use a semantic token' }` matching a Tailwind colour utility (`bg|text|border|ring|divide|outline|decoration|fill|stroke|from|via|to|placeholder|accent|caret|shadow`) followed by `-(terracotta|amber|sage|soft-cream|warm-)…`, applied to every non-exempt file.

Migration of remaining uses (run `grep -rnoE -- "-(terracotta|amber|sage|soft-cream|warm-)[a-z-]*" app components lib` after Tasks 1 to 5 and Phases 4 to 6; expected leftovers are few): `terracotta*` → `status-wait` for problems and progress, else `primary` / `foreground`; `sage*` → `status-sent` / `status-sent-bg`; `amber*` → `status-wait` text on `muted`; `soft-cream` → `background`; `warm-charcoal` → `foreground`; `warm-gray*` → `muted-foreground`.

Then delete from `tokens.json` every brand-named token that no file in `app/`, `components/`, `lib/` or the email templates uses. The landing page needs exactly `terracotta`, `warm-charcoal`, `warm-gray`, `sage-green`, `amber-gold` and `soft-cream`; keep those six (their usage notes become "Landing page only (`app/page.tsx`); do not use elsewhere.") and delete `terracotta-deep`, `terracotta-hover`, `terracotta-light`, `terracotta-highlight`, `warm-gray-light`, `amber-deep`, `amber-gold-light`, `amber-gold-lighter`, `sage-deep`, `sage-green-light`, `sage-green-lighter`. Remove the contrast pairs of deleted tokens (`sage-deep`, `amber-deep`, `warm-gray-light`). Run `npm run tokens`.

Emails (templates use `${t_<token>}`):
- Buttons: drop `box-shadow: 0 4px 12px ${t_terracotta_highlight}`; the fill stays `${t_primary}` with `${t_primary_foreground}` text.
- Cards: `box-shadow: ${t_shadow_md}` becomes `border: 1px solid ${t_border}`.
- Neutral callouts (welcome, agent nudge, feedback request, first transcription, invite approved, Notion nudge): `background-color: ${t_muted}`, no left border.
- `first_sync_celebration`: callout on `${t_status_sent_bg}`, its heading `${t_status_sent}`, no left border.
- `quota_warning`: the number in `${t_status_wait}`; the bar fill `${t_foreground}` on `${t_border}`; callout `${t_muted}`, no left border.
- `quota_exceeded`: callout `${t_muted}` with its heading in `${t_status_wait}`, no left border.
- `first_ocr_celebration_snippet`: the quote rule `border-left: 3px solid ${t_border}` (a quotation mark, not a status).
- `email.py` admin severities: `info` → `status-sent`, `warning` → `status-wait`, `error` → `foreground`, `critical` → `status-wait`.
- Regenerate the golden files with `UPDATE_EMAIL_GOLDEN=1 poetry run pytest tests/unit/test_email_golden.py` and look at the rendered emails (the golden `.html` files open directly in a browser; the main checkout's `.claude/launch.json` has an `email-fixtures` config, which the worktree does not) before committing.

Root `CLAUDE.md` "Design System" is rewritten to: palette roles by token name, with the hex values copied from `design/tokens.json` at the time of writing (ink `foreground` on paper `background`, chrome `muted`, raised `secondary`, soft text `muted-foreground`, lines `border`; green `status-sent` on `status-sent-bg` = sent / connected; terracotta `status-wait` = being transcribed or a problem); fonts (Bricolage Grotesque headings, `font-display`; Hanken Grotesk everything else; loaded with `next/font`); the rules from "The rules every task applies" above; where tokens live (`dashboard/design/tokens.json`, `npm run tokens`, `contrast-pairs.json`, the design lint with its `brand-token` rule and `EXEMPT` list); emails (`${t_<token>}`, golden files); the wordmark (`components/Wordmark.tsx`); the landing page's six kept tokens. The sentence "The agent's web pages still hardcode the old palette." stays.

- [ ] **Step 1: Write the failing tests**

```ts
// check-styles.test.ts (extend; and change the accepted example on the first case from bg-terracotta to bg-status-wait)
it('rejects brand-named colour tokens', () => {
  expect(ids('<div className="bg-terracotta-light text-sage-deep" />')).toEqual(['brand-token']);
  expect(ids('<div className="border-warm-gray" />')).toEqual(['brand-token']);
  expect(ids('<div className="bg-status-wait text-status-sent" />')).toEqual([]);
});
it('finds no problem in the app', () => { expect(checkAll()).toEqual([]); });   // existing case, must stay green
```

```python
# tests/unit/test_email_golden.py (extend)
REMOVED = ["t_terracotta", "t_amber", "t_sage", "t_soft_cream", "t_warm_"]

@pytest.mark.parametrize("template", sorted(p.name for p in TEMPLATE_DIR.glob("*.html")))
def test_template_uses_no_brand_tokens(template):
    text = (TEMPLATE_DIR / template).read_text(encoding="utf-8")
    assert not [name for name in REMOVED if name in text]
    assert "box-shadow: 0 4px 12px" not in text

def test_warning_alert_uses_the_wait_colour(sent):   # reuse the existing capture fixture
    ...  # send_admin_alert(..., severity="warning") -> html contains the status-wait value from tokens.json
```

(`TEMPLATE_DIR` is the folder the existing `test_template_takes_colours_from_the_design_tokens` parametrises over; reuse its name.)

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- check-styles` and `cd ../backend && poetry run pytest tests/unit/test_email_golden.py -q`
Expected: FAIL (rule missing; templates still use `t_terracotta`).

- [ ] **Step 3: Implement**: the lint rule, the class migration, the token deletion and `npm run tokens`, the templates and `email.py`, the golden files, the `CLAUDE.md` section.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build` in `dashboard/`; `poetry run ruff check . && SECRET_KEY=test-only-key poetry run pytest -x -q --ignore=test_notion_properties.py` in `backend/`; `grep -rnoE -- "-(terracotta|amber|sage|soft-cream|warm-)[a-z-]*" app components lib | grep -v "^app/page.tsx\|^components/MacWindowFrame.tsx"` finds nothing.
Expected: all green apart from the known dashboard failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/design dashboard/app/tokens.css dashboard/app dashboard/components dashboard/lib dashboard/__tests__/design backend/app/templates/email backend/app/utils/email.py backend/tests/unit/test_email_golden.py backend/tests/fixtures/email_golden CLAUDE.md
git commit -m "feat(design): brand-named tokens removed, emails in ink and status colours"
```

Stage the dashboard directories only after `git status` shows no untracked file you did not create under them; otherwise list the changed files by path.
