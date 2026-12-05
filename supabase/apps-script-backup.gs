// Script Google "Backup gestionale" (account bocciardigestionale@gmail.com, progetto SEPARATO da quello delle mail).
// Ogni domenica notte chiede al gestionale la copia di tutti i dati e la salva compressa in Drive,
// nella cartella "Backup gestionale". Tiene le ultime 12 copie (3 mesi) e cancella le più vecchie.
const URL_BACKUP = "https://rvnjbpfhvhtfjowjlvxy.supabase.co/functions/v1/swift-action"; // Endpoint URL della funzione "backup-settimanale" su Supabase
const TOKEN = "SCRIVI-QUI-LA-STESSA-PAROLA-DI-BACKUP_TOKEN";
const CARTELLA = "Backup gestionale";
const COPIE_DA_TENERE = 12;

function backupSettimanale() {
  const r = UrlFetchApp.fetch(URL_BACKUP, { method: "post", headers: { "x-backup-token": TOKEN }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error("Backup non riuscito (" + r.getResponseCode() + "): " + r.getContentText().slice(0, 300));
  const dati = JSON.parse(r.getContentText());
  const cartelle = DriveApp.getFoldersByName(CARTELLA);
  const cartella = cartelle.hasNext() ? cartelle.next() : DriveApp.createFolder(CARTELLA);
  const nome = "backup-gestionale-" + Utilities.formatDate(new Date(), "Europe/Rome", "yyyy-MM-dd") + ".json";
  const zip = Utilities.gzip(Utilities.newBlob(r.getContentText(), "application/json", nome), nome + ".gz");
  cartella.createFile(zip);
  // Solo le ultime copie
  const file = [];
  const it = cartella.getFiles();
  while (it.hasNext()) { const f = it.next(); if (/^backup-gestionale-/.test(f.getName())) file.push(f); }
  file.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  file.slice(COPIE_DA_TENERE).forEach(function (f) { f.setTrashed(true); });
  console.log("Backup salvato: " + nome + ".gz · " + JSON.stringify(dati.conteggi) + (Object.keys(dati.saltate || {}).length ? " · saltate: " + Object.keys(dati.saltate).join(", ") : ""));
}

// Eseguila UNA volta: fa partire il backup ogni domenica tra le 3 e le 4 di notte (tocca solo i suoi attivatori)
function attivaBackup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "backupSettimanale") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("backupSettimanale").timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
  console.log("Backup automatico attivo: ogni domenica notte.");
  backupSettimanale();
}
