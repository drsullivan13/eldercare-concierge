# Harbor color decision

Keep Harbor’s warm canvas, navy headings and teal actions. When a family moves from finding an office to reviewing a consultation, the same teal still identifies the next action. The coastline artwork, app icon and existing dark appearance already use that visual language. Adopt the proposal’s darker Crimson 700 for light-mode errors, deepen the teal, and darken supporting text. The most valuable change for a family reading a care plan is the increased contrast of dates, instructions and links.

| Native light-mode pair | Before palette research | Adopted |
| --- | ---: | ---: |
| Supporting text on the page | 6.06∶1 | 7.41∶1 |
| Teal link on the page | 6.32∶1 | 7.62∶1 |
| White label on a teal button | 7.00∶1 rounded | 8.45∶1 |
| Error text on the page | 6.94∶1 | 7.51∶1 |

## Where the proposed palette works

Graphite 900 on Paper 50 measures 14.76∶1. The same text on Stone 200 measures 11.49∶1. Both are strong choices for an office name or a family’s care instructions. Stone 200 is noticeably darker than the page. It works best for a grouped summary or selected item. Using it behind every card makes the directory visually heavier. In an Indigo-led design, give Indigo the main action and reserve Coral for occasional emphasis. A booking screen needs one clear next step.

## Where shade selection matters

Contrast belongs to a foreground/background pair. Normal text needs at least 4.5∶1 for WCAG AA and 7∶1 for AAA. Essential visual cues such as a custom input outline generally need 3∶1 against adjacent colors. Compare the unrounded measurements with the thresholds. [WCAG minimum text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [Enhanced text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-enhanced.html) · [Non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

| Candidate use | Measurement | Design decision |
| --- | ---: | --- |
| Slate 600 supporting text on Paper / Stone | 4.472 / 3.481∶1 | Use Slate 700 for ordinary secondary text on either surface. Use Slate 800 for a stronger reading target. |
| Indigo 600 link on Stone | 4.499∶1 | Falls below AA even though two-decimal rounding shows 4.50. Indigo 700 reaches 5.61∶1 here. |
| White button label on Indigo 600 / 700 | 6.52 / 8.13∶1 | Use 700 for a filled primary button targeting AAA. |
| White text on Coral 500 / Sky 500 / Sage 500 | 3.37 / 3.32 / 3.81∶1 | Give notices a pale fill, dark role-specific text, a symbol and a descriptive label. |
| Graphite 900 on Amber 400 | 7.45∶1 | Suitable for a compact warning with an explicit action or explanation. |
| Crimson 600 error text on Stone | 3.70∶1 | Crimson 700 reaches 5.74∶1 on Stone and 7.37∶1 on Paper. |

Preserve the supplied HEX values in the reference scales. Paper 300 visibly shifts toward olive, and Paper 600 and Graphite 600 introduce a green cast. Avoid interpolating through these stops for neutral surfaces or disabled controls. For future variants, derive OKLCH from the canonical sRGB value, then remeasure each rendered pair on the actual surface.

The [native contrast audit](../Icon%20audit.md) includes the adopted light and dark values, field outlines and translucent backgrounds. Contrast measurements apply to specific pairs and do not certify the entire app.

## Verification and files

The five examples share 100 primitive CSS properties, 10 base roles and 43 paired aliases. Independent checks matched the supplied HEX values, the RGB and OKLCH conversions, and 804 contrast calculations. All 58 selected alias checks and all 22 candidate component checks passed their stated thresholds. Harbor’s decorative card edge measured 1.39∶1. The edge groups content and does not identify an input or convey a state.

Chromium 158 and WebKit 27.2 rendered the preview at 320 and 1440 pixels without page overflow. Checks covered keyboard navigation, input validation, the local consultation and call examples, and scrolling the wide data tables. The candidate examples cover light appearance. Harbor’s shipping theme has separate dark values.

[Interactive comparison](../Palette%20proposal/index.html) · [Rendered comparison](../Palette%20proposal/Rendered%20comparison.jpg) · [CSS variables](../Palette%20proposal/palette.css) · [Machine-readable tokens](../Palette%20proposal/palette-tokens.json)
