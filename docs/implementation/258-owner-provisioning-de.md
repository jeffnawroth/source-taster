# Einrichtung der kostenlosen Vorschau: Anleitung für den Owner

Diese Anleitung führt dich durch alles, was nur du tun kannst: Konten anlegen, Zahlungsmittel hinterlegen, Schlüssel sicher aufbewahren. Den Rest erledigt ein Assistent im Terminal. Er öffnet die passenden Seiten, sagt dir auf Englisch, was zu tun ist, und fragt nach, bevor er etwas bestellt.

**Zeitplan:** Teil 1 am Dienstag, 29. Dezember 2026. Teil 2 am Mittwoch, 30. Dezember 2026. Start am Sonntag, 3. Januar 2027.

## Was es kostet

| Dienst       | Wofür                                        | Brutto pro Monat                                    |
| ------------ | -------------------------------------------- | --------------------------------------------------- |
| Hetzner      | Der Server, auf dem alles läuft              | 7,13 € (Modell CX23) oder 10,70 € (Ersatzmodell CX33) |
| Scaleway     | Verschlüsselte Backups                       | wenige Cent                                         |
| Scaleway     | E-Mails mit Anmeldecodes                     | 0 € bis 300 E-Mails, danach Cent-Beträge            |
| Better Stack | Überwachung und Statusseite                  | 0 €                                                 |
| Cloudflare   | DNS, also das Adressbuch deiner Domain       | 0 € zusätzlich, das Konto gibt es schon             |
| **Summe**    |                                              | **etwa 7 bis 8 €, mit dem Ersatzmodell etwa 11 €**  |

Beides liegt unter deiner Grenze von 20 €. Die Domain zahlst du weiterhin jährlich bei Namecheap. Der Assistent zeigt dir den aktuellen Serverpreis, bevor er bestellt.

## Bevor du anfängst

Lege bereit:

- Ausweis, Kreditkarte oder anderes Zahlungsmittel
- dein Handy mit einer App für die Zwei-Faktor-Anmeldung
- deinen Passwortmanager
- einen verschlüsselten USB-Stick
- die Zugänge zu Cloudflare, Google und GitHub

Öffne das Terminal im Projektordner. Probiere den Ablauf zuerst ohne Folgen aus:

```text
scripts/owner-setup.sh --dry-run
```

Dieser Probelauf öffnet keine Seiten, bestellt nichts und benutzt Beispielwerte.

## Dienstag: Teil 1

Starte mit:

```text
scripts/owner-setup.sh
```

Du kannst jederzeit mit Ctrl-C abbrechen und den Befehl erneut starten. Was schon fertig ist, bleibt erhalten. Gespeicherte Eingaben behältst du mit der Eingabetaste. Die Nummern unten entsprechen den Stufen im Assistenten.

1. **Vorprüfung.** Der Assistent prüft, ob die nötigen Programme da sind. Meldet er, dass GitHub nicht angemeldet ist, führe `gh auth login` aus.
2. **Deine Angaben fürs Impressum.** Gib deinen Namen und eine Adresse ein, unter der dich Post erreicht. Die Angaben bleiben vorerst auf deinem Rechner. Später stehen sie öffentlich im Impressum.
3. **Schlüssel sichern.** Der Assistent erzeugt zwei wichtige Schlüssel. Mit dem einen gibst du neue Versionen frei, mit dem anderen lassen sich Backups lesen.
   - Kopiere `approval-private.pem` und `backup-private.pem` auf den USB-Stick.
   - Öffne `backup-private.pem` in einem Texteditor und speichere den ganzen Text als sichere Notiz im Passwortmanager.
   - Speichere `ssh/operator_ed25519` im Passwortmanager. Das ist dein Zugang zum Server.
   - Der Assistent prüft beide Kopien. Dafür steckst du den Stick einmal neu ein und fügst den Schlüssel aus dem Passwortmanager wieder ein. Der Text bleibt dabei unsichtbar.
   - Erst wenn beide Kopien stimmen, bietet der Assistent an, die zwei Dateien von deinem Rechner zu löschen.
   - Hast du gerade keinen Stick, drücke bei den Fragen nur die Eingabetaste. Der Assistent fragt beim nächsten Start wieder.
   - **Ohne den Backup-Schlüssel kann niemand ein Backup lesen, auch kein Anbieter.**
