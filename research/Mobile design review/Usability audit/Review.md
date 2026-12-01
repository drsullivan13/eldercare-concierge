# Harbor mobile usability and accessibility review

## Findings and changes

| Where | What families encountered | What changed |
| --- | --- | --- |
| Today | Booking, assistant handoff and account access looked like closely spaced text links. | The three destinations now share one paper-colored menu. Each row has a distinct symbol, a disclosure arrow and a full-width tap target. ZIP search stays separate as the primary task. |
| Find Care | Office rows could show a bookmark in place of the navigation arrow. The ZIP input and search button competed for width at large text sizes. | Saved offices keep their navigation arrow and announce their saved state. Search stacks vertically at accessibility sizes. The ZIP and directory fields have stronger outlines. |
| Agency profile | Saving an office required scrolling past research and contact details. Source links were small and hard to distinguish. | Save is now beside the office identity. Research uses descriptive headings and larger source links. Calls, booking review and assistant-assisted inquiries retain their own labels. |
| Plan and first week | A visible field heading could disappear from the accessibility tree when a separate example was supplied. Approval and updates were buried below shift details. | Editable values have persistent labels and explicit accessibility names. The next decision and family updates are available near the top of the week. Shift controls identify the shift they affect. |
| Account | A link labeled “Sign in” opened account creation. Family records, imports and assistant settings were difficult to distinguish. | Sign-in links open the sign-in form. Account access keeps a choice of sign-in and registration. Assistant tools, family care and saved agencies have their own groups, with sign-out at the end. |
| Assistant handoff | First-use state suggested an assistant had already been used. Setup instructions for different assistants competed for attention. | The chooser shows “Last used” after a successful launch. Each setup guide expands independently. Long labels reflow and copy actions give feedback. |
| Appearance | The app always opened in light mode. Several secondary controls relied on subtle edges. | The app follows system appearance. Page, card, text and action colors use paired light and dark values. Field outlines remain visible against both the page and the field. |
| Shortcuts | Shortcut guidance pointed people to a Saved tab that does not exist. | The guidance names the destination available in the app. |

## Findings from the Opus review

Removing the text color applied to the entire tab view lets iOS distinguish a form action from a field value. Sign out and Withdraw regain their destructive styling. Error text uses a separate ink color that measures at least 7.19∶1 against Harbor’s page and card surfaces.

The first-week flow now explains the missing requirements for a draft. A failed change keeps the family’s edits available for review. Proposed terms appear alongside the current terms, and a family reporting a missed or disputed visit sees the affected shift and its office, when identified, before recording it. New Jersey schedules use New Jersey time.

Care-brief backup shows the device and cloud values in labeled rows. Replacing different, non-empty information requires a confirmation that names the changes. The office contact editor explains what a general inquiry will send when personal details are left blank. Assistive technology announces the delivery result without speaking the family’s message.

## Review scope

The review covered Harbor’s native screens, the system sheets they present, App Shortcuts, and the Harbor-hosted office page opened from the consultation chooser. Runtime coverage is recorded separately from source inspection.

| Screen family | Surfaces and controls inspected |
| --- | --- |
| Navigation and discovery | Today, Plan and Find Care tabs, account toolbar, ZIP search, Local/Saved selector, filtered directory, loading and empty states, coverage matches, nearby results and pagination |
| Offices | Profile, saved status, contact actions, consultation chooser, first visit, coverage, recognition, registration and source disclosures |
| Care brief | Plain-text review, town, support picker, schedule, editing, saving, canceling, copying and sharing |
| Planning | Week list, intake and shift editor, dates, preferred agencies, budget, terms, week detail, next action, proposed changes, approval consent, changed terms, withdrawal, attendance, updates feed and email preference |
| Account | Registration, sign-in, password recovery link, pending email confirmation, signed-in account, import/export previews, brief backup and restore, family activity and office email history |
| Assistants | General discovery, selected office, signup confirmation, family-authored request editor, send authorization, receipt and uncertain delivery, assistant chooser, failed launch, exact message preview, copy/share, connector setup and verification history |
| Platform | Tab and toolbar symbols, disclosure and status icons, Shortcuts snippets, embedded consultation browser, share sheet, keyboard actions and confirmation dialogs |

## Hosted consultation

