import { expect, test, type Page } from "@playwright/test";

test.skip(
  process.env.HARBOR_PLAYWRIGHT_CONCIERGE !== "1",
  "Requires the isolated concierge preview build.",
);

const wifi = "My Wi-Fi keeps dropping. Can someone come after lunch?";

async function capture(page: Page, label: string, name: string) {
  if (process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS) {
    await page.screenshot({
      path: `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/${label}-${name}.png`,
      animations: "disabled",
    });
  }
}

test("keeps guest words and multiple reviewed drafts across navigation and reload", async ({
  page,
}, info) => {
  await page.goto("/");
  const composer = page.getByRole("textbox", {
    name: "What do you need help with?",
  });
  await expect(
    page.getByRole("button", { name: "Review request" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("link", { name: "Browse providers" }),
  ).toBeVisible();
  await capture(page, "today", info.project.name);
  await composer.fill(wifi);
  await page.reload();
  await expect(composer).toHaveValue(wifi);
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(page.getByRole("heading", { name: "Wi-Fi help" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Browse providers" }),
  ).toHaveCount(0);
  await expect(page.getByText("After lunch", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit timing" }).click();
  await page
    .getByRole("combobox", { name: "Time", exact: true })
    .selectOption("evening");
  await page.getByRole("button", { name: "Save timing" }).click();
  await expect(page.getByText("Evening", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit timing" })).toBeFocused();

  await page.getByRole("button", { name: "Add town" }).click();
  await page
    .getByRole("textbox", { name: "Town", exact: true })
    .fill("Madison");
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(page.getByText("Evening", { exact: true })).toBeVisible();
  await expect(page.getByText("Madison", { exact: true })).toBeVisible();

  const details = page
    .locator("summary")
    .filter({ hasText: "Edit details and tasks" });
  await details.press("Enter");
  await page.getByRole("button", { name: "Save details" }).press("Enter");
  await expect(details).toBeFocused();

  const original = page
    .locator("summary")
    .filter({ hasText: "Your original words" });
  const originalWords = page.getByRole("textbox", {
    name: "Original description",
  });
  const updateWords = page.getByRole("button", {
    name: "Update request words",
  });
  const send = page.getByRole("button", { name: "Send to my Harbor inbox" });
  await original.press("Enter");
  await expect(originalWords).toHaveValue(wifi);
  await updateWords.press("Enter");
  await expect(original).toBeFocused();
  await expect(send).toBeEnabled();
  await page.reload();
  await expect(page.getByText("Evening", { exact: true })).toBeVisible();
  await expect(page.getByText("Madison", { exact: true })).toBeVisible();
  await expect(send).toBeEnabled();
  await capture(page, "review", info.project.name);

  await send.click();
  await expect(
    page.getByRole("heading", { name: "Sign in to Harbor" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(
    page.getByRole("heading", { name: "Forgot your password?" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await page.getByRole("link", { name: "Back to review" }).click();
  await expect(page.getByRole("heading", { name: "Wi-Fi help" })).toBeVisible();
  await expect(page.getByText("Evening", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Saved to your Harbor inbox", { exact: true }),
  ).toHaveCount(0);

  await original.press("Enter");
  await originalWords.fill(
    "My Wi-Fi drops upstairs. Can someone come at noon?",
  );
  await updateWords.press("Enter");
  await expect(original).toBeFocused();
  await expect(send).toBeDisabled();
  await expect(page.getByText("Evening", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Keep my edits" }).click();
  await expect(send).toBeEnabled();

  await page.getByRole("link", { name: "Back to Today" }).click();
  await expect(composer).toHaveValue("");
  await composer.fill(
    "Pick up groceries in Chatham Thursday, flexible on time.",
  );
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("heading", { name: "Pick up groceries" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Browse providers" }),
  ).toHaveCount(0);
  await expect(page.getByText(/Thursday.*Flexible/)).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Pick up groceries" }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete draft" }).click();
  await expect(page.getByRole("link", { name: "Wi-Fi help" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Pick up groceries" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Wi-Fi help" }).click();
  await expect(page.getByText("Evening", { exact: true })).toBeVisible();
});

test("edits the service town from review and resolves a pending local date", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-02T01:00:00Z"));
  await page.goto("/");
  const words = "Pick up groceries from Corner Market tomorrow after lunch.";
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill(words);
  await page.getByRole("button", { name: "Review request" }).click();

  const brief = page.getByRole("region", { name: "Your request brief" });
  const addTown = brief.getByRole("button", { name: "Add town" });
  const editLocation = brief.getByRole("button", { name: "Edit location" });
  const town = brief.getByRole("textbox", { name: "Town", exact: true });
  const location = brief.getByRole("textbox", { name: "Service location" });
  const send = page.getByRole("button", { name: "Send to my Harbor inbox" });
  const date = brief.getByText("Wednesday, December 2, 2026 · After lunch");
  await expect(
    brief.getByText("From · Corner Market", { exact: true }),
  ).toBeVisible();
  await expect(send).toBeDisabled();

  await addTown.press("Enter");
  await expect(town).toBeFocused();
  await town.fill("Springfield");
  await town.press("Escape");
  await expect(addTown).toBeFocused();
  await expect(town).toHaveCount(0);

  await addTown.press("Enter");
  await expect(town).toHaveValue("");
  await town.fill("Springfield");
  await town.press("Enter");
  await expect(editLocation).toBeFocused();
  await expect(send).toBeDisabled();

  await editLocation.press("Enter");
  await expect(location).toBeFocused();
  await expect(location).toHaveValue("Springfield");
  await location.fill("  Chatham  ");
  await location.press("Enter");
  await expect(editLocation).toBeFocused();
  await expect(brief.getByText("Chatham", { exact: true })).toBeVisible();
  await expect(date).toBeVisible();
  await expect(brief.getByText("Eastern time")).toBeVisible();
  await expect(send).toBeEnabled();

  await page.getByText("Edit details and tasks", { exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Service location" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Save details" }).click();
  await page.reload();
  await expect(brief.getByText("Chatham", { exact: true })).toBeVisible();
  await expect(
    brief.getByText("From · Corner Market", { exact: true }),
  ).toBeVisible();
  await expect(date).toBeVisible();
  await expect(send).toBeEnabled();
  await page.getByText("Your original words", { exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Original description" }),
  ).toHaveValue(words);
});

test("browses independently, restores the provider list and returns a preference to review", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Cleaning", exact: true }).click();
  const location = page.getByRole("textbox", { name: "ZIP or town" });
  await location.fill("Chatham");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const maidPro = page.getByRole("button", { name: "MaidPro Morristown" });
  await maidPro.click();
  await expect(
    page.getByRole("heading", { name: "MaidPro Morristown" }),
  ).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Official website" }),
  ).toHaveAttribute("href", "https://www.maidpro.com/morristown");
  await expect(
    page.getByRole("link", { name: /call|quote|book|message/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Prefer this provider" }),
  ).toHaveCount(0);
  await capture(page, "provider", info.project.name);
  await page.goBack();
  await expect(location).toHaveValue("Chatham");
  await expect(maidPro).toBeFocused();
  await page
    .getByRole("checkbox", { name: "Compare MaidPro Morristown" })
    .check();
  await page.getByRole("checkbox", { name: "Compare Clensy" }).check();
  const compare = page.getByRole("button", { name: "Compare 2 providers" });
  const comparison = page.getByRole("heading", { name: "Compare providers" });
  await compare.press("Enter");
  await expect(comparison).toBeFocused();
  await page.getByRole("button", { name: "Back to providers" }).click();
  await expect(compare).toBeFocused();
  await compare.press("Enter");
  await expect(comparison).toBeFocused();
  await page.goBack();
  await expect(compare).toBeFocused();
  await page.getByRole("button", { name: "In-home care" }).click();
  await expect(page.getByText("In-home care serving Chatham")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "MaidPro Morristown" }),
  ).toHaveCount(0);
  await expect(page.locator("article").first()).toBeVisible();

  await page.getByRole("link", { name: "Back to Today" }).click();
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill("Help with house cleaning in Chatham.");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("heading", { name: "House cleaning" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Browse providers" }).click();
  await expect(page).toHaveURL(/\/providers\?from=review&service=cleaning$/);
  await maidPro.click();
  await page.getByRole("button", { name: "Prefer this provider" }).click();
  await expect(
    page.getByRole("heading", { name: "House cleaning" }),
  ).toBeVisible();
  await expect(
    page.getByText("MaidPro Morristown", { exact: true }),
  ).toBeVisible();
  const original = page
    .locator("summary")
    .filter({ hasText: "Your original words" });
  const originalWords = page.getByRole("textbox", {
    name: "Original description",
  });
  const updateWords = page.getByRole("button", {
    name: "Update request words",
  });
  await original.click();
  await originalWords.fill(wifi);
  await updateWords.click();
  await page
    .getByRole("button", { name: "Use updated interpretation" })
    .click();
  await expect(page.getByRole("heading", { name: "Wi-Fi help" })).toBeVisible();
  await original.click();
  await originalWords.fill(
    "My Wi-Fi drops upstairs. Can someone come at noon?",
  );
  await updateWords.click();
  await expect(page.getByText(/My Wi-Fi drops upstairs/).first()).toBeVisible();
  await expect(
    page.getByText("MaidPro Morristown", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Browse providers" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Remove preference" }).click();
  await expect(
    page.getByText("MaidPro Morristown", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Browse providers" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Send to my Harbor inbox" }),
  ).toBeEnabled();
});

test("keeps first-visit suggestions opt-in and the family’s deadline unscheduled", async ({
  page,
}) => {
  const words =
    "I need to leave by eight. Mom wants breakfast with someone and there’s a dog.";
  const submissions: string[] = [];
  await page.route("**/rest/v1/rpc/submit_request", async (route) => {
    submissions.push(route.request().url());
    await route.abort();
  });

  await page.goto("/");
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill(words);
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("heading", { name: "Breakfast company for Mom" }),
  ).toBeFocused();
  const main = page.getByRole("main");
  const brief = page.getByRole("region", { name: "Your request brief" });
  const included = brief.getByRole("region", { name: "Included tasks" });
  const tasks = included.getByRole("listitem");
  const introduction = "Arrange a first-visit introduction";
  const householdNote = "Prepare a household note for the first visit";

  await expect(
    main
      .getByText(
        "I need to leave by eight. Mom wants breakfast with someone.",
        {
          exact: true,
        },
      )
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(brief.getByText("Timing unspecified")).toBeVisible();
  await expect(main).not.toContainText(
    /\b8(?::00|\s*a\.?m\.?)|\b(?:confirmed availability|provider is available|visit confirmed)\b/i,
    { useInnerText: true },
  );
  await expect(tasks).toHaveCount(1);
  await expect(tasks.first()).toContainText("Have breakfast with Mom");
  await expect(
    tasks.first().getByText("There’s a dog at home", { exact: true }),
  ).toBeVisible();
  await expect(
    main.getByText(/\bdog\b/i).filter({ visible: true }),
  ).toHaveCount(1);

  await page.getByText("Suggested tasks", { exact: true }).click();
  const addIntroduction = page.getByRole("button", { name: introduction });
  await expect(addIntroduction).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByRole("button", { name: householdNote }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByRole("link", { name: "Family Caregiver Alliance" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "ALS Association" }),
  ).toBeVisible();
  await addIntroduction.click();
  await expect(tasks).toHaveCount(2);
  await expect(included.getByText(introduction, { exact: true })).toBeVisible();
  await expect(included.getByText(householdNote, { exact: true })).toHaveCount(
    0,
  );
  await page
    .getByRole("button", { name: "Remove arrange a first-visit introduction" })
    .click();
  await expect(addIntroduction).toHaveAttribute("aria-pressed", "false");
  await page.getByText("Suggested tasks", { exact: true }).click();
  await expect(addIntroduction).toHaveCount(0);
  await expect(tasks).toHaveCount(1);

  await page.reload();
  await expect(tasks).toHaveCount(1);
  await expect(brief.getByText("Timing unspecified")).toBeVisible();
  await page.getByText("Your original words", { exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Original description" }),
  ).toHaveValue(words);
  await expect(
    page.getByRole("button", { name: "Send to my Harbor inbox" }),
  ).toBeEnabled();
  await expect(
    page.getByText("Saved to your Harbor inbox", { exact: true }),
  ).toHaveCount(0);
  expect(submissions).toEqual([]);
});

test("keeps care and an errand in one reviewed request", async ({
  page,
}, info) => {
  const words =
    "I need to leave by eight. Mom wants breakfast with someone and there’s a dog. Pick up groceries too.";
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill(words);
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("heading", { name: "Help with a few things" }),
  ).toBeFocused();
  const main = page.getByRole("main");
  const brief = page.getByRole("region", { name: "Your request brief" });
  const included = brief.getByRole("region", { name: "Included tasks" });
  const tasks = included.getByRole("listitem");
  await expect(tasks).toHaveCount(2);
  await expect(tasks.first()).toContainText("Have breakfast with Mom");
  await expect(tasks.first()).toContainText("There’s a dog at home");
  await expect(tasks.last()).toContainText("Pick up groceries");
  await expect(tasks.last()).not.toContainText(/mom|dog/i);
  await expect(main).toContainText("I need to leave by eight.", {
    useInnerText: true,
  });
  await expect(brief.getByText("Timing unspecified")).toBeVisible();
  await expect(main).not.toContainText(/\b08:00\b/, { useInnerText: true });
  await expect(
    page.getByRole("button", { name: "Send to my Harbor inbox" }),
  ).toBeEnabled();
  await capture(page, "mixed-care-errand", info.project.name);

  await page.reload();
  await expect(tasks).toHaveCount(2);
  await page.getByText("Your original words", { exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Original description" }),
  ).toHaveValue(words);
  await expect(
    page.getByText("Saved to your Harbor inbox", { exact: true }),
  ).toHaveCount(0);
});

test("edits a task date without setting shared timing for a mixed request", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-02T01:00:00Z"));
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill("Fix the Wi-Fi after lunch. Pick up groceries in Chatham tomorrow.");
  await page.getByRole("button", { name: "Review request" }).click();
  const brief = page.getByRole("region", { name: "Your request brief" });
  const tasks = brief.getByRole("listitem");
  await expect(tasks.first()).toContainText("After lunch");
  await expect(tasks.last()).toContainText("Wednesday, December 2, 2026");
  await page.getByText("Edit details and tasks", { exact: true }).click();
  const date = page.getByLabel("Date for task 2", { exact: true });
  await expect(date).toHaveValue("2026-12-02");
  await expect(page.getByLabel("Date for task 1", { exact: true })).toHaveCount(
    0,
  );
  await date.fill("2026-12-03");
  await page.getByRole("button", { name: "Save details" }).click();
  await page.reload();
  await expect(tasks.first()).toContainText("After lunch");
  await expect(tasks.last()).toContainText("Thursday, December 3, 2026");
  await expect(brief.getByText("Timing unspecified")).toBeVisible();
});

test("opens a recurring exception without requiring a directory choice", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill(
      "Mom wants breakfast company in Madison. Weekdays 8–10 except Friday 1–3.",
    );
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(page.getByText(/Mon–Thu.*8 a\.m\.–10 a\.m\./)).toBeVisible();
  await expect(page.getByText(/Friday.*1 p\.m\.–3 p\.m\./)).toBeVisible();
  await page.getByRole("link", { name: "Browse providers" }).click();
  await expect(page).toHaveURL(/\/providers\?from=review&service=care$/);
  await expect(
    page.getByRole("button", { name: "In-home care" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Back to review" }).click();
  await page.getByRole("button", { name: "Edit timing" }).click();
  await page
    .getByRole("combobox", { name: "Friday time", exact: true })
    .selectOption("after_lunch");
  await page.getByRole("button", { name: "Save timing" }).click();
  await expect(page.getByText(/Mon–Thu.*8 a\.m\.–10 a\.m\./)).toBeVisible();
  await expect(page.getByText("Friday · After lunch")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send to my Harbor inbox" }),
  ).toBeEnabled();
});

test("changes one recurring day directly and keeps the other days after reload", async ({
  page,
}, info) => {
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill(
      "Mom wants breakfast company in Madison. Weekdays 8–10 except Friday 1–3.",
    );
  await page.getByRole("button", { name: "Review request" }).click();
  const brief = page.getByRole("region", { name: "Your request brief" });
  const editTiming = brief.getByRole("button", { name: "Edit timing" });

  // Give Wednesday its own time through the full editor before changing Friday.
  await editTiming.click();
  await page
    .getByRole("button", { name: "Change the time for one day" })
    .click();
  await page
    .getByRole("combobox", { name: "Day with different timing" })
    .selectOption("wed");
  await page
    .getByRole("combobox", { name: "Wednesday time", exact: true })
    .selectOption("evening");
  await page.getByRole("button", { name: "Save timing" }).click();

  const editFriday = brief.getByRole("button", { name: "Edit Friday" });
  const dialog = page.getByRole("dialog", { name: "Edit Friday" });
  const saveFriday = dialog.getByRole("button", { name: "Save Friday" });
  const usual = brief.getByText(/Mon, Tue, Thu.*8 a\.m\.–10 a\.m\./);
  await expect(usual).toBeVisible();
  await expect(brief.getByText("Wednesday · Evening")).toBeVisible();
  await editFriday.click();
  await expect(
    dialog.getByRole("radio", { name: "Specific time" }),
  ).toBeChecked();
  await dialog.getByText("After lunch", { exact: true }).click();
  await expect(
    dialog.getByRole("radio", { name: "After lunch" }),
  ).toBeChecked();
  await expect(saveFriday).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(editFriday).toBeFocused();
  await expect(brief.getByText(/Friday.*1 p\.m\.–3 p\.m\./)).toBeVisible();

  await editFriday.click();
  await dialog.getByText("After lunch", { exact: true }).click();
  await expect(saveFriday).toBeInViewport({ ratio: 1 });
  await capture(page, "edit-friday", info.project.name);
  await saveFriday.click();
  await expect(editFriday).toBeFocused();
  await page.reload();
  await expect(usual).toBeVisible();
  await expect(brief.getByText("Wednesday · Evening")).toBeVisible();
  await expect(brief.getByText("Friday · After lunch")).toBeVisible();
  await expect(brief.getByText("Madison", { exact: true })).toBeVisible();
  await expect(brief.getByText("Have breakfast with Mom")).toBeVisible();

  await editFriday.click();
  await dialog.getByText("Specific time", { exact: true }).click();
  await dialog.getByLabel("Starts at", { exact: true }).fill("14:30");
  await dialog.getByLabel("Ends at, if known", { exact: true }).fill("13:00");
  await saveFriday.click();
  await expect(dialog.getByRole("alert")).toContainText(/after/i);
  await dialog.getByLabel("Ends at, if known", { exact: true }).fill("15:00");
  await saveFriday.click();
  await expect(brief.getByText(/Friday.*2:30 p\.m\.–3 p\.m\./)).toBeVisible();

  await editFriday.click();
  await dialog.getByText("Not sure", { exact: true }).click();
  await saveFriday.click();
  await expect(brief.getByText("Friday · Timing unspecified")).toBeVisible();
  await expect(usual).toBeVisible();

  await editFriday.click();
  await dialog.getByText("Use usual time", { exact: true }).click();
  await saveFriday.click();
  await expect(editTiming).toBeFocused();
  await page.reload();
  await expect(editFriday).toHaveCount(0);
  await expect(brief.getByText("Wednesday · Evening")).toBeVisible();
  await expect(
    brief.getByText(/Mon, Tue, Thu, Fri.*8 a\.m\.–10 a\.m\./),
  ).toBeVisible();
});

test("keeps specific weekday times in reach in a short viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 390 });
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill(
      "Mom wants breakfast company in Madison. Weekdays 8–10 except Friday 1–3.",
    );
  await page.getByRole("button", { name: "Review request" }).click();

  const editFriday = page.getByRole("button", { name: "Edit Friday" });
  const dialog = page.getByRole("dialog", { name: "Edit Friday" });
  const specificTime = dialog.getByRole("radio", { name: "Specific time" });
  const startsAt = dialog.getByLabel("Starts at", { exact: true });
  const endsAt = dialog.getByLabel("Ends at, if known", { exact: true });
  const save = dialog.getByRole("button", { name: "Save Friday" });
  const cancel = dialog.getByRole("button", { name: "Cancel" });

  await editFriday.click();
  await expect(dialog.getByRole("heading")).toBeFocused();
  await expect(specificTime).toBeChecked();
  await expect(startsAt).toHaveValue("13:00");
  await expect(endsAt).toHaveValue("15:00");
  for (const control of [startsAt, endsAt, save, cancel]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }

  await dialog.getByText("Not sure", { exact: true }).click();
  await expect(startsAt).toHaveCount(0);
  await dialog.getByRole("radio", { name: "Not sure" }).press("ArrowUp");
  await expect(specificTime).toBeChecked();
  await expect(specificTime).toBeFocused();
  for (const control of [startsAt, endsAt, save, cancel]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  await page.keyboard.press("Tab");
  await expect(startsAt).toBeFocused();

  await startsAt.fill("14:30");
  await endsAt.fill("13:00");
  await save.click();
  const issue = dialog.getByRole("alert");
  await expect(issue).toContainText(/after/i);
  await expect(issue).toBeInViewport({ ratio: 1 });
  await endsAt.fill("15:00");
  await cancel.click();
  await expect(editFriday).toBeFocused();
  await expect(page.getByText(/Friday.*1 p\.m\.–3 p\.m\./)).toBeVisible();
});

test("keeps the directory available when a reviewed task is custom", async ({
  page,
}) => {
  await page.goto("/");
  const composer = page.getByRole("textbox", {
    name: "What do you need help with?",
  });
  const browse = page.getByRole("link", { name: "Browse providers" });

  await composer.fill(
    "Put my bins out Tuesday night and bring them back Wednesday every week.",
  );
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(
    page.getByRole("heading", { name: "Bins out and back" }),
  ).toBeVisible();
  await expect(browse).toHaveCount(0);
  await page
    .locator("summary")
    .filter({ hasText: "Edit details and tasks" })
    .click();
  await page
    .getByRole("textbox", { name: "Task 2" })
    .fill("Help Mom get dressed");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(browse).toHaveAttribute("href", "/providers?from=review");
});
