// SPDX-License-Identifier: AGPL-3.0-or-later
// #270: the "Source and licenses" destination of the web app and the
// extension. It closes the quiet legal row and opens a dialog with the
// project licence, the source tree of the build's own commit and the build's
// third-party notices. Which mechanism satisfies the licence is for #257.
import * as Aria from "react-aria-components";
import { m } from "@source-taster/i18n";
import { Button } from "./primitives/actions.tsx";
import { linkRecipe } from "./recipes.ts";
import { Dialog, DialogHeading, Modal } from "./primitives/overlays.tsx";
import {
  projectLicence,
  sourceTreeUrl,
  type SourceOffer,
} from "./source-offer.ts";

export function SourceAndLicences({ offer }: { offer: SourceOffer }) {
  const tree = sourceTreeUrl(offer.revision);
  return (
    <Aria.DialogTrigger>
      {/* Styled as the row's links; a DialogTrigger moves focus into the
          Dialog and back here on close. */}
      <Aria.Button className="workspace-legal-link focus-visible:outline-2 focus-visible:outline-offset-4">
        {m.source_offer_link()}
      </Aria.Button>
      <Modal>
        <Dialog className="workspace-dialog">
          {({ close }) => (
            <>
              <DialogHeading>{m.source_offer_link()}</DialogHeading>
              <p className="detail-note">
                {m.source_offer_licence({ licence: projectLicence })}
              </p>
              <p className="detail-note">
                {m.source_offer_revision()}{" "}
                <code className="source-offer-revision">{offer.revision}</code>
              </p>
              <ul className="source-offer-links">
                <li>
                  <a
                    className={linkRecipe()}
                    href={tree}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-source-tree=""
                  >
                    {m.source_offer_source()}
                  </a>
                </li>
                <li>
                  <a
                    className={linkRecipe()}
                    href={offer.notices}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {m.source_offer_notices()}
                  </a>
                </li>
              </ul>
              <div className="st-actions">
                <Button variant="primary" onPress={close}>
                  {m.shell_close()}
                </Button>
              </div>
            </>
          )}
        </Dialog>
      </Modal>
    </Aria.DialogTrigger>
  );
}