At a 375-point-wide mobile WebKit viewport, the Chatham office page preserved the selected office and ZIP 07928, fit without horizontal overflow, and showed its phone action, rate explanation and links to the office’s consultation details and contact information. At 320 points in Chromium, the same page had a measured content width of 320 points.

[Consultation browser](Consultation%20browser.jpg) · [Icon inventory and measured contrast](../Icon%20audit.md)

## Runtime verification

An iPhone 17e simulator running iOS 27.0 exercised 41 UI tests. The first integrated run passed 39. The two failing checks targeted a partially obscured contrast measurement and a landscape scroll gesture. Both passed on the final iPhone build. Across the original suite and affected reruns, all 41 distinct cases passed. The compact accessibility case now scrolls text clear of the native tab bar and repeats its contrast measurement. A drag inside Today’s scroll view reached the booking action in landscape, and the chooser returned to Today. The follow-up also exercised the keyboard Done action, the saved draft validation summary, and a failed change whose edits survive a revision refresh. [Compact walkthrough](Compact/Readme.md) · [Remeasured Plan action](Compact/Plan%20refresh%20above%20the%20tab%20bar.jpg) · [Recovered family edits](Compact/Change%20recovery%20with%20edits%20retained.jpg)

Five final focused checks passed on the compact phone with the adopted palette. These covered guest navigation and brief editing, landscape booking, genuinely dark rendering, a repeat large-text accessibility audit, and canceling both missed-visit and disputed-visit alerts. [Landscape office chooser](Appearance/Consultation%20chooser%20%E2%80%93%20landscape.jpg) · [Missed-visit confirmation](Compact/Report%20missed%20visit%20confirmation.jpg)

All five account-specific cases passed. These covered canceling and confirming import and export, canceling a backup or restore before confirming replacement, distinguishing an appointment from a request, and reviewing pending email confirmation. Signed-in activity used synthetic identities and local responses. The directory cases also exercised public read-only hosted pages. [Backup comparison](Account/Care%20brief%20backup%20comparison.jpg) · [Overwrite confirmation](Account/Confirm%20cloud%20brief%20replacement.jpg) · [Family appointment record](Account/Family%20appointment%20record.jpg) · [Selected office handoff](Journeys/Harbor-selected-office-handoff.jpg)

The final iPhone dark-appearance test measured Harbor’s dark canvas directly in six screenshots. The host initially reported dark while rendering cream. Restarting the simulator with dark appearance selected produced the intended page and card colors. Saved screenshots now contain the dark canvas on Today, Find Care, Plan, account access, consultations and saved agencies. [Today](Appearance/Today%20%E2%80%93%20dark.jpg) · [Find Care](Appearance/Find%20Care%20%E2%80%93%20dark.jpg) · [Plan](Appearance/Plan%20%E2%80%93%20dark.jpg) · [Account access](Appearance/Account%20access%20%E2%80%93%20dark.jpg)

Three distinct smoke tests passed on the 11-inch iPad Pro (M5) simulator running iOS 27.0. The tablet’s floating tab bar reached Find Care and Plan. The care brief opened, its editor exposed the named town field, and Cancel returned to the brief. Landscape navigation reached an office and returned to Today. The dark run verified the visible canvas on all six captured screens. These checks cover those tablet routes. The full 41-case suite ran on the compact phone. [Tablet Today](iPad/Today%20%E2%80%93%20light.jpg) · [Care brief editor](iPad/Care%20brief%20editor.jpg) · [Landscape chooser](iPad/Consultation%20chooser%20%E2%80%93%20landscape.jpg) · [Dark account access](iPad/Account%20access%20%E2%80%93%20dark.jpg)

The unsigned arm64 Release build for iOS devices succeeded. Offline checks passed for 114 account contracts, the directory client and office email history. All 39 system symbols resolved in the simulator. [Icon verification](../Icon%20audit.md) · [Color decision](Color%20decision.md) · [Palette comparison](../Palette%20proposal/index.html)

The automated accessibility checks covered descriptions, traits, clipped text, hit areas and contrast on the compact primary tabs, plus element detection and clipped text on dark Today. Large-text navigation reached the profile and saved the selected agency. Two of seven timing samples showed intermittent XCTest idle waits under host load. Physical-device performance requires separate measurement. A human VoiceOver walkthrough and observed trials with families also remain outside this verification. External email, account updates and assistant delivery used fixtures for actions that could affect a real family or office.
