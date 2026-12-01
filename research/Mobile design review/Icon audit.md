# Harbor icon and contrast audit

**iOS 27.0, build 24A434 · November 29, 2026**

UIKit loaded **39 of 39** distinct SF Symbols referenced by Harbor. This includes the four App Shortcuts and both branches of state-dependent symbols. The runtime’s availability table dates the newest name, `sun.horizon`, to iOS 17.0, the app’s minimum deployment target. The rendering probe ran on iOS 27.

Error text measures 7.51∶1 on the light canvas and 8.17∶1 on light paper. It measures 8.96∶1 on the dark canvas and 7.19∶1 on dark paper. Office research links reuse the verified external-link symbol, `arrow.up.right`.

## Icon inventory

| Swift source | SF Symbols |
| --- | --- |
| AccountBriefView | `doc.on.doc` |
| AccountView | `bubble.left.and.bubble.right`, `clock.arrow.circlepath`, `icloud`, `link` |
| AgencyShortcuts | `building.2`, `calendar`, `calendar.badge.plus`, `person.badge.key` |
| AgentConnectorSetupView | `arrow.clockwise`, `arrow.up.right`, `checkmark`, `checkmark.circle`, `checkmark.circle.fill`, `doc.on.doc`, `person.crop.circle` |
| AgentRequestBrief | `arrow.up.right`, `book`, `calendar`, `checkmark`, `doc.on.doc`, `envelope`, `hand.raised`, `house`, `phone` |
| CareViews | `bookmark`, `bookmark.fill`, `bubble.left.and.bubble.right`, `building.2`, `calendar`, `chevron.right`, `doc.on.doc`, `hands.sparkles`, `mappin`, `mappin.and.ellipse`, `pencil`, `person.crop.circle`, `phone`, `square.and.arrow.up` |
| ConsultationEmailUpdates | `envelope` |
| FamilyActivity | `arrow.clockwise`, `arrow.up.right.square`, `envelope.open` |
| FirstWeekUpdates | `arrow.clockwise`, `calendar`, `exclamationmark.circle`, `person.crop.circle` |
| FirstWeekViews | `arrow.clockwise`, `calendar`, `checklist`, `chevron.right`, `doc.text`, `ellipsis.circle`, `person.crop.circle`, `plus` |
| HarborApp | `calendar`, `magnifyingglass`, `person.crop.circle`, `sun.horizon` |
| IntroConsultationsView | `chevron.right` |
| OfficeQualityView | `arrow.up.right` |
| PersonalAgentHandoffView | `arrow.clockwise`, `arrow.up.right`, `calendar`, `checkmark`, `chevron.right`, `doc.on.doc`, `envelope`, `envelope.open`, `house`, `link`, `mappin.and.ellipse`, `paperplane.fill`, `person.crop.circle`, `square.and.arrow.up`, `square.and.pencil` |

Apple’s runtime maps four older names to canonical symbols. Each resolved in UIKit.

| App name | Runtime name |
| --- | --- |
| `clock.arrow.circlepath` | `clock.arrow.trianglehead.counterclockwise.rotate.90` |
| `doc.on.doc` | `document.on.document` |
| `doc.text` | `text.document` |
| `hands.sparkles` | `hands.and.sparkles` |

## Accessible names and state

| Control or graphic | VoiceOver behavior checked in source |
| --- | --- |
| Account toolbar button on Today and Plan | Its person icon has the explicit name “Harbor account.” |
| Native TabView | Today, Plan, and Find Care each supply a visible text label to their native tab item. |
| Menu and agency rows | The main text names the action. Decorative icons and chevrons are hidden. Saved agencies additionally expose the value “Saved.” |
| Save agency and copy actions | Button text changes with state. A family can distinguish save from remove, or copy from copied, by reading the label. |
| Assistant picker | Each row includes the assistant name and launch behavior. Brand graphics and the external-link arrow are decorative. “Last used” is also a VoiceOver value, set after a successful launch. |
| Consultation calendar and guide links | Calendar links explicitly name the office and expose the appointment description as a value. Guide actions name the assistant or destination. |
| First-week and signed-out menus | “Report what happened,” “Add shift,” refresh actions, and account gates have native textual labels. The destructive remove action names its shift number. |
| System-provided controls | Back, disclosure indicators, pickers, date fields, share-sheet controls, and tab selection use native iOS semantics. |

