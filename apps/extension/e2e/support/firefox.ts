// SPDX-License-Identifier: AGPL-3.0-or-later
// Native Firefox sidebar driver over W3C WebDriver BiDi. The sidebar runs in
// the extension process and is not a BiDi browsing context, so the test acts
// like a user: trusted pointer and key input on the browser window, reading
// the sidebar through the browser's own accessibility tree.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { until } from "./chromium.ts";

export const firefoxBinary =
  process.env.SOURCE_TASTER_FIREFOX_BINARY ??
  "/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox";

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, "close");
  return port;
}

export interface Accessible {
  role: string;
  name: string;
  value: string;
  /** Centre in browser-window CSS pixels. */
  x: number;
  y: number;
}

/** The sidebar's accessible tree, flattened, with the live accessibles kept
 * alongside for scrolling and text. */
const accessibleTree = `
  const service = Cc["@mozilla.org/accessibilityService;1"].getService(Ci.nsIAccessibilityService);
  const panel = document.getElementById("sidebar")?.contentDocument?.getElementById("webext-panels-browser");
  const nodes = [], objects = [];
  const centre = (node) => {
    const x = {}, y = {}, w = {}, h = {};
    try { node.getBoundsInCSSPixels(x, y, w, h); } catch { return [0, 0]; }
    return [x.value + w.value / 2 - window.mozInnerScreenX, y.value + h.value / 2 - window.mozInnerScreenY];
  };
  const walk = (node) => {
    if (!node) return;
    let value = "";
    try { value = node.value ?? ""; } catch {}
    const [x, y] = centre(node);
    nodes.push({ role: service.getStringRole(node.role), name: node.name ?? "", value, x, y });
    objects.push(node);
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child);
  };
  if (panel) walk(service.getAccessibleFor(panel));
  const matches = (node, role, name) =>
    node.role === role &&
    (typeof name === "string" ? node.name === name : new RegExp(name.source, name.flags).test(node.name));
`;
const matcher = (name: string | RegExp) =>
  JSON.stringify(
    typeof name === "string"
      ? name
      : { source: name.source, flags: name.flags },
  );

