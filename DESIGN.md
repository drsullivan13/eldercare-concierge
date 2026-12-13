# Harbor family design guide

A family member should be able to open Harbor, describe a need in one sentence and see who will follow up.
Use **Today** as the visual reference for every family screen, from the first message to the latest update.

[Today in light mode](docs/design/landing-light.png) · [Today in dark mode](docs/design/landing-dark.png) · [Color](#color) · [Components](#components) · [Rollout](#rollout) · [Acceptance](#acceptance)

The reference is iOS commit `cd8d377`, especially `Harbor/HarborApp.swift` and `Harbor/RequestToday.swift`.
The rollout checklist follows the web tree at `9c3d230`. Values below are targets for both platforms, including screens that still use older styles.
**Protect the web intro at `/`.** Change color and typography only. Its composition takes precedence over general component dimensions.

## Principles

- **Make the welcome personal.** Warm linen, a small sunrise and a direct question say “We’re here to help.” Leave space for the answer.
- **Make the next step obvious.** A first-time visitor, often an older adult, should see one clear action and be able to read every choice.
- **Keep people connected.** Show the family’s own words, what Harbor received, who needs to act and where the next update will appear.
- **Edit for the moment.** Remove repeated instructions, ornamental cards and filler. Keep essential timing, privacy and consent information in view.

## Color

### Shared tokens

Use these opaque sRGB values exactly. The Swift column names members of `HarborStyle`. “Linen” means `ivory` in either appearance.
Names describe roles across appearances. In dark mode the canvas becomes warm charcoal and the main ink becomes pale.

| Swift          | CSS custom property      | Light     | Dark      | Role                                                         |
| -------------- | ------------------------ | --------- | --------- | ------------------------------------------------------------ |
| `ivory`        | `--harbor-ivory`         | `#FFF3EB` | `#211D20` | Linen canvas, gutters, safe areas and sheet background       |
| `paper`        | `--harbor-paper`         | `#FFFCFA` | `#322C2E` | Cards, form groups, fields and composer                      |
| `navy`         | `--harbor-navy`          | `#1F3342` | `#FFF4EB` | Headings, body, values and typed text                        |
| `secondaryInk` | `--harbor-secondary-ink` | `#475058` | `#CDC3BE` | Supporting copy, metadata, hints and placeholders            |
| `teal`         | `--harbor-teal`          | `#145653` | `#8CD2CA` | Primary action, links, focus, selection, wordmark and checks |
| `onAccent`     | `--harbor-on-accent`     | `#FFFFFF` | `#122826` | Text, icons and progress indicators on solid teal            |
| `clay`         | `--harbor-clay`          | `#A13F29` | `#FFAE89` | Sun, warm icons and small decorative accents                 |
| `dawn`         | `--harbor-dawn`          | `#FFD8BA` | `#482C27` | Center of the entry glow only                                |
| `rose`         | `--harbor-rose`          | `#FFDCE0` | `#4C2934` | In-home care suggestions and categories                      |
| `apricot`      | `--harbor-apricot`       | `#FFE1BF` | `#493320` | Moving and facility transitions                              |
| `sage`         | `--harbor-sage`          | `#D9EEE1` | `#213D36` | Household tasks, repairs and errands                         |
| `errorInk`     | `--harbor-error-ink`     | `#912727` | `#FFA69E` | Errors, invalid fields and destructive warnings              |

**One filled teal action per decision.** A link, selected chip or checked control can share teal without competing with that action.
Reserve clay for warmth. Use navy for prose. Never set small text in clay without verifying at least 4.5:1 on its actual background.
Reserve the three tints for categories. A rose row means care, a sage row means a task. Neither conveys urgency or success.

### Allowed contrast pairs

Each cell gives **light / dark** contrast against the column background, in ratios to 1. A dash means the role is unused there.
The dawn column tests the strongest point of the gradient. Never put text directly over the porch photograph.

| Foreground     | Ivory         | Paper         | Dawn         | Rose          | Apricot       | Sage          | Teal        |
| -------------- | ------------- | ------------- | ------------ | ------------- | ------------- | ------------- | ----------- |
| `navy`         | 11.97 / 15.37 | 12.76 / 12.63 | 9.80 / 11.65 | 10.29 / 11.58 | 10.42 / 10.91 | 10.72 / 10.86 | —           |
| `secondaryInk` | 7.54 / 9.63   | 8.04 / 7.91   | 6.17 / 7.29  | 6.48 / 7.26   | 6.56 / 6.83   | 6.75 / 6.80   | —           |
| `teal`         | 7.75 / 9.66   | 8.27 / 7.94   | 6.35 / 7.32  | 6.66 / 7.28   | 6.75 / 6.86   | 6.95 / 6.83   | —           |
| `clay`         | 5.91 / 9.25   | 6.31 / 7.60   | 4.84 / 7.01  | 5.08 / 6.97   | 5.15 / 6.56   | —             | —           |
| `errorInk`     | 7.64 / 8.88   | 8.15 / 7.29   | 6.25 / 6.73  | —             | —             | —             | —           |
| `onAccent`     | —             | —             | —            | —             | —             | —             | 8.45 / 8.98 |

Always switch the fill and its foreground together. Hard-coded white on night teal gives only **1.72:1**.
Paper against ivory is **1.07 / 1.22**. Use that quiet separation for grouping. Give controls an independent visible cue.

| Derived surface     | Foreground     | Light / dark  | Use                                 |
| ------------------- | -------------- | ------------- | ----------------------------------- |
| 12% teal over paper | `secondaryInk` | 6.63 / 6.06   | Disabled send arrow or button label |
| 12% teal over ivory | `navy`         | 9.90 / 11.86  | Family’s intake message             |
| 12% teal over ivory | `teal`         | 6.41 / 7.46   | Reply count on plain header         |
| 12% teal over dawn  | `teal`         | 5.30 / 5.70   | Reply count at peak glow            |
| 8% teal over ivory  | `navy`         | 10.56 / 13.03 | Harbor update body                  |
| 8% teal over ivory  | `teal`         | 6.84 / 8.19   | Harbor sender label                 |
| 8% teal over ivory  | `secondaryInk` | 6.65 / 8.16   | Harbor update time                  |

**Calculation.** Normalize each sRGB channel to 0–1. For overlays first mix encoded channels as `α × foreground + (1 − α) × base`.
Linearize each channel with `c / 12.92` through 0.04045, otherwise `((c + 0.055) / 1.055)^2.4`.
Use `L = 0.2126R + 0.7152G + 0.0722B`, then `(lighter L + 0.05) / (darker L + 0.05)`. Round only for display.
Follow [WCAG 2.2 text contrast](https://www.w3.org/TR/WCAG22/#contrast-minimum) and [non-text contrast](https://www.w3.org/TR/WCAG22/#non-text-contrast).
Require 4.5:1 for normal text, 3:1 for large text (18 pt regular or 14 pt bold) and 3:1 for essential graphics, control boundaries and focus indicators.
Aim for 4.5:1 even on display type. Check rendered states again when changing opacity, material, gradient or backdrop.

### Applying color

- **iOS** — Keep the adaptive `UIColor` provider and app-level `.tint(HarborStyle.teal)`. Apply ink to individual labels.
  On family forms hide the default scroll background, use ivory behind the list and paper for rows. Preserve native button roles, selection and sheets.
- **Web** — Declare the light properties in `src/app/globals.css`. Override **all twelve** with the dark column in `@media (prefers-color-scheme: dark)`.
  Set `color-scheme: light dark` on family surfaces. Remove forced light rendering there, including `.frame`. Check browser controls, autofill and the page behind overscroll.
- Use Next.js CSS Modules. In `concierge.module.css`, map `--surface` to ivory, `--panel` to paper, `--text` to navy and `--subtle` to secondaryInk.
  Map `--accent` and `--focus` to teal, `--on-accent` to onAccent, `--error` to errorInk and `--field-border` to secondaryInk.
  Use 20% secondaryInk for decorative rules. Resolve `--wash` and `--highlight` by purpose at each use. Remove marine, chartreuse, fixed white and blue focus overrides.
- Scope legacy global aliases and font changes to family pages. Keep staff `/admin/**`, staff consent and `src/components/admin` independent.
  Standalone family consent must include the same properties and media query in its own stylesheet.
- **Dawn** — On empty Today or an entry hero only, blend dawn at radius 0 to ivory at 310, centered at 35% across and 18% down.
  Use `radial-gradient(circle 310px at 35% 18%, var(--harbor-dawn), var(--harbor-ivory))` on web.
  Extend behind the iOS safe area. Switch to flat ivory after the first message and throughout review, receipts, account, lists and detail.

## Typography

Use New York via SwiftUI’s system serif for the welcome and page titles. On web use `ui-serif, "New York", Georgia, serif`.
Use the iOS system sans and `system-ui, -apple-system, "Segoe UI", sans-serif` on web for all working text, including buttons and the wordmark.
Set `--concierge-display` to the serif stack. Remove inherited Geist and tight negative tracking from family headings. Use normal letter spacing.

| Role                          | iOS text style · default pt | Web size / line height | Weight       |
| ----------------------------- | --------------------------- | ---------------------- | ------------ |
| Welcome, main status sentence | Serif `.largeTitle` · 34    | 2.125rem / 1.2         | Semibold 600 |
| Page or review title          | Serif `.title` · 28         | 1.75rem / 1.22         | Semibold 600 |
| Receipt heading               | `.title2` · 22              | 1.375rem / 1.3         | Bold 700     |
| Question, section heading     | `.title3` · 20              | 1.25rem / 1.3          | Semibold 600 |
| Harbor wordmark               | `.title3` · 20              | 1.25rem / 1.2          | Bold 700     |
| Body, fields, composer        | `.body` · 17                | 1.0625rem / 1.5        | Regular 400  |
| Example or list title         | `.body` · 17                | 1.0625rem / 1.35       | Medium 500   |
| Main button, emphasized fact  | `.headline` · 17            | 1.0625rem / 1.35       | Semibold 600 |
| Label, chip, short navigation | `.subheadline` · 15         | 0.9375rem / 1.4        | Semibold 600 |
| Help, timestamp               | `.footnote` · 13            | 0.875rem / 1.45        | Regular 400  |

- Use semantic Dynamic Type styles, including `.system(.largeTitle, design: .serif, weight: .semibold)`. Never cap text or shrink it to fit.
- On web leave the root at 100%. Sizes assume a 16px default. Use rem and unitless leading, including inside form controls. Allow zoom and user font overrides.
- Left-align reading text. Let headings and labels wrap naturally. Keep the intro’s centered type, existing fluid hero and section scales and balanced measures.
- Use one clear page heading, then meaningful sections. Keep compact navigation titles native. Use tabular digits for counts, prices and times.

## Shape, spacing and elevation

Dimensions below are points on iOS and CSS pixels at default scale on web. Use flexible minimum heights and allow content to grow.

| Element           | Specification                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Reading column    | Center a fluid column capped at 610 (38.125rem). Include Today’s padding inside that cap. Keep narrower auth forms and the wider web intro. |
| Page insets       | Today uses 22 each side, 20 top and 18 bottom. Use 16 side gutters on narrow web screens and 22–24 where space allows.                      |
| Rhythm            | 4–6 label to value, 8 adjacent controls, 12 related rows, 16 card padding, 18–20 between groups, 26–28 between sections.                    |
| Welcome           | Add 38 above the question, then 26 to the examples. Remove the extra 38 at accessibility sizes.                                             |
| Cards             | 18 radius, 16 inside, paper on linen. Use 12 radius for inset fields and compact choices.                                                   |
| Chips and actions | 24 radius or a true capsule for a single line. Allow taller, wrapped labels. Composer keeps radius 24 as it grows.                          |
| Elevation         | Flat fills and a quiet 1-unit separator. No heavy shadows. Keep native bar materials and the intro form’s existing overlap.                 |

## Components

### Header and navigation

Pair a clay `sun.horizon.fill` with **Harbor** in teal, 6 apart. Treat the mark as decorative when the name is present.
On Today use 22 horizontal and 4 vertical padding. Place “Your requests” and a chevron opposite. Stack beneath the name when space runs out.
Show a small count only for requests waiting on the family. Announce “2 need your reply” instead of reading an isolated number.

Keep the native iOS tab bar in order — **Today**, **Requests**, **Account**. Select with teal, the system indicator and the selected trait.
Keep labels visible and leave the safe area clear. Web retains its header navigation, current-page underline, skip link and footer.

### Suggestions

Keep these three full-width buttons in this order on empty intake. One tap copies the text into the field and focuses it. The family can edit before sending.

| Example                                        | Surface | Leading symbol                | Symbol and trailing arrow |
| ---------------------------------------------- | ------- | ----------------------------- | ------------------------- |
| Find a caregiver for Mom a few mornings a week | Rose    | `heart.fill`                  | Clay                      |
| Help Dad move into assisted living             | Apricot | `shippingbox.fill`            | Clay                      |
| Install grab bars in Mom's bathroom            | Sage    | `wrench.and.screwdriver.fill` | Teal                      |

Use 18 corners, 16 padding, a 28-wide icon slot, 12 between items and 12 between rows. Set the entire sentence in navy, leading aligned.
Center icons vertically. Hide the trailing diagonal arrow at accessibility sizes. Only the decorative leading icon may stop scaling at XXXL.
Use the sentence as the button name and “Fills in the message so you can edit it” as the hint. Remove the examples when the conversation begins.

### Composer and conversation

- Start Today empty, with “Tell us what’s going on” in secondaryInk and “Message Harbor” as the field name. Use “Add a detail” on follow-up.
  On iOS discard an unsent opening on relaunch. Restore an eligible conversation already under way. Keep a reviewed request intact through sign-in.
- Use paper, 16 leading, 4 trailing, 2 vertical inset and 6 between field and button. Give the field 11 vertical padding and room for 1–5 lines before scrolling.
  Outside the composer use 16 horizontal and 10 vertical padding. Bottom-align the control. Keep the input and caret visible above the keyboard.
- Set a bold up arrow in a 34 circle within a 44 × 44 target. Name it “Send to Harbor”. Use onAccent on teal when ready.
  For blank, whitespace-only or pending input, disable the control and use secondaryInk on the 12% teal wash over paper.
- Today’s 25% teal hairline against paper is decorative (1.52 / 1.78). Use a solid secondaryInk edge wherever the boundary identifies the input, and teal on focus.
- Pin below the thread at ordinary sizes. At `.accessibility3` and above put it in the scroll view and reveal on focus. Use the same fallback for short web viewports.
  Hide it during review and after sending. Keep the web intro’s labeled textarea and Continue action intact.
- Align family messages trailing with 14 horizontal and 11 vertical padding, 18 corners and the 12% wash on ivory.
  Lead with one question on paper. Keep earlier answers and “Change” accessible. Announce “Harbor is reading your message” while waiting.
- The arrow advances the conversation. Final submission belongs to the reviewed request. Make the difference clear before sign-in or sending.

### Controls and forms

- **Primary** — Solid teal, onAccent label and icon, 12 vertical and 20 horizontal padding, at least 44 high. Use full width for the final mobile action.
  On hover underline the label. On press use an inset onAccent keyline. Keep the same contrast. While busy show “Sending…” and block repeat taps.
- **Secondary** — Teal text on paper or linen. Use a 1-unit teal outline for a distinct button, a plain label for Change or Cancel.
  Keep destructive actions separate with explicit verbs and native destructive roles or errorInk. Confirm consequential changes.
- **Chips** — Paper, navy text, teal outline, 14 horizontal and 10 vertical padding. Selected uses onAccent on teal plus a check or native selection cue.
  Wrap or stack with 6–8 gaps. Preserve radio versus multiple selection and expose selected state. Read weekday abbreviations as full names.
- **Inputs** — Persistent label above, 4–6 gap, 12 horizontal padding, 44 minimum height. Use navy text and full-opacity secondaryInk prompts.
  Use a solid secondaryInk border, teal focus and errorInk for invalid fields. Pair examples with labels. Keep units visible after typing.
  Retain native pickers, autofill, password visibility controls and keyboard types. Group related options under a visible question or legend.
- **Links** — Teal, underlined in prose. Name the destination. Preserve browser and system link behavior. Use a button for an in-place action.

### Cards, review and recovery

- **Paper card** — Group one subject. Use a short navy heading, readable values and secondaryInk for context. Separate related rows with space or rules.
- **Review** — Show summary, original words, who, where, when and other facts. Distinguish “Harbor will find out” from confirmed facts.
  Keep Change beside the relevant value. If interpretation fails, show the original request and timing before the family chooses to send.
- **Confirmation** — After success, show a teal check, “Request sent” and where to follow up. Use a 44 check on iOS.
  Put title, category, status, timing and provider choice on paper when available. Make “See your requests” primary and “Send another request” secondary.
  On the web list, use a compact receipt above the actual request. Announce it once. A receipt confirms delivery to Harbor only.
- **Inline error + Retry** — Keep entered information. Place an errorInk icon and a specific sentence beside the affected field or action.
  On uncertain delivery say “We couldn’t confirm your request. Your draft is still here.” Offer **Retry** for that attempt. Avoid a second submit button.
  On a refresh failure keep the last update visible and label it as stale. Offer sign-in for expired access and correction for invalid input.
- **Empty** — Give one useful sentence and a way forward. “You haven’t sent Harbor a request yet.” → “Start on Today”.
  Show loading, signed out, no results and failure as distinct states. Never show an empty list while a request is loading.

### Request status and updates

Use a short text badge on list rows and a plain status sentence on detail. Use paper, capsule ends, 10 horizontal and 5 vertical padding.
Allow wrapping. A badge is informational. Keep the whole row tappable and show the next date or appointment when available.

| State                 | Badge                 | Ink and cue on paper              | Progress       |
| --------------------- | --------------------- | --------------------------------- | -------------- |
| `new`                 | New                   | Navy with tray                    | Received       |
| `in_progress`         | In progress           | Navy with clock                   | Working on it  |
| `waiting_on_family`   | Waiting on you        | Teal, reply icon and teal outline | Working on it  |
| `waiting_on_provider` | Waiting on a provider | SecondaryInk with clock           | Working on it  |
| `scheduled`           | Scheduled             | Teal with calendar                | Scheduled      |
| `completed`           | Completed             | Teal with check                   | Done           |
| `cancelled`           | Cancelled             | SecondaryInk with minus circle    | No active step |

Use the four progress labels in order. Give reached steps teal marks, the current label semibold navy and upcoming labels secondaryInk.
Announce the current step and total. Stack on narrow screens. For cancellation, read “Cancelled” and remove the active indicator.
On the Next card, distinguish “Proposed — Harbor will confirm” with a clock from “Confirmed” with a check. Keep day, time, provider and place legible.
If waiting on family, show the latest question and prominent “Send reply” before the update history. Otherwise offer a quieter note below updates on open requests.
Label messages “Harbor” or “You”, with a timestamp. Use the 8% wash on linen for Harbor and paper for replies. Keep “What you asked for” available after closure.

## Iconography and motion

Use SF Symbols and the matching Lucide React icons. Keep one meaning per icon. Match optical weight, with 18–20 icons and a 2-unit web stroke at 24.
Use fills for the iOS mark and example symbols. Keep the web sunrise recognizable at wordmark size. Do not use emoji in place of controls.

| Meaning                 | SF Symbols                                                           | Lucide                                      |
| ----------------------- | -------------------------------------------------------------------- | ------------------------------------------- |
| Brand, Today            | `sun.horizon.fill`, `sun.horizon`                                    | `Sunrise`                                   |
| Requests, Account       | `tray.full`, `person.crop.circle`                                    | `Inbox`, `CircleUserRound`                  |
| Care, moving, tasks     | `heart.fill`, `shippingbox.fill`, `wrench.and.screwdriver.fill`      | `Heart`, `Package`, `Wrench`                |
| Fill, send, navigate    | `arrow.down.right`, `arrow.up`, `chevron.right`                      | `ArrowDownRight`, `ArrowUp`, `ChevronRight` |
| Receipt, problem, retry | `checkmark.circle.fill`, `exclamationmark.circle`, `arrow.clockwise` | `CircleCheck`, `CircleAlert`, `RotateCw`    |
| Timing, reply           | `calendar`, `clock`, `arrowshape.turn.up.left`                       | `Calendar`, `Clock`, `Reply`                |

Use 150 ms ease-out for send readiness and up to 180 ms for a step appearing. Keep dawn still.
For guided scrolling follow Today’s damped spring (response 0.36 s, damping fraction 0.9). Move only to reveal the active question, edit, review or receipt.
Respect `accessibilityReduceMotion` and `prefers-reduced-motion: reduce`. Remove springs, transitions and smooth scrolling. Preserve focus, instant reveal and status text.

## Voice

Speak to one person in plain language. Use “you” for the family and “we” or “Harbor” for the team. Use sentence case and concrete verbs.
Ask one question at a time. Let the answer guide the next question. Say when an assistant is drafting and when a person will read the request.

| Moment                 | Copy                                               |
| ---------------------- | -------------------------------------------------- |
| Welcome                | What can we take off your list?                    |
| First message          | Tell us what’s going on                            |
| Follow-up              | Add a detail                                       |
| Review                 | Review your request · Change · Send to Harbor      |
| Receipt                | Harbor has your request and will follow up here.   |
| Waiting for the family | Harbor needs something from you. · Reply to Harbor |
| Failed reply           | Your reply wasn’t sent. Please try again.          |

Keep “sent”, “proposed” and “confirmed” distinct. Avoid promises about availability, response time or booking until the facts support them.

## Rollout

Use each checkbox as a visual review in **both appearances**, including loading, success, empty, unavailable and error states where applicable.
Retain navigation, data, permissions, sign-in return paths, draft ownership and submission behavior. The following changes concern presentation.

### iOS · SwiftUI

- [ ] **App shell** · `HarborApp.swift` — Verify adaptive tint, safe areas, the three tabs, navigation bars, sheets and storage-failure alert.
      Check notification and Shortcut entry points. Leave system permission dialogs, share sheets and Siri chrome native.
- [ ] **Today** · `RequestToday.swift` — Match both references for sunrise, reply count, title wrap, ordered examples, empty composer, keyboard and tab clearance.
- [ ] **Conversation** · `ChatIntakeWidget.swift` — Apply the paper question card, message wash, answer rows, Change, pending state and optional “Let Harbor find out”.
      Check person, town or ZIP, recent towns, budget and units, permission, frequency, weekdays, choices, free text and “Describe it instead”.
- [ ] **Timing** · `IntakeWhenWidget`, `HarborTimingField.swift`, `HarborDaySheet` — Match chips, date and time pickers, Arrive by, Done by, time windows, weekly repeats and validation.
- [ ] **Review and send** · `RequestToday` — Style facts, unresolved items, fallback timing, edit, sign-in sheet, invite-only notice, sending and retry without losing the draft.
- [ ] **Receipt** · `RequestToday` — Check the summary, Requests action and fresh start. Keep optional notification choices “Turn on” and “Not now” secondary.
- [ ] **Requests list** · `CareViews.swift`, `YourRequestsSection` — Bring the older wide column to 610. Include signed-out guidance, signed-in empty state, refresh, error and brief link.
- [ ] **Request detail** · `YourRequests.swift` — Use the status display, progress, Next, updates, reply and original request disclosure. Cover push entry without a summary.
      Check stale and missing data, over-limit replies, retry, sent announcements and closed requests.
- [ ] **Care brief** · `BriefReviewView` — Style empty and saved facts, export preview, Share, Copy and the on-device ten-minute expiry notice.
- [ ] **Edit care brief** · `BriefEditorView` — Group town, care need and schedule on paper. Preserve focus on the chosen field, keyboard actions, Save and Cancel.
- [ ] **Account entry** · `AccountView.swift` — Align sign-in and account creation, saved credentials, busy and error states, email confirmation, “Use a different email” and assistant help.
- [ ] **Password recovery** · `AccountView` — Match request email, pasted link, verification, expired link, new password and confirmation. Keep the route back clear.
- [ ] **Signed-in Account** · Use paper sections for identity, storage, assistants and notices. Keep sign-out distinct and storage warnings readable.
- [ ] **Storage and backup** · `AccountStorageView` — Show device and account office previews, transfer direction, progress, storage warnings and results.
- [ ] **Care brief backup** · `AccountBriefView.swift` — Align local and cloud comparisons, no backup, matching and differing values, overwrite confirmation, restore and retry.
- [ ] **Assistant connections** · `AgentConnectorSetupView.swift` — Check the sign-in link, access list, end-access confirmation, verification history and refresh.
      Give Claude, ChatGPT, public-only Muse, connection check and advanced help distinct expandable headings. Wrap addresses and copied setup text.
- [ ] **Continue with an assistant / Confirm your email** · `PersonalAgentHandoffView.swift` — Style both contexts, optional details, last-used choice, alternatives and launch fallback.
- [ ] **Request brief** · `AgentRequestBriefView` — Replace the navy fill with teal and onAccent. Make Open primary when available, otherwise Copy. Keep the exact message and approval explanation visible.

### Web · Next.js and CSS Modules

- [ ] **Shared frame** · `src/app/layout.tsx`, `globals.css`, `brand.tsx`, `concierge/frame.tsx`, `concierge.module.css` — Apply family fonts and tokens.
      Set the clay horizon and teal Harbor name within the existing brand footprint. Preserve the descriptor, guest and signed-in links, skip link, current location and research footer.
- [ ] **`/` intro** · `ConciergeHome`, `home.module.css` — **Color and typography only.** Keep the centered headline and subline, labeled form, helper, Continue and porch photo.
      Preserve the 1200px stage, 760px form, 72px desktop overlap, image crop, mobile separation and 760/560px breakpoints.
      Retain the three steps, category rows, full-width closing band and footer in order. Preserve copy, form restoration and category/closing actions that focus the form.
      Use linen and dawn behind the hero, paper form, serif titles, clay step numbers, category tints, paper closing band and teal action. Leave the image unfiltered.
- [ ] **`/requests/new` entry** · `intake.tsx`, `intake.module.css` — Replace the single bed example here with the three editable suggestions. Keep the drafting disclosure. Use one “Send to Harbor” action with or without AI. Preserve reviewed details and reuse the submission ID on retries.
- [ ] **`/requests/new` thread and review** · `intake-widgets.tsx`, `timing-field.tsx` — Align questions, chips, timing, editable facts, summary and composer.
      Include Start over, review without an assistant, retry, invitation, sign-in and `?send=1` return. Keep Continue and Reply distinct from final send.
- [ ] **`/requests`** · `requests.tsx`, `requests.module.css` — Use readable rows, status cues, proposed dates, the `?sent=<id>` receipt, empty action, sign-in and load recovery.
- [ ] **`/requests/[id]`** — Set the status sentence in serif. Replace the dark Next panel and lime highlights with paper, teal and explicit labels.
      Review progress, proposed and confirmed appointments, updates, required reply, optional note, failure, closed state and “What you asked for”.
- [ ] **`/login`** · `auth-form.tsx`, global `.concierge-auth` — Apply a paper form, serif heading, visible email and password labels, password reveal, recovery and pending-request return.
- [ ] **`/signup`** — Style first name, invited email, credential checks, existing-account link and “Check your email” confirmation. Retain the next destination.
- [ ] **`/forgot-password`** — Show the email field, neutral sent notice, invalid-link guidance and sign-in link. Keep the concierge return path.
- [ ] **`/reset-password`** — Style new and confirm fields, mismatch, saving, success and recovery-session failure. Check `/auth/callback` errors at login or recovery after redirect.
- [ ] **`/account`** · `account-settings.tsx`, its CSS Module and `family-assistant-access.tsx` — Group identity, assistant access, email, password and sign-out on paper.
      Check empty, active, unavailable and expired access, last checked, refresh, revoke, form feedback and reauthentication.
- [ ] **`/methodology`** · `methodology-content.tsx` and global `.method-*` — Use readable measures, serif title, clear section hierarchy, paper callouts and underlined source links.
      Check the experience and family accounts anchors, source library, privacy note and back link.
- [ ] **Missing page** · `src/app/not-found.tsx` — Keep the plain explanation on linen, with “Back to Today” as the one filled action.
- [ ] **Runtime error** · `src/app/error.tsx` — Keep the family frame, short recovery message, primary “Try again” and secondary “Back to Today”.
- [ ] **`/mcp-consent` and `/api/mcp-auth/authorize`** · `src/lib/mcp/oauth-authorize.ts` — Theme the directly served HTML for both initial and resumed consent.
      Use a serif heading, paper permission groups, visible checkboxes, disclosure arrows, selected counts and focus rings. Preserve client, return host and access duration.
      Keep “Deny” visible beside “Allow selected permissions”. Check disabled, status and JavaScript-unavailable states. Preserve all permission defaults and submission logic.

## Acceptance

### Accessibility and visual checks

- [ ] Compare empty Today in light and dark at 402 × 874 pt against the linked 3× images. Check the glow, natural two-line title, example order and space above the composer.
- [ ] Compare the web intro before and after at desktop and mobile widths. Verify the form/photo overlap, section order, keyboard focus and unchanged button behavior.
- [ ] Test the smallest supported phone, iPad, largest accessibility type, Bold Text and increased contrast. On web test 200% text, 400% zoom and 320 CSS px reflow.
- [ ] Reach every field, chip and action with the keyboard visible. Keep standalone targets at least 44 × 44 pt or CSS px. Wrap long names, dates, addresses and errors.
- [ ] Navigate by keyboard, VoiceOver and a web screen reader. Check heading order, landmarks, linked labels, hints, selected states and meaningful icon-button names.
- [ ] Hide redundant icons. Announce pending and success politely, errors promptly. Associate errors with fields, focus the first invalid input and restore focus after dismissal.
- [ ] Use a 3px solid teal `:focus-visible` outline with a 3px gap on paper or linen. Keep it unclipped. Test hover, pressed, focused, disabled and autofilled states in both themes.
- [ ] Recheck contrast on rendered backgrounds. Verify Reduce Motion, reduced transparency and forced colors. Keep every status understandable without color or animation.
- [ ] Walk through suggestion → edit → question → review → sign-in → receipt → Requests → reply. Repeat with a failed send and recovery. Confirm the draft survives and only one request appears.

### Do and don’t

| Do                                                       | Don’t                                                  |
| -------------------------------------------------------- | ------------------------------------------------------ |
| Let one warm question lead.                              | Add a welcome paragraph that repeats it.               |
| Give the family an editable example.                     | Send anything when they tap a suggestion.              |
| Pair teal with the adaptive foreground.                  | Assume a white arrow works at night.                   |
| Use a word and an icon for status.                       | Turn care, moving and task colors into traffic lights. |
| Keep the intro’s photograph and form in place.           | Rebuild the website intro as the iOS screen.           |
| Show exactly what Harbor received and what happens next. | Call a proposed visit confirmed.                       |