The only custom toolbar affordance presented solely as an icon is Harbor account. Coastline artwork on Today and the request brief is decorative. Asset inspection decoded each 100 × 100 assistant icon, the 1440 × 480 coastline and the 1024 × 1024 app icon. The dynamic assistant mapping resolves ChatGPT, Claude, and Meta Muse to AgentChatGPT, AgentClaude, and AgentMuse.

## Contrast

Ratios use relative sRGB luminance from the adaptive values in `HarborApp.swift`. Translucent samples are composited over the listed flat surface. These measurements cover enabled Harbor-authored colors. Translucent iOS system materials, system pickers and disabled-state styling depend on the rendered OS appearance.

| Foreground and background | Light | Dark |
| --- | ---: | ---: |
| Primary text on canvas | 11.76∶1 | 14.87∶1 |
| Primary text on card | 12.80∶1 | 11.94∶1 |
| Supporting text on canvas | 7.41∶1 | 9.29∶1 |
| Supporting text on card | 8.07∶1 | 7.46∶1 |
| Teal links and icons on canvas | 7.62∶1 | 9.75∶1 |
| Teal links and icons on card | 8.30∶1 | 7.82∶1 |
| Button text on teal | 8.45∶1 | 8.98∶1 |
| Inverted title on navy | 12.80∶1 | 11.94∶1 |
| Inverted supporting text at 80% | 8.12∶1 | 8.17∶1 |
| Inverted supporting text at 85% | 8.95∶1 | 9.64∶1 |
| Teal status text on its 10% tint | 7.07∶1 | 6.25∶1 |
| Supporting text on 8% teal canvas | 6.54∶1 | 7.86∶1 |
| Unfocused input outline against paper | 4.20∶1 | 4.91∶1 |
| Unfocused input outline against canvas | 3.86∶1 | 6.12∶1 |
| Error text on canvas | 7.51∶1 | 8.96∶1 |
| Error text on card | 8.17∶1 | 7.19∶1 |

The light-mode unfocused border on the ZIP and directory filter fields originally measured 2.04∶1 against the canvas. With the revised supporting ink at 75% opacity, that edge measures 3.86∶1. The discovery and office-message fields also have visible outlines. All tested text pairs exceed 4.5∶1 and the corrected outlines exceed 3∶1 in both appearances.

## Repeat the symbol verification

From the HarborMobile checkout with the reviewed iOS 27 simulator already running, these commands derive the source names, compile a headless UIKit probe, and load each symbol.

```sh
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
python3 - <<'PYCODE'
from pathlib import Path
import json, re
names = set()
for path in Path("Harbor").glob("*.swift"):
    for line in path.read_text().splitlines():
        arg = re.search(r"\b(?:systemImageName|systemImage|systemName|symbol):\s*(.*)", line)
        if arg:
            names.update(re.findall(r'"([a-z0-9.]+)"', arg[1]))
source = "import UIKit\nlet names = " + json.dumps(sorted(names)) + """
let missing = names.filter { UIImage(systemName: $0) == nil }
print("Resolved", names.count - missing.count, "of", names.count, missing)
exit(missing.isEmpty ? 0 : 1)
"""
Path("/tmp/harbor-icon-audit.swift").write_text(source)
PYCODE
xcrun --sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator \
  /tmp/harbor-icon-audit.swift -o /tmp/harbor-icon-audit
codesign -f -s - /tmp/harbor-icon-audit
xcrun simctl spawn BB85D34E-B297-41EC-8393-86F185246A59 /tmp/harbor-icon-audit
```

The check returned `Resolved 39 of 39 []`. Source inspection traced the `HarborMenuLabel` symbol argument to its four literal call sites. Availability and aliases were verified against `symbol_order.plist`, `name_availability.plist` and `name_aliases.strings` in the selected runtime’s `System/Library/CoreServices/CoreGlyphs.bundle`. Apple's availability metadata and the UIKit probe establish separate evidence for minimum-version compatibility and installed-runtime rendering.