export interface NativeFirefox {
  /** Content-tab access, trusted submit presses and parity fixture input. */
  navigate(url: string): Promise<void>;
  content<T>(expression: string): Promise<T>;
  press(selector: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  /** Test-owned page selection followed by the real native context-menu click. */
  selectFromPage(
    url: string,
    selector: string,
    menuLabel: string,
    frameIndex?: number,
  ): Promise<void>;
  /** The same page selection and real right-click, then whether the settled
   * native context menu offers the entry. Closes the menu without activating. */
  menuEntryVisible(
    url: string,
    selector: string,
    menuLabel: string,
    frameIndex?: number,
  ): Promise<boolean>;
  version: string;
  extensionId: string;
  /** Trusted pointer click on the extension's toolbar button. */
  clickToolbarButton(): Promise<void>;
  sidebar(): Promise<{ open: boolean; url: string | null }>;
  tree(): Promise<Accessible[]>;
  /** Scrolls the first matching accessible into view and returns its centre.
   * `dialog` limits the search to the dialog of that name. */
  find(
    role: string,
    name: string | RegExp,
    timeout?: number,
    dialog?: string | RegExp,
  ): Promise<Accessible>;
  /** Text of all leaves below the first matching accessible. */
  text(role: string, name: string | RegExp): Promise<string>;
  click(node: Accessible): Promise<void>;
  chooseOption(name: string): Promise<void>;
  shortcut(key: string): Promise<void>;
  type(text: string): Promise<void>;
  screenshot(path: string): Promise<void>;
  /** Answers the browser's own optional-permission prompt the way a user
   * would, by pressing its Allow or Deny button. */
  answerPermissionPrompt(allow: boolean): Promise<void>;
  /** Optional data collection types the browser currently holds as granted. */
  grantedDataCollection(): Promise<string[]>;
  /** Withdraws a granted data collection type through the permission store. */
  revokeDataCollection(type: string): Promise<void>;
  close(): Promise<void>;
}

export async function launchFirefox(
  extension: string,
  languages = "en-GB",
): Promise<NativeFirefox> {
  const profile = await mkdtemp(join(tmpdir(), "st92-firefox-profile-"));
  await writeFile(
    join(profile, "user.js"),
    `user_pref("intl.accept_languages", ${JSON.stringify(languages)});\n`,
  );
  const port = await freePort();
  const firefox: ChildProcess = spawn(
    firefoxBinary,
    [
      "-profile",
      profile,
      "-no-remote",
      "-headless",
      `--remote-debugging-port=${port}`,
      // Chrome-scope evaluation reads the sidebar's accessible tree.
      "--remote-allow-system-access",
      "about:blank",
    ],
    {
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  firefox.stdout!.on("data", (b) => (output += String(b)));
  firefox.stderr!.on("data", (b) => (output += String(b)));
  const close = async () => {
    socket?.close();
    if (firefox.exitCode === null && firefox.signalCode === null) {
      const exited = once(firefox, "exit");
      firefox.kill("SIGTERM");
      const kill = setTimeout(() => firefox.kill("SIGKILL"), 5_000);
      try {
        await exited;
      } finally {
        clearTimeout(kill);
      }
    }
    await rm(profile, { recursive: true, force: true });
  };
  let socket: WebSocket | undefined;
  try {
    await until(
      () => {
        if (firefox.exitCode !== null) throw new Error(output);
        return output.includes("WebDriver BiDi listening");
      },
      "Firefox did not start WebDriver BiDi",
      30_000,
    );
    socket = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const ws = socket;
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    let next = 0;
    const pending = new Map<
      number,
      (message: { result?: unknown; error?: string; message?: string }) => void
    >();
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
        error?: string;
        message?: string;
      };
      if (message.id !== undefined) pending.get(message.id)?.(message);
    };
    ws.onclose = () => {
      for (const resolve of pending.values())
        resolve({
          error: "connection closed",
          message: "Firefox automation socket closed",
        });
      pending.clear();
    };
    const send = async <T>(method: string, params: object = {}) => {
      const id = ++next;
      const message = await new Promise<{
        result?: unknown;
        error?: string;
        message?: string;
      }>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve({
            error: "timeout",
            message: `${method} did not reply within 30 seconds`,
          });
        }, 30_000);
        pending.set(id, (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        try {
          ws.send(JSON.stringify({ id, method, params }));
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          throw error;
        }
      });
      pending.delete(id);
      if (message.error)
        throw new Error(`${method}: ${message.error} ${message.message}`);
      return message.result as T;
    };
    const session = await send<{ capabilities: { browserVersion: string } }>(
      "session.new",
      { capabilities: {} },
    );
    const { extension: extensionId } = await send<{ extension: string }>(
      "webExtension.install",
      { extensionData: { type: "path", path: extension } },
    );
    const { contexts } = await send<{ contexts: { context: string }[] }>(
      "browsingContext.getTree",
      { "moz:scope": "chrome" },
    );
    const window = contexts[0]!.context;
    const chromeInput = await send("input.performActions", {
      context: window,
      actions: [],
    }).then(
      () => true,
      (error) => {
        if (
          error instanceof Error &&
          error.message.includes(
            "does not support browsing contexts in privileged (chrome) scope",
          )
        )
          return false;
        throw error;
      },
    );
    const evaluate = async <T>(expression: string) => {
      const { result, exceptionDetails } = await send<{
        result?: { value?: unknown };
        exceptionDetails?: { text: string };
      }>("script.evaluate", {
        expression,
        target: { context: window },
        awaitPromise: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.text);
      return JSON.parse(result!.value as string) as T;
    };
    const pointer = async (x: number, y: number) => {
      try {
        await send("input.performActions", {
          context: window,
          actions: [
            {
              type: "pointer",
              id: "mouse",
              parameters: { pointerType: "mouse" },
              actions: [
                { type: "pointerMove", x: Math.round(x), y: Math.round(y) },
                { type: "pointerDown", button: 0 },
                { type: "pointerUp", button: 0 },
              ],
            },
          ],
        });
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !error.message.includes(
            "does not support browsing contexts in privileged (chrome) scope",
          )
        )
          throw error;
        // ESR predates BiDi chrome-scope input. Gecko's WebDriver event module sends
        // trusted input to the same rendered coordinates, without invoking
        // extension handlers or changing its DOM.
        await evaluate(`(async () => {
          const { event } = ChromeUtils.importESModule("chrome://remote/content/shared/webdriver/Event.sys.mjs");
          for (const type of ["mousemove", "mousedown", "mouseup"])
            await event.synthesizeMouseAtPoint(${Math.round(x)}, ${Math.round(y)}, { type, button: 0, asyncEnabled: true }, window);
          return JSON.stringify(true);
        })()`);
      }
    };
    const tree = () =>
      evaluate<Accessible[]>(
        `(() => { ${accessibleTree} return JSON.stringify(nodes); })()`,
      );
    const contentContext = async () =>
      (
        await send<{ contexts: { context: string }[] }>(
          "browsingContext.getTree",
        )
      ).contexts[0]!.context;
    const content = async <T>(expression: string) => {
      const { result, exceptionDetails } = await send<{
        result: { value: string };
        exceptionDetails?: { text: string };
      }>("script.evaluate", {
        expression: `(async () => JSON.stringify(await (${expression})))()`,
        target: { context: await contentContext() },
        awaitPromise: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.text);
      return JSON.parse(result.value) as T;
    };
    /** Navigates, selects and right-clicks the surface, leaving the native
     * context menu open. Shared by the activating and the probing path, so an
     * absent entry is judged on exactly the mechanism that shows a present one. */
    const openSelectionMenu = async (
      url: string,
      selector: string,
      frameIndex: number | undefined,
    ) => {
      await until(
        () => evaluate<boolean>(MENU_CLOSED),
        "A native context menu was already open",
      );
      const { contexts } = await send<{ contexts: { context: string }[] }>(
        "browsingContext.getTree",
      );
      let content = contexts[0]!.context;
      await send("browsingContext.navigate", {
        context: content,
        url,
        wait: "complete",
      });
      if (frameIndex !== undefined) {
        const tree = await send<{
          contexts: { children: { context: string }[] }[];
        }>("browsingContext.getTree");
        content = tree.contexts[0]!.children[frameIndex]!.context;
      }
      const { result } = await send<{ result: { value: string } }>(
        "script.evaluate",
        {
          target: { context: content },
          awaitPromise: true,
          expression: `(async () => {
          let node;
          for (let tries = 0; tries < 150; tries++) {
            node = document.querySelector(${JSON.stringify(selector)});
            if (node) break;
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          if (!node) throw new Error("The test selection surface did not render");
          node.scrollIntoView();
          node.focus();
          if (node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) node.select();
          else {
            const range = document.createRange(); range.selectNodeContents(node);
            const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
          }
          const r = node.getBoundingClientRect();
          return JSON.stringify({ x: r.x + 8, y: r.y + 8 });
        })()`,
        },
      );
      const { x, y } = JSON.parse(result.value) as { x: number; y: number };
      await send("input.performActions", {
        context: content,
        actions: [
          {
            type: "pointer",
            id: "menu-mouse",
            parameters: { pointerType: "mouse" },
            actions: [
              { type: "pointerMove", x: Math.round(x), y: Math.round(y) },
              { type: "pointerDown", button: 2 },
              { type: "pointerUp", button: 2 },
            ],
          },
        ],
      });
    };
    const MENU_CLOSED =
      'JSON.stringify((document.getElementById("contentAreaContextMenu")?.state ?? "closed") === "closed")';
    const MENU_ITEMS = `(() => {
      const menu = document.getElementById("contentAreaContextMenu");
      return JSON.stringify(menu?.state === "open"
        ? [...menu.querySelectorAll("menuitem")].filter(n => !n.hidden).map(n => n.getAttribute("label") ?? "")
        : false);
    })()`;
    /** The visible entries of the open menu once the list is stable: identical
     * across consecutive polls, so a menu still being populated is not read. */
    const settledMenuItems = async () => {
      let last = "";
      let stable = 0;
      return until(async () => {
        const items = await evaluate<string[] | false>(MENU_ITEMS);
        if (!items) {
          stable = 0;
          return false;
        }
        const key = JSON.stringify(items);
        stable = key === last ? stable + 1 : 1;
        last = key;
        await new Promise((resolve) => setTimeout(resolve, 200));
        return stable >= 3 && items;
      }, "Native context menu did not open and settle");
    };
    const closeSelectionMenu = async () => {
      await evaluate(
        '(() => { document.getElementById("contentAreaContextMenu").hidePopup(); return JSON.stringify(true); })()',
      );
      await until(
        () => evaluate<boolean>(MENU_CLOSED),
        "Native context menu did not close",
      );
    };
    return {
      async navigate(url) {
        await send("browsingContext.navigate", {
          context: await contentContext(),
          url,
          wait: "complete",
        });
      },
      content,
      async press(selector) {
        const point = await until(
          () =>
            content<{ x: number; y: number } | false>(`(() => {
          const n = document.querySelector(${JSON.stringify(selector)});
          if (!n || n.disabled) return false;
          n.scrollIntoView(); const r = n.getBoundingClientRect();
          return r.width && r.height ? { x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2) } : false;
        })()`),
          "Content button did not become actionable",
        );
        await send("input.performActions", {
          context: await contentContext(),
          actions: [
            {
              type: "pointer",
              id: "content-mouse",
              parameters: { pointerType: "mouse" },
              actions: [
                { type: "pointerMove", ...point },
                { type: "pointerDown", button: 0 },
                { type: "pointerUp", button: 0 },
              ],
            },
          ],
        });
      },
      async fill(selector, value) {
        // Fixture input for parity, not native clipboard qualification. One
        // input event avoids a React render per character in long lists.
        await content(
          `(() => {
            const n = document.querySelector(${JSON.stringify(selector)}); n.focus();
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(n, ${JSON.stringify(value)});
            n.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertFromPaste"}));
            return true;
          })()`,
        );
      },
      async selectFromPage(url, selector, menuLabel, frameIndex) {
        await openSelectionMenu(url, selector, frameIndex);
        const [menuX, menuY] = await until(
          () =>
            evaluate<[number, number] | false>(`(() => {
        const menu = document.getElementById("contentAreaContextMenu");
        if (menu?.state !== "open") return "false";
        const item = [...menu.querySelectorAll("menuitem")].find(n => n.getAttribute("label") === ${JSON.stringify(menuLabel)});
        if (!item) return "false";
        const r = item.getBoundingClientRect();
        return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);
      })()`),
          "Native selection context-menu entry was not shown",
        );
        if (!chromeInput) {
          // ESR's native popup is a separate widget, outside the chrome-scope
          // coordinate input supported by its WebDriver implementation. Use
          // XUL's native menu activation; never invoke extension callbacks.
          await evaluate(`(() => {
          const menu = document.getElementById("contentAreaContextMenu");
          const item = [...menu.querySelectorAll("menuitem")].find(n => n.getAttribute("label") === ${JSON.stringify(menuLabel)});
          menu.activateItem(item);
          return JSON.stringify(true);
        })()`);
        } else await pointer(menuX, menuY);
      },
      async menuEntryVisible(url, selector, menuLabel, frameIndex) {
        await openSelectionMenu(url, selector, frameIndex);
        try {
          return (await settledMenuItems()).includes(menuLabel);
        } finally {
          await closeSelectionMenu();
        }
      },
      version: session.capabilities.browserVersion,
      extensionId,
      async clickToolbarButton() {
        const [x, y] = await until(
          () =>
            evaluate<[number, number] | false>(`(() => {
              const button = document.querySelector("[id$='-browser-action']");
              if (!button) return "false";
              const r = button.getBoundingClientRect();
              return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);
            })()`),
          "The extension toolbar button is not shown",
        );
        await pointer(x, y);
      },
      sidebar: () =>
        evaluate(`JSON.stringify({
          open: SidebarController.isOpen,
          url: document.getElementById("sidebar")?.contentDocument
            ?.getElementById("webext-panels-browser")?.currentURI?.spec ?? null,
        })`),
      tree,
      async find(role, name, timeout = 15_000, dialog) {
        return until(
          () =>
            evaluate<Accessible | false>(`(async () => {
              ${accessibleTree}
              const inDialog = (object) => {
                for (let node = object.parent; node; node = node.parent)
                  if (matches({ role: service.getStringRole(node.role), name: node.name ?? "" }, "dialog", ${matcher(dialog ?? "")})) return true;
                return false;
              };
              const index = nodes.findIndex((n, i) =>
                matches(n, ${JSON.stringify(role)}, ${matcher(name)}) &&
                (${dialog === undefined} || inDialog(objects[i])));
              if (index < 0) return "false";
              objects[index].scrollTo(Ci.nsIAccessibleScrollType.SCROLL_TYPE_ANYWHERE);
              await new Promise((r) => setTimeout(r, 300));
              // A click goes to these coordinates, so the node must have
              // stopped moving: an opening popover is still in transition.
              let [x, y] = centre(objects[index]);
              for (;;) {
                await new Promise((r) => setTimeout(r, 100));
                const [nextX, nextY] = centre(objects[index]);
                if (nextX === x && nextY === y) break;
                [x, y] = [nextX, nextY];
              }
              return JSON.stringify({ ...nodes[index], x, y });
            })()`),
          `No ${role} named ${String(name)} in ${dialog === undefined ? "the sidebar" : `the dialog ${String(dialog)}`}`,
          timeout,
        );
      },
      text: (role, name) =>
        evaluate<string>(`(() => {
          ${accessibleTree}
          const index = nodes.findIndex((n) => matches(n, ${JSON.stringify(role)}, ${matcher(name)}));
          if (index < 0) return JSON.stringify("");
          const leaves = [];
          const collect = (node) => {
            if (service.getStringRole(node.role) === "text leaf") leaves.push(node.name ?? "");
            for (let child = node.firstChild; child; child = child.nextSibling) collect(child);
          };
          collect(objects[index]);
          return JSON.stringify(leaves.join("\\n"));
        })()`),
      async click(node) {
        await pointer(node.x, node.y);
      },
      async chooseOption(name) {
        await until(
          () =>
            evaluate<boolean>(`(() => {
          const menu = document.getElementById("ContentSelectDropdown")?.menupopup ?? document.getElementById("ContentSelectDropdownPopup");
          if (menu?.state !== "open") return "false";
          const item = [...menu.querySelectorAll("menuitem")].find(n => n.getAttribute("label") === ${JSON.stringify(name)});
          if (!item) return "false";
          menu.activateItem(item);
          return JSON.stringify(true);
        })()`),
          "Native select option did not open",
        );
      },
      async shortcut(key) {
        const modifier = process.platform === "darwin" ? "\uE03D" : "\uE009";
        try {
          await send("input.performActions", {
            context: window,
            actions: [
              {
                type: "key",
                id: "shortcut-keyboard",
                actions: [
                  { type: "keyDown", value: modifier },
                  { type: "keyDown", value: key },
                  { type: "keyUp", value: key },
                  { type: "keyUp", value: modifier },
                ],
              },
            ],
          });
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !error.message.includes(
              "does not support browsing contexts in privileged (chrome) scope",
            )
          )
            throw error;
          await evaluate(`(() => {
            const { event } = ChromeUtils.importESModule("chrome://remote/content/shared/webdriver/Event.sys.mjs");
            event.sendKeys(${JSON.stringify(`${modifier}${key}${modifier}`)}, window);
            return JSON.stringify(true);
          })()`);
        }
      },
      async type(text) {
        try {
          await send("input.performActions", {
            context: window,
            actions: [
              {
                type: "key",
                id: "keyboard",
                actions: [...text].flatMap((value) => [
                  { type: "keyDown", value },
                  { type: "keyUp", value },
                ]),
              },
            ],
          });
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !error.message.includes(
              "does not support browsing contexts in privileged (chrome) scope",
            )
          )
            throw error;
          await evaluate(`(() => {
            const { event } = ChromeUtils.importESModule("chrome://remote/content/shared/webdriver/Event.sys.mjs");
            event.sendKeys(${JSON.stringify(text)}, window);
            return JSON.stringify(true);
          })()`);
        }
      },
      async answerPermissionPrompt(allow) {
        await until(
          () =>
            evaluate<boolean>(`(() => {
              const prompt = document.getElementById("addon-webext-permissions-notification");
              const button = prompt?.querySelector(${JSON.stringify(allow ? ".popup-notification-primary-button" : ".popup-notification-secondary-button")});
              if (!button) return "false";
              button.click();
              return "true";
            })()`),
          "The browser's permission prompt was not shown",
        );
      },
      grantedDataCollection: () =>
        evaluate<string[]>(`(async () => {
          const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
          return JSON.stringify((await ExtensionPermissions.get(${JSON.stringify(extensionId)})).data_collection);
        })()`),
      async revokeDataCollection(type) {
        await evaluate(`(async () => {
          const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
          // Chrome-privileged withdrawal through the permission store, with the
          // extension as the event emitter so its live permissions update and
          // permissions.onRemoved fires. The add-on settings page is not driven
          // and was not confirmed to use this path.
          const extension = WebExtensionPolicy.getByID(${JSON.stringify(extensionId)}).extension;
          await ExtensionPermissions.remove(${JSON.stringify(extensionId)}, { permissions: [], origins: [], data_collection: [${JSON.stringify(type)}] }, extension);
          return JSON.stringify(true);
        })()`);
      },
      async screenshot(path) {
        let data: string;
        try {
          ({ data } = await send<{ data: string }>(
            "browsingContext.captureScreenshot",
            { context: window },
          ));
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !error.message.includes(
              "does not support browsing contexts in privileged (chrome) scope",
            )
          )
            throw error;
          data = await evaluate<string>(`(async () => {
            const panel = document.getElementById("sidebar")?.contentDocument?.getElementById("webext-panels-browser");
            if (!panel) throw new Error("No remote sidebar to capture");
            const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
            canvas.width = panel.clientWidth; canvas.height = panel.clientHeight;
            const snapshot = await panel.browsingContext.currentWindowGlobal.drawSnapshot(new DOMRect(0, 0, canvas.width, canvas.height), 1, "white");
            canvas.getContext("2d").drawImage(snapshot, 0, 0);
            snapshot.close();
            return JSON.stringify(canvas.toDataURL("image/png").split(",")[1]);
          })()`);
        }
        await writeFile(path, Buffer.from(data, "base64"));
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
