# ClawCode Client

Desktop-Hülle um das Cowork-Frontend. Beim Start:

1. sucht die Engine (`clawcode`) und startet sie bei Bedarf auf `127.0.0.1:4399`
2. liefert die Oberfläche aus `web/` auf einem freien lokalen Port
3. proxyt `/rpc/*` zur Engine – die Basic-Auth bleibt im Hauptprozess
4. öffnet ein Fenster mit der Oberfläche

## Entwickeln

```sh
cd client
bun install          # oder npm install
./node_modules/.bin/electron .
```

Die Engine wird über `CLAWCODE_BIN` gesucht (Standard: `clawcode` im PATH).
Das Serverpasswort liegt in `~/.config/clawcode/server-password` und wird beim
ersten Start erzeugt.

## AppImage bauen

```sh
cd client
node node_modules/.bin/electron-builder --linux AppImage
# Ergebnis: dist/ClawCode-<version>-x86_64.AppImage
```

Enthalten sind die Oberfläche (aus `../web`) und Electron. **Nicht** enthalten
ist die Engine – die AppImage ruft `clawcode` aus dem PATH auf. Für eine
vollständig eigenständige AppImage muss das Binary als `extraResources`
mitgepackt und `CLAWCODE_BIN` im `main.js` auf den Ressourcenpfad gesetzt werden.

## Stand

- Fenster, Engine-Start, Proxy, externer Link im Systembrowser: funktioniert
- Getestet: Start aus dem Quellbaum und aus der gebauten AppImage (`0.1.0`, 103 MB)
- Offen: Engine mitpacken, Icon im Fenster/Taskleiste prüfen, Auto-Update
