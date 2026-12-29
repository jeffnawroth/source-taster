// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { m } from "@source-taster/i18n";

/** Public page identities shared by web and the future extension panel menu.
 * Callers supply only a language and (for another origin) the qualified site URL.
 * No reference text, session, search query or other context is accepted.
 */
export type InformationLanguage = "de" | "en";
export function informationLinks(language: InformationLanguage, siteUrl = "") {
  if (siteUrl && !/^https?:\/\/[^/]+\/?$/.test(siteUrl))
    throw new Error("Information site URL must be an HTTP(S) origin");
  const base = siteUrl.replace(/\/$/, "");
  return [
    {
      id: "help",
      label: m.information_help({}, { locale: language }),
      href: `${base}/docs/${language}/`,
    },
    {
      id: "contact",
      label: m.information_contact({}, { locale: language }),
      href: `${base}/${language}/contact/`,
    },
    {
      id: "legal-notice",
      label: m.information_legal_notice({}, { locale: language }),
      href: `${base}/${language}/legal-notice/`,
    },
    {
      id: "terms",
      label: m.information_terms({}, { locale: language }),
      href: `${base}/${language}/terms/`,
    },
    {
      id: "privacy",
      label: m.information_privacy({}, { locale: language }),
      href: `${base}/${language}/privacy/`,
    },
    {
      id: "withdrawal",
      label: m.information_withdrawal({}, { locale: language }),
      href: `${base}/${language}/withdrawal/`,
    },
  ];
}
/** The terms in force when a Guest starts a Check or a person signs in. */
export function TermsNotice({
  occasion,
  language,
  siteUrl,
}: {
  occasion: "check" | "sign-in";
  language: InformationLanguage;
  siteUrl?: string;
}) {
  const locale = { locale: language };
  // The catalogs order the sentence; the marks show where each link goes.
  const marks = { terms: "\ue000", privacy: "\ue001" };
  const sentence =
    occasion === "check"
      ? m.terms_notice_check(marks, locale)
      : m.terms_notice_sign_in(marks, locale);
  const labels = {
    terms: m.terms_notice_terms({}, locale),
    privacy: m.terms_notice_privacy({}, locale),
  };
  const links = informationLinks(language, siteUrl);
  return sentence.split(/([\ue000\ue001])/u).map((part) => {
    const id =
      part === marks.terms
        ? "terms"
        : part === marks.privacy
          ? "privacy"
          : undefined;
    return id ? (
      <a
        key={id}
        href={links.find((link) => link.id === id)!.href}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-4"
      >
        {labels[id]}
      </a>
    ) : (
      part
    );
  });
}
export function InformationLinks({
  language,
  siteUrl,
  className = "mt-8 flex flex-wrap gap-4 text-sm",
  children,
}: {
  language: InformationLanguage;
  siteUrl?: string;
  className?: string;
  /** Entries after the page links, e.g. the "Source and licenses" dialog. */
  children?: ReactNode;
}) {
  return (
    <nav
      aria-label={m.information_navigation({}, { locale: language })}
      className={className}
    >
      {informationLinks(language, siteUrl).map((link) => (
        <a
          key={link.id}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4"
        >
          {link.label}
        </a>
      ))}
      {children}
    </nav>
  );
}
