# Twitch AdBlock für uBlock Origin

Das Skript wechselt bei Werbung auf eine andere Twitch-Quelle, möglichst in der gewählten Qualität. Bei Bedarf sinkt die Auflösung vorübergehend. **Zeigen alle Quellen Werbung, wartet der Player, bis wieder Livebild verfügbar ist.** Das Vorladen von Ersatzstreams erhöht den Datenverbrauch.

## Installation in Firefox

1. Im Dashboard von uBlock Origin unter **Einstellungen** die Option **Ich bin ein erfahrener Benutzer** aktivieren und auf das Zahnrad klicken.
2. Den bisherigen Wert von [`userResourcesLocation`](https://github.com/gorhill/uBlock/wiki/Advanced-settings#userresourceslocation) sichern. `unset` oder die bisherige Twitch-Skript-URL durch die folgende Adresse ersetzen. Andere URLs mit Leerzeichen getrennt beibehalten und **Änderungen übernehmen**.

   ```text
   https://raw.githubusercontent.com/W-A-T-T-E/Twitch-AdBlock/51177eb501b552a0fae3dc3ad744cce6775123c7/twitch-adblock-ublock-origin.js
   ```

3. Unter **Meine Filter** diese Zeile einmal eintragen und die Änderungen übernehmen.

   ```text
   twitch.tv##+js(twitch-videoad)
   ```

4. Andere Twitch-Werbeblocker deaktivieren und Firefox neu starten.

**Updates** – Der Link ist auf Version `1.3.4-handoff.9` festgelegt. Für ein Update die bisherige URL durch die neue aus dieser Anleitung ersetzen.

**Entfernen** – Den gesicherten Wert wiederherstellen und die Filterzeile entfernen, falls du sie neu hinzugefügt hast.

Basiert auf [TwitchAdBlock HQ 1.3.4](https://github.com/Nello1717/TwitchAdBlock) und [TwitchAdSolutions](https://github.com/pixeltris/TwitchAdSolutions). [MIT-Lizenz](./LICENSE).
