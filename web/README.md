# ClawCode Webfrontend

Ein leichtes Webfrontend für den Cowork: Arbeitsstand, Arbeitsvereinbarung und
Repositories auf einer Seite, im Clowy-Stil (dunkles Navy, Silber, abgerundete
Karten). Kein Framework, keine Build-Kette – nur Bun, eine HTML-Datei, CSS und
etwas JavaScript.

## Starten

```sh
bun run web/server.ts            # http://127.0.0.1:4321
bun run web/server.ts --port 8080
```

Der Server bindet nur an `127.0.0.1`. Er liefert die Dateien aus `web/` und den
Endpunkt `/api/status`.

## Was angezeigt wird

| Bereich | Quelle |
| --- | --- |
| Letzter Commit (SHA, Betreff, Autor, Datum) | `git log -1` im Repo |
| Letzter Sync aus opencode | letzter Commit mit „svensons001/opencode" im Betreff |
| Arbeitsvereinbarung | Links auf `AGENTS.md`, `SOUL.md`, `USER.md` |
| Repositories | ClawCode, Fork, Upstream |
| System | Host, Distribution, Kernel, Bun-Version, Plattenplatz, Laufzeit |

`/api/status` gibt dasselbe als JSON zurück, damit andere Werkzeuge (zum Beispiel
Clowy über ihre Tools) die Werte ohne HTML-Parsing lesen können.

## Grenzen

- **Kein Token, kein Schreibzugriff.** Das Frontend ist read-only und spricht nur
  mit dem lokalen Dateisystem und git.
- **Kein Live-Chat.** Die Chat-Ansicht von OpenWork braucht die Gateway-Session;
  hier wird nur auf die Control UI (`127.0.0.1:18799`) verlinkt.
- **Historie:** Der Klon muss mindestens bis zum letzten Merge-Commit
  zurückreichen, sonst bleibt der Sync-Block leer (`git fetch --depth=50` reicht).
