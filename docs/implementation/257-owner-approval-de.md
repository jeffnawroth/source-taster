# Rechtstexte freigeben: Checkliste für den Owner

Vier Texte sind fertig entworfen, jeweils auf Deutsch und Englisch: Impressum, Datenschutzerklärung, Nutzungsbedingungen und die Seite zum Widerruf. Sie beschreiben die kostenlose Vorschau, die am Sonntag, 3. Januar 2027, startet. Am Mittwoch lieferst du die fehlenden Angaben, am Freitag gibst du frei. Das hier ist keine Rechtsberatung. Kein Anwalt hat die Texte geprüft.

## 1. Vor dem Eintragen entscheiden: deine Anschrift

Das Impressum braucht eine Anschrift, unter der dich Post wirklich erreicht. Ein Postfach reicht nicht. Die Texte liegen in einem öffentlichen Repository. Sobald deine Anschrift dort steht, bleibt sie in der Versionsgeschichte, auch wenn du sie später änderst.

- [ ] Entscheide, welche Anschrift du verwendest. **Empfehlung:** Wenn du deine Privatadresse nicht dauerhaft öffentlich haben willst, miete vorher eine ladungsfähige Geschäftsanschrift. Kläre mit dem Anbieter, dass er auch förmliche Zustellungen annimmt.

## 2. Diese Angaben fehlen (Mittwoch)

- [ ] `[Vor- und Nachname]`: dein vollständiger Name
- [ ] `[Straße, Hausnummer, Postleitzahl, Ort, Land]`: die Anschrift aus Schritt 1
- [ ] Hast du eine Umsatzsteuer-Identifikationsnummer oder eine Wirtschafts-Identifikationsnummer? Dann kommt dieser Satz ins Impressum: „Umsatzsteuer-Identifikationsnummer: …“ oder „Wirtschafts-Identifikationsnummer: …“. Deine normale Steuernummer gehört nicht hinein.
- [ ] Bist du im Handelsregister eingetragen, oder braucht deine Tätigkeit eine Zulassung? Dann sag es deinem Agenten. Sonst fehlt nichts.

`[Name, Anschrift und Website der Aufsichtsbehörde]` ergänzt dein Agent. Sie hängt vom Bundesland deiner Anschrift ab.

## 3. Diese Verträge abschließen

Die Datenschutzerklärung stimmt nur, wenn diese Verträge zur Auftragsverarbeitung gelten. Speichere jeden als PDF, aber nicht im Repository.