4. **Hetzner-Konto.** Lege das Konto an, hinterlege ein Zahlungsmittel und schalte die Zwei-Faktor-Anmeldung ein. Erstelle ein Projekt und darin einen API-Token mit Lese- und Schreibrecht. Der Token ist ein Passwort für den Assistenten, damit er den Server bestellen kann. Hetzner kann deine Identität prüfen. Dauert das länger, antworte auf die Frage nach dem Konto mit `n` und mach mit Scaleway weiter. Starte den Befehl später noch einmal, um den Server zu bestellen.
5. **Server bestellen.** Der Assistent zeigt Modell, Standort in Deutschland und Preis. Erst wenn du mit `y` bestätigst, bestellt er. Ist das Modell gerade ausverkauft, schlägt er das nächste vor und fragt neu. Sieh danach bei Hetzner nach, dass Backups und Snapshots ausgeschaltet sind. Das Projekt macht eigene, verschlüsselte Backups.
6. **Scaleway-Konto.** Lege auch hier Konto, Zahlungsmittel, Zwei-Faktor-Anmeldung und ein Projekt an. Erstelle dann einen API-Schlüssel mit möglichst kurzer Laufzeit.
7. **Backup-Speicher.** Wähle einen Namen für den Speicher. Er muss weltweit einmalig sein. Der Assistent legt daraus zwei Speicher an: einen für die Web-App und einen mit der Endung `-service` für den Kontodienst. Er richtet beide so ein, dass 13 Tage lang niemand ein Backup löschen kann, auch du nicht. Danach löscht er deinen API-Schlüssel wieder. Die Prüfung am Ende kann bis zu sechs Minuten dauern, weil Scaleway neue Rechte verzögert freischaltet. Speichere `RESTORE_ACCESS_KEY` und `RESTORE_SECRET_KEY` aus der Datei `owner-values.env` im Passwortmanager.
8. **E-Mail-Versand.** Füge bei Scaleway die Domain `mail.sourcetaster.com` hinzu. Von dort kommen später die Anmeldecodes. Dein Postfach `support@sourcetaster.com` ändert sich nicht. Lass die Seite mit den angezeigten Einträgen offen.
9. **Neue DNS-Einträge bei Cloudflare.** Trage die Einträge ein, die der Assistent nennt. Darunter sind zwei neue Adressen: `app.sourcetaster.com` für die Web-App und `account.sourcetaster.com` für Anmeldung und Konto. Schalte bei jedem die orangefarbene Wolke aus, damit dort „DNS only“ („Nur DNS“) steht. Beachte dazu den nächsten Abschnitt.
   - Der neue MX-Eintrag heißt genau `mail`, **niemals `@`**. Unter `@` würde er Mails an `support@sourcetaster.com` endgültig verschlucken.
   - Gib danach den DKIM-Namen ein, den Scaleway zeigt. Der Assistent prüft alle Einträge. Zeigt er `FAIL`, korrigiere den Eintrag und lass ihn noch einmal prüfen.
   - Starte zum Schluss bei Scaleway die Überprüfung der Domain.

Scaleway braucht bis zu 48 Stunden, um die E-Mail-Domain zu bestätigen. Deshalb gehört dieser Schritt auf den Dienstag.

### Diese DNS-Einträge nicht anfassen

Das alte Produkt und dein Postfach brauchen sie noch:

- `api`, `www` und `docs`
- alle MX-Einträge
- `apple-domain` und `google-site-verification`
- `sig1._domainkey`
- den vorhandenen SPF-Eintrag (er beginnt mit `v=spf1`)
- den Eintrag für `sourcetaster.com` selbst; er ändert sich erst am Starttag

Lege für `sourcetaster.com` nie einen zweiten SPF-Eintrag an, sonst kann dein E-Mail-Versand ausfallen. Der neue SPF-Eintrag gehört zu `mail`, nicht zur Hauptdomain. Die Nameserver bleiben, wie sie sind.

## Mittwoch: Teil 2

Starte mit:

```text
scripts/owner-setup.sh --part2
```

