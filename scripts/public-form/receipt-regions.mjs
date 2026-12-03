// Runs in the browser via page.evaluate; it must not close over Node state.
// Keep helpers as object methods: tsx keep-names wraps nested function
// declarations in __name(), which does not exist in the page.
export function receiptRegions(widget) {
  const root = document.querySelector(widget ?? "main,[role=main]");
  const scope = root ?? (widget ? document.body : null);
  if (!scope) return { url: location.href, regions: [] };
  const boundaries =
    "main,[role=main],section,article,[role=dialog],[role=status],[role=alert]";
  const headingSelector = widget
    ? "h1,h2,h3,h4,h5,h6,[role=heading]"
    : "h1,h2,h3,h4,[role=heading]";
  const regions = new Set(scope.querySelectorAll(boundaries));
  if (root) regions.add(root);
  for (const { parentElement: parent } of scope.querySelectorAll(
    headingSelector,
  )) {
    if (parent === document.body) continue;
    if (!widget) regions.add(parent);
    else if (parent !== document.documentElement)
      regions.add(
        parent.matches("header") ? parent.closest(boundaries) : parent,
      );
  }
  regions.delete(null);
  const excluded =
    "footer,nav,aside,script,style,template,[hidden],[aria-hidden=true],[inert]" +
    (widget ? ",[role=contentinfo],[role=navigation],noscript" : "");

  const view = {
    visibleText(element, owned = false) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const parts = [];
      for (let node; (node = walker.nextNode());) {
        if (widget && !node.textContent.trim()) continue;
        let visible = true;
        for (let p = node.parentElement; p; p = p.parentElement) {
          const style = getComputedStyle(p);
          if (
            p.matches(excluded) ||
            style.display === "none" ||
            style.visibility !== "visible" ||
            Number(style.opacity) === 0 ||
            style.contentVisibility === "hidden" ||
            style.clip !== "auto" ||
            style.clipPath !== "none" ||
            (owned &&
              p !== element &&
              element.contains(p) &&
              regions.has(p) &&
              !p.matches("[role=status],[role=alert]"))
          ) {
            visible = false;
            break;
          }
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        if (visible && range.getClientRects().length)
          parts.push(node.textContent);
      }
      return parts.join(" ").replace(/\s+/g, " ").trim();
    },
  };

  return {
    url: location.href,
    invalid:
      root &&
      [...root.querySelectorAll("[aria-invalid=true],:user-invalid")].some(
        (field) =>
          field.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }),
      ),
    widget: Boolean(widget && root),
    regions: [...regions].map((region) => ({
      text: view.visibleText(region, true),
      headings: [...region.querySelectorAll(headingSelector)]
        .filter((heading) => {
          let owner = heading.parentElement;
          if (widget)
            while (owner && !regions.has(owner)) owner = owner.parentElement;
          return owner === region;
        })
        .map((heading) => view.visibleText(heading)),
    })),
  };
}