- [ ] **Hetzner** (Server): im Kundenkonto unter [accounts.hetzner.com/account/dpa](https://accounts.hetzner.com/account/dpa) abschließen. Hetzner fragt vorher nach zwei Angaben, die du so eintragen kannst:
  - Arten der Daten: „E-Mail-Adresse, IP-Adresse, Gast- und Kontokennung, Einstellungen, Kontingent, Inhalte und Ergebnisse von Prüfungen einschließlich der Namen von Autorinnen und Autoren“
  - Betroffene Personen: „Nutzerinnen und Nutzer der Website und der Web-App sowie Personen, die in Referenzen genannt werden“
- [ ] **Scaleway** (Backups und E-Mails): Der Vertrag gehört zu den Vertragsunterlagen. Lade ihn in der Konsole herunter ([Anleitung](https://www.scaleway.com/en/docs/account/how-to/download-scaleway-contracts/)).
- [ ] **Better Stack** (Überwachung und Statusseite): [betterstack.com/dpa](https://betterstack.com/dpa). Unklar ist, ob der Vertrag beim kostenlosen Konto von selbst gilt. Frag nach und bitte um eine schriftliche Bestätigung: hello@betterstack.com.
- [ ] **Cloudflare** (DNS): Der [Vertrag](https://www.cloudflare.com/cloudflare-customer-dpa/) ist Teil der Nutzungsbedingungen. Lies ihn und speichere ihn.
- [ ] Suche Google, Cloudflare und Better Stack in der [Liste des Data Privacy Framework](https://www.dataprivacyframework.gov/list). Fehlt einer oder ist er nicht mehr aktiv, muss der Absatz „Übermittlung in die USA“ geändert werden.

## 4. Diese Entscheidungen bleiben bei dir

| Frage | Empfehlung |
| --- | --- |
| **Support-Postfach bei iCloud behalten?** Apple beschreibt iCloud als Dienst für private Nutzung, und ich habe keinen Vertrag zur Auftragsverarbeitung dafür gefunden. | Nein. Wechsle vor dem Start zu einem Anbieter mit eigenem Vertrag zur Auftragsverarbeitung. Schaffst du das nicht, starte mit iCloud, nimm das Risiko bewusst in Kauf und wechsle bald. Entscheide das vor der Freigabe, weil es den Text ändert. |
| **Seite zum Widerruf behalten?** Es ist nicht sicher, ob das Widerrufsrecht auch für ein kostenloses Angebot gilt. | Ja. Die Seite sagt, dass nichts verkauft wird, dass man jederzeit aufhören kann und dass für einen Widerruf eine E-Mail genügt. |
| **An Schlichtungsverfahren teilnehmen?** | Nein, das ist freiwillig. So steht es in den Texten. |
| **Telefonnummer ins Impressum?** Vorgeschrieben ist ein schneller Kontakt, darunter eine E-Mail-Adresse. | Nur E-Mail, und Anfragen zügig beantworten. Ein kleines Restrisiko bleibt. |
| **Frist, mit der du ein Konto kündigen kannst** | 14 Tage, wie im Entwurf. |
| **Mindestalter?** Die Texte nennen keines. | Zum Start weglassen. Bei einer Prüfung vor bezahlten Plänen klären. |

Einige Rechtsfragen lassen sich ohne Anwalt nicht sicher beantworten. Lies die [Liste im Prüfpaket](257-lawyer-review-packet.md#legal-points-that-stay-uncertain), bevor du freigibst. Mit der Freigabe trägst du dieses Restrisiko.

Bei einem Wechsel des Postfachs ersetzt dein Agent den Satz zu iCloud durch: „Das Postfach betreibt [Anbieter, Sitz] in unserem Auftrag.“ Auch der Satz über Apple im Absatz „Übermittlung in die USA“ entfällt dann.

## 5. Diese Aussagen stimmen nur, wenn …

- [ ] `support@sourcetaster.com` empfängt und sendet. Schick dir eine Testnachricht.
- [ ] Du löschst Support-E-Mails 12 Monate nach der letzten Nachricht. Trag dir dafür einen Termin ein.
- [ ] Du löschst ein Konto, wenn jemand per E-Mail darum bittet, und antwortest auf Datenschutzanfragen spätestens nach einem Monat.
- [ ] Bei Cloudflare steht für alle neuen Einträge „Nur DNS“: für `app`, für die Adresse des privaten Dienstes und für die `mail`-Einträge. Für `sourcetaster.com` selbst gilt das ab dem Starttag. Mit orangefarbener Wolke liefe der Verkehr über Cloudflare, und der Text wäre falsch.
- [ ] Der Server steht in Deutschland, und Backups und Snapshots sind bei Hetzner ausgeschaltet.
- [ ] Dein Agent hat die offenen technischen Punkte bestätigt, zum Beispiel zum privaten Dienst. Sie stehen im [Prüfpaket](257-lawyer-review-packet.md#to-confirm-before-the-operator-approval).

## 6. Abgleich mit einem Generator

Gewählt ist der [Datenschutz-Generator von Dr. Thomas Schwenke](https://datenschutz-generator.de/). Verglichen habe ich am 29. Dezember 2026 nur mit den öffentlich beschriebenen Themen. Die einzelnen Fragen lädt die Seite erst beim Ausfüllen, deshalb habe ich sie nicht gesehen. **Den eigentlichen Abgleich machst du**, sonst darf er nicht als erledigt eingetragen werden.

- [ ] Fülle den [Impressum-Generator](https://datenschutz-generator.de/impressum/) und den Datenschutz-Generator aus. Wähle nur, was es gibt: Hosting, Backups, Registrierung, E-Mail-Versand, Kontakt per E-Mail, Statusseite, notwendige Cookies.
- [ ] Vergleiche das Ergebnis mit unseren Texten. Notiere, was bei uns fehlt, und das Datum.
- [ ] Übernimm keinen Text aus dem Generator. Dafür gelten eigene Bedingungen, etwa ein Hinweis mit Link.

Diese Unterschiede sind schon bekannt:

| Thema im Generator | Unser Text |
| --- | --- |
| Rechtsform und Vertretungsberechtigte | Fehlt. Das betrifft nur Gesellschaften. |
| Berufsspezifische Pflichtangaben | Fehlt. Nur nötig, wenn deine Tätigkeit eine Zulassung braucht. |
| Redaktionell Verantwortliche | Fehlt. Die Website hat keine journalistischen Inhalte. Mit einem Blog wäre das neu zu prüfen. |
| Nutzungsvorbehalt gegen KI-Training | Fehlt. Er ist freiwillig. |
| Webanalyse, Marketing, soziale Medien, KI-Dienste, Zahlungen | Fehlt, weil es das zum Start nicht gibt. |
| Abfragen bei Crossref, OpenAlex, Open Library und Google Books | Steht nur bei uns. Ein allgemeiner Generator kennt das vermutlich nicht. |
| Verlauf, Gastkennung und Personen in Referenzen | Steht nur bei uns. |

## 7. So wird die Freigabe festgehalten (Freitag)

Die Reihenfolge ist wichtig, weil jede spätere Änderung die Freigabe ungültig macht.

1. Dein Agent korrigiert vorher die Website-Texte, die den Rechtstexten noch widersprechen.
2. Er trägt deine Angaben, die Domain und die Support-Adresse ein und gibt den Texten eine endgültige Versionsnummer ohne „draft“. Es darf keine eckige Klammer übrig bleiben. Die automatische Prüfung bemerkt das nicht.
3. Du liest alle acht Texte in der Vorschau und antwortest deinem Agenten, zum Beispiel: „Ich gebe Impressum, Datenschutzerklärung, Nutzungsbedingungen und Widerrufsseite auf Deutsch und Englisch in Version … frei. Den Abgleich mit dem Datenschutz-Generator von Dr. Schwenke habe ich am … gemacht.“
4. Dein Agent hält das fest: Art `operator-approved`, dein Name, das Datum, den Generator, das Datum des Abgleichs, einen Nachweis und die Prüfsumme. Dein Name steht danach auch dort öffentlich.
5. Danach folgen fünf Prüfvermerke für die ganze Website. Der rechtliche stützt sich auf deine Freigabe. Die Prüfungen der Werbeaussagen, der Softwarelizenzen und der Barrierefreiheit bereitet dein Agent mit Nachweisen vor. Die Übersetzung prüfst du:
   - [ ] Lies Deutsch und Englisch nebeneinander, auch auf den übrigen Seiten der Website, und bestätige, dass beide dasselbe sagen.
6. Zum Schluss muss die Veröffentlichungsprüfung bestehen. Ab dann darf sich an der Website bis zum Start nichts mehr ändern. Sonst sind die Prüfvermerke ungültig und müssen neu erstellt werden.

Sobald du bezahlte Pläne anbieten willst, reicht deine eigene Freigabe nicht mehr. Dann muss vorher ein Anwalt die Texte prüfen.
