// SPDX-License-Identifier: AGPL-3.0-or-later
import { ReferenceText } from "./reference-text.tsx";
import { useMemo, useState } from "react";
import type {
  Check,
  EditReferenceListRequest,
  StructuredCsl,
} from "@source-taster/contract-verification/v2";
import {
  ApiError,
  verificationClient,
  type VerificationClientOptions,
} from "@source-taster/contract-verification/client-v2";
import { m } from "@source-taster/i18n";
import { CheckSelectionActions } from "./bibliography-selection.tsx";
import { Button } from "./primitives/actions.tsx";
import { Form, TextField } from "./primitives/fields.tsx";
import { Checkbox, CheckboxGroup } from "./primitives/selection.tsx";
import { availability, Fields } from "./reference-fields.tsx";
import { errorMessage } from "./reference-work.ts";
import "./reference-list-actions.css";

/** Edits which References a Check contains: remove some, add one, then apply. */
export function ReferenceListActions({
  check,
  transport,
  onSnapshot,
  autoStart = false,
  onDone,
  upgradeUrl,
}: {
  check: Check;
  transport: VerificationClientOptions;
  onSnapshot: (check: Check) => void;
  /** Opened from the ⋯ menu: the draft is the reason the panel exists. */
  autoStart?: boolean;
  /** The applied or cancelled draft ends the task; its Dialog closes. */
  onDone?: () => void;
  /** Where the host sells Plans: a Quota refusal may then offer one. */
  upgradeUrl?: string;
}) {
  const api = useMemo(() => verificationClient(transport), [transport]);
  const [draft, setDraft] = useState<EditReferenceListRequest | null>(() =>
    autoStart
      ? { expectedEventSeq: check.lastEventSeq, add: [], remove: [] }
      : null,
  );
  const [text, setText] = useState("");
  const [fields, setFields] = useState<StructuredCsl>({});
  const [truncated, setTruncated] = useState(false);
  const [preview, setPreview] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const referenceRunning = check.references.some(
    (r) => r.outcome.kind === "status" && r.outcome.status === "running",
  );
  const listBusy = referenceRunning || pending;
  function close() {
    setDraft(null);
    setText("");
    setFields({});
    setPreview(false);
    setError(null);
    setTruncated(false);
    onDone?.();
  }
  const addition =
    draft && text.trim()
      ? [{ originalText: text, fields, authorsTruncated: truncated }]
      : [];
  async function applyListChanges() {
    if (!draft) return;
    setPending(true);
    setError(null);
    try {
      onSnapshot(
        await api.editReferenceList(check.id, { ...draft, add: addition }),
      );
      close();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        try {
          onSnapshot(await api.getCheck(check.id));
        } catch {
          /* Keep the draft and original denial. */
        }
      }
      setError(errorMessage(error, upgradeUrl));
    } finally {
      setPending(false);
    }
  }
  return (
    <section
      aria-label={m.revision_list()}
      className="workspace-panel reference-list-actions"
    >
      {autoStart && <h3>{m.revision_list()}</h3>}
      {(!autoStart || !draft) && (
        <Button
          {...availability(listBusy, m.revision_list_busy)}
          onPress={() => {
            setDraft({
              expectedEventSeq: check.lastEventSeq,
              add: [],
              remove: [],
            });
            setPreview(false);
          }}
        >
          {m.revision_list()}
        </Button>
      )}
      <p>{m.revision_membership_note()}</p>
      {error && <p role="alert">{error}</p>}
      {draft && check.document && (
        <CheckSelectionActions
          key={`${check.id}:${draft.expectedEventSeq}`}
          check={check}
          transport={transport}
          onSnapshot={onSnapshot}
        />
      )}
      {draft && (
        <Form
          className="reference-list-form"
          onSubmit={(event) => {
            event.preventDefault();
            setPreview(true);
          }}
        >
          {!preview ? (
            <>
              <CheckboxGroup
                className="reference-list-removals"
                label={m.revision_remove()}
                isDisabled={listBusy}
                value={draft.remove.map(String)}
                onChange={(slots) =>
                  setDraft({ ...draft, remove: slots.map(Number) })
                }
              >
                {check.references.map((reference) => (
                  <Checkbox key={reference.slot} value={String(reference.slot)}>
                    {reference.slot}.{" "}
                    <ReferenceText
                      text={reference.fields.title ?? reference.originalText}
                    />
                  </Checkbox>
                ))}
              </CheckboxGroup>
              <fieldset disabled={listBusy}>
                <legend>{m.revision_add()}</legend>
                <TextField
                  multiline
                  label={m.revision_original()}
                  value={text}
                  onChange={setText}
                />
                <Fields
                  fields={fields}
                  onChange={setFields}
                  truncated={truncated}
                  onTruncated={setTruncated}
                  disabled={listBusy}
                />
              </fieldset>
              <Button
                variant="primary"
                type="submit"
                {...availability(
                  listBusy || (!draft.remove.length && !text.trim()),
                  listBusy ? m.revision_list_busy : m.revision_preview_empty,
                )}
              >
                {m.revision_preview()}
              </Button>
            </>
          ) : (
            <section
              aria-label={m.revision_preview()}
              className="reference-list-preview"
            >
              <p>
                {m.revision_preview_counts({
                  added: addition.length,
                  removed: draft.remove.length,
                  total:
                    check.references.length -
                    draft.remove.length +
                    addition.length,
                  quota: addition.length,
                })}
              </p>
              <ul>
                {draft.remove.map((slot) => (
                  <li key={slot}>
                    {m.revision_remove()}: {slot}.{" "}
                    <ReferenceText
                      text={
                        check.references.find((r) => r.slot === slot)
                          ?.originalText
                      }
                    />
                  </li>
                ))}
                {addition.map((reference, i) => (
                  <li key={i}>
                    {m.revision_add()}:{" "}
                    <ReferenceText text={reference.originalText} />
                  </li>
                ))}
              </ul>
              <p>{m.revision_no_refund()}</p>
              <div className="reference-list-row">
                <Button
                  variant="primary"
                  {...availability(listBusy, m.revision_list_busy)}
                  onPress={() => {
                    void applyListChanges();
                  }}
                >
                  {m.revision_apply()}
                </Button>
                <Button
                  {...availability(pending, m.revision_list_busy)}
                  onPress={() => setPreview(false)}
                >
                  {m.revision_back()}
                </Button>
              </div>
            </section>
          )}
          <Button
            variant="ghost"
            {...availability(pending, m.revision_list_busy)}
            onPress={close}
          >
            {m.revision_discard()}
          </Button>
        </Form>
      )}
    </section>
  );
}