10. **Server absichern.** Hier wartest du nur. Der Assistent installiert die nötigen Programme, schaltet automatische Sicherheitsupdates ein, richtet die Firewall ein und sperrt unnötige Zugänge. Lass das Fenster offen. Bricht der Vorgang ab, starte den Befehl erneut.
11. **Google Books.** Erstelle im Google-Projekt deines vorhandenen Schlüssels einen zweiten. Beschränke ihn auf die Adresse des Servers und auf die Books API. Der Assistent zeigt dir die Adresse.
12. **Better Stack.** Lege ein kostenloses Konto an. Erstelle die Überwachung und die Statusseite, wie der Assistent es beschreibt, und füge die beiden angezeigten Hinweistexte ein. Schalte die Überwachung bis zum Start auf Pause.
13. **GitHub.** Der Assistent richtet den geschützten Bereich für Veröffentlichungen ein. Danach muss dort jede neue Version auf deine Freigabe warten. Zwei Dinge machst du selbst: Du schaltest die Umgehung für Administratoren aus und erstellst einen Lese-Token. Den Namen des Repositorys und den Commit nennt dir dein Agent.
14. **Abschluss.** Der Assistent prüft die DNS-Einträge noch einmal. Lösche den API-Token bei Hetzner. Falls die beiden privaten Schlüssel noch auf deinem Rechner liegen, sicherst du sie jetzt. Speichere `owner-values.env` und `ssh/deploy_ed25519` im Passwortmanager. Am Ende siehst du eine Liste mit allem, was noch offen ist.

**Falls sich später deine Internetadresse zu Hause ändert,** kommst du nicht mehr auf den Server. Trage dann bei Hetzner unter „Firewalls“ für Port 22 deine neue Adresse ein. Die Website läuft währenddessen normal weiter.

Sag deinem Agenten Bescheid, wenn du fertig bist. Schicke ihm keine Passwörter, Token oder Schlüssel.

## Am Starttag

Ändere nichts, bevor dein Agent dich dazu auffordert. Dann stellst du bei Cloudflare den Eintrag für `sourcetaster.com` um:

1. Notiere dir die bisherigen Einträge oder mache einen Screenshot. So kommst du notfalls zurück.
2. Setze den A-Eintrag auf die Adresse des Servers und schalte die orangefarbene Wolke aus.
3. Entferne den AAAA-Eintrag für `sourcetaster.com`, falls es einen gibt.

Ab dann erreichen Besucher unter `sourcetaster.com` die neue Website statt der alten. `api.sourcetaster.com` läuft unverändert weiter.

## Was noch niemand prüfen konnte

- **Menüs und Beschriftungen.** Die Schritte bei Hetzner, Scaleway, Cloudflare, Google, Better Stack und GitHub stammen aus öffentlichen Anleitungen, nicht aus einem echten Konto. Beschriftungen können abweichen. Halte dich dann an den Zweck des Schritts und frag im Zweifel deinen Agenten.
- **Bestellung und Speicher.** Die automatischen Schritte wurden nur mit nachgebildeten Anbietern getestet.
- **Verfügbarkeit.** Ob das Modell CX23 am Dienstag lieferbar ist, zeigt sich erst bei der Bestellung. Sonst schlägt der Assistent einen anderen deutschen Standort oder CX33 vor. Möglicherweise kommt für die IPv4-Adresse ein kleiner Monatsbetrag hinzu.
- **Preise von Scaleway.** Die Preisseite ließ sich nicht direkt abrufen; die Angaben stammen aus Suchergebnissen.
- **Eintrag der Hauptdomain.** Möglicherweise verwaltet ein anderes Cloudflare-Produkt den Eintrag für `sourcetaster.com`. Dann sieht die Umstellung am Starttag anders aus.

## Quellen für die Preise

Alle abgerufen am 28. Dezember 2026. Die Bruttopreise für den Server sind mit 19 % Mehrwertsteuer gerechnet.

- [Hetzner Cloud, Cost-Optimized](https://www.hetzner.com/cloud/cost-optimized/): CX23 5,99 € und CX33 8,99 € netto, IPv4-Adresse enthalten
- [Scaleway, Preise](https://www.scaleway.com/en/pricing/): Speicher etwa 0,016 € pro GB und Monat; E-Mail 300 Stück frei, danach 0,25 € pro 1.000, ab 1. Januar 2027 0,40 € (aus Suchergebnissen)
- [Better Stack, Statusseite](https://betterstack.com/status-page): kostenlose Statusseite unter einer Better-Stack-Adresse
