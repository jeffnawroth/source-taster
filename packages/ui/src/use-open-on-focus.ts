// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import { afterPress } from "./after-press.ts";

/**
 * Whether a field that opens for focus is open.
 *
 * The browser decides when focus reaches the page, not the page. A field that
 * asks for focus on mount holds it from then on, but a document that is not
 * active yet (a freshly opened browser sidebar) reports no focus, and delivers
 * it with the first press into the document. That focus can reach the page just
 * before the pointer goes down, so a field that grew on `:focus-within` would
 * move the controls below it away from the pointer, and the press would land on
 * whatever moved underneath.
 *
 * Four rules keep the field from moving under a pointer:
 *
 * - It opens as soon as it is the document's active element, whether or not
 *   the document itself is active (`claim`, from the field's ref).
 * - Focus that reaches it later waits for a pointer that is down, and opens it
 *   once the press has ended, if the field still holds focus then.
 * - Once open, it stays open. Pressing a control below the field takes focus
 *   away from it, so closing on blur would move that control away from the
 *   press, and a window that loses focus would collapse it until the press
 *   that brings focus back. The accepted #194 D design keeps the field at its
 *   open height after focus moves on, too (docs/design/fidelity/web-gaps.md).
 * - A dialog that takes focus over the page (the command palette, a modal)
 *   closes it, as D does, once no pointer is down. The page behind the dialog
 *   takes no press, so nothing moves under one; focus that comes back from
 *   the dialog opens the field again.
 */
export function useOpenOnFocus() {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLElement | null>(null);
  const cancel = useRef<() => void>(() => {});
  useEffect(() => () => cancel.current(), []);
  useEffect(() => {
    const element = wrapper.current;
    if (!open || !element) return;
    const document = element.ownerDocument;
    // The dialog that takes focus, unless the field itself sits in it.
    const inDialog = () => {
      const active = document.activeElement;
      const dialog = active?.closest('[role="dialog"], [role="alertdialog"]');
      return !!dialog && !dialog.contains(element);
    };
    let cancelPress = () => {};
    const leave = () => {
      cancelPress();
      cancelPress = afterPress(() => {
        if (inDialog()) setOpen(false);
      });
    };
    document.addEventListener("focusin", leave);
    return () => {
      document.removeEventListener("focusin", leave);
      cancelPress();
    };
  }, [open]);
  const holdsFocus = () => {
    const element = wrapper.current;
    return !!element && element.contains(element.ownerDocument.activeElement);
  };
  // The active element is only settled once the focus change that fired the
  // event has finished, so read it on the next task.
  const settle = () => {
    if (open) return;
    cancel.current();
    // The task runs first, so a press that began in between is seen by
    // afterPress and holds the change until it ends. Both stay cancellable.
    let cancelPress = () => {};
    const timer = setTimeout(() => {
      cancelPress = afterPress(() => {
        if (holdsFocus()) setOpen(true);
      });
    }, 0);
    cancel.current = () => {
      clearTimeout(timer);
      cancelPress();
    };
  };
  return {
    open,
    /** Ref callback of the wrapper: opens it if the field already holds focus. */
    claim: (element: HTMLElement | null) => {
      wrapper.current = element;
      if (element && !open && holdsFocus()) setOpen(true);
    },
    onFocus: settle,
  };
}
