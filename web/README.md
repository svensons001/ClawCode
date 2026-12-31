# ClawCode Cowork – Webfrontend

Ein Cowork im Browser: dieselbe Engine wie die CLI, im Clowy-Stil (dunkles Navy,
Silber, abgerundete Karten). Kein Framework, kein Build – Bun, HTML, CSS, etwas
JavaScript.

## Starten

```sh
./web/start.sh            # http://127.0.0.1:4321
./web/start.sh 8080       # anderer Port
```

`start.sh` erzeugt beim ersten Mal ein Serverpasswort unter
`~/.config/clawcode/server-password` (Rechte 600), startet das Backend
(`clawcode serve`, Port 4399) falls es noch nicht läuft, und danach das
Frontend. Das Passwort wird nie an den Browser gegeben.

## Was die Oberfläche kann

| Bereich | Funktion | Endpunkt |
| --- | --- | --- |
| Seitenleiste | alle Sitzungen, sortiert nach letzter Aktivität | `GET /rpc/session` |
| Neu | Sitzung anlegen und direkt öffnen | `POST /rpc/session` |
| Verlauf | Nachrichten mit Text, Denkschritten (einklappbar) und Tool-Aufrufen inkl. Ein-/Ausgabe | `GET /rpc/session/{id}/message` |
| Eingabe | Nachricht senden, Enter sendet, Shift+Enter neue Zeile | `POST /rpc/session/{id}/prompt` |
| Kopfzeile | Modell und Kontextverbrauch (rein/raus) der gewählten Sitzung | aus der Sitzungsliste |
| Nachladen | alle 2,5 s der offene Verlauf, alle 15 s die Sitzungsliste | – |

## Aufbau

```
web/
  start.sh     Backend + Frontend starten
  server.ts    Bun-Server: liefert die Dateien und proxyt /rpc/* auf /api/*
  index.html   Seitenleiste, Kopfzeile, Verlauf, Eingabe
  styles.css   Clowy-Stil
  app.js       Sitzungen, Nachrichten, Senden, Nachladen
```

Der Browser spricht **nur** mit diesem Server (gleiche Herkunft, kein CORS).
Der Proxy hängt die Basic-Auth für das Backend an – Passwort bleibt im
Serverprozess.

## Stand der Angleichung an OpenWork

| OpenWork | hier |
| --- | --- |
| Sitzungsliste, Chat, Composer | vorhanden |
| Markdown in Antworten (Tabellen, Listen, Code) | vorhanden (`web/markdown.js`, eigener Mini-Renderer) |
| Tool-Karten mit Ein-/Ausgabe, Denkschritte | vorhanden, einklappbar |
| Freigabedialog für Berechtigungen | vorhanden (Erlauben / Immer / Ablehnen) |
| Live-Aktualisierung | Event-Stream `/api/event` per SSE, zusätzlich Polling als Rückfall |
| Dateien/Artefakte, Diff-Ansicht | **fehlt** |
| Modellwahl, Einstellungen | **fehlt** (Modell wird nur angezeigt) |
| Terminal/Pty, Bilder-Rendering | **fehlt** |

## Grenzen

- **Read-only-Statusblock:** `/api/status` liefert weiterhin Repo-Stand, letzten
  opencode-Sync und Laufzeit (siehe `server.ts`), wird in der Oberfläche aber nur
  als Versionschip genutzt.
- **Kein Markdown-Rendering:** Antworten erscheinen als reiner Text (Zeilenumbrüche
  bleiben). Tabellen und Hervorhebungen werden nicht gesetzt.
- **Kein Live-Event-Stream:** Es wird gepollt, nicht über `/api/event` gestreamt.
- **Kein Tool-Freigabedialog:** Berechtigungsanfragen (`/api/session/{id}/permission`)
  werden nicht angezeigt; im Zweifel die CLI nehmen.
- **Lokal only:** bindet an `127.0.0.1`, nicht ins Netz.
