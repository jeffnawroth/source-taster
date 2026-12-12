// SPDX-License-Identifier: AGPL-3.0-or-later
export const googleBooksGraphic =
  "https://books.google.com/googlebooks/images/poweredby.png";

export const googleBooksGraphicAsset = new URL(
  "../third-party/google-books-powered-by.png?no-inline",
  import.meta.url,
);

export function googleBooksVolumeUrl(candidateId: string): string | undefined {
  const match = /^googlebooks:([\w-]+)$/u.exec(candidateId);
  if (match)
    return `https://books.google.com/books?id=${encodeURIComponent(match[1]!)}`;
}
