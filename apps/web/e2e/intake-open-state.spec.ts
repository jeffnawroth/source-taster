// SPDX-License-Identifier: AGPL-3.0-or-later
// The intake field opens for focus, stays open when focus moves on in the page
// and closes for a dialog over it, as the accepted #194 D design does. Opening
// may not move a control while a pointer is down, or the press lands on
// whatever moved underneath (#295). A focus change queues the decision for the
// next task, and that task can run after the pointer went down: it must wait
// for the release.
import { expect, test } from "@playwright/test";

test("the intake field keeps its size while a press moves focus out of it, and after", async ({
  page,
}) => {
  await page.goto("/");
  const command = page.locator(".intake-command");
  await expect(command.locator("textarea")).toBeFocused();
  await expect(command).toHaveAttribute("data-open", "true");

  const states = await page.evaluate(async () => {
    const command = document.querySelector(".intake-command")!;
    const field = command.querySelector("textarea")!;
    const outside = [...document.querySelectorAll("button")].find(
      (button) => !command.contains(button) && !button.disabled,
    )!;
    const wait = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    const press = (type: "pointerdown" | "pointerup") =>
      window.dispatchEvent(
        new PointerEvent(type, { button: 0, bubbles: true }),
      );
    // Focus returns to the field, a press starts on a control outside it and
    // takes focus, all before the task the focus change queued has run.
    field.blur();
    field.focus();
    press("pointerdown");
    outside.focus();
    await wait(100);
    const during = command.getAttribute("data-open");
    press("pointerup");
    await wait(100);
    return { during, after: command.getAttribute("data-open") };
  });

  // Closing now would move the control under the pointer that is pressing it.
  expect(states.during).toBe("true");
  // The press is over and focus is outside the field; D keeps the field open.
  expect(states.after).toBe("true");
});

test("the intake field stays open when the window loses focus with the field still active", async ({
  page,
}) => {
  await page.goto("/");
  const command = page.locator(".intake-command");
  await expect(command.locator("textarea")).toBeFocused();
  await expect(command).toHaveAttribute("data-open", "true");

  // Another tab or window taking focus blurs the field without moving the
  // document's active element. Closing the field then would move the controls
  // below it, and the press that brings focus back would land on a moved target.
  const open = await page.evaluate(async () => {
    const command = document.querySelector(".intake-command")!;
    const field = command.querySelector("textarea")!;
    field.dispatchEvent(new FocusEvent("blur"));
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return command.getAttribute("data-open");
  });
  expect(open).toBe("true");
});

test("the intake field closes for the command palette and opens again when it takes focus", async ({
  page,
}) => {
  await page.goto("/");
  const command = page.locator(".intake-command");
  await expect(command.locator("textarea")).toBeFocused();
  await expect(command).toHaveAttribute("data-open", "true");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(command).not.toHaveAttribute("data-open");

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await command.locator("textarea").focus();
  await expect(command).toHaveAttribute("data-open", "true");
});
