// Salva gli allegati delle mail inoltrate da Aruba nelle cartelle Drive del gestionale. Gira ogni 5 minuti.
// Ogni MESSAGGIO viene elaborato una sola volta (anche quando Gmail raggruppa più mail con lo stesso oggetto).
// Etichette sulla mail:
//   "Salvata in Drive"  = allegati salvati
//   "Non salvata"       = nessun allegato utile (es. conferme d'ordine, fatture): controlla se serviva
//   "Errore salvataggio"= qualcosa è andato storto: riprova da sola al giro dopo
//  - DDT / bolle dei fornitori -> cartella "DDT BOCCIARDI IMPIANTI" (un PDF identico già salvato non si salva due volte)
//  - offerte / preventivi dei fornitori -> "Progetti clienti / Preventivi fornitori"
//  - fatture, ordini, conferme, visure, promo -> non salvati (etichetta "Non salvata")
//  - tutti gli altri PDF -> "Progetti clienti" (nel gestionale: da smistare), così nessuna mail va persa
const CARTELLA_DDT = "1hWqYSfkbZvu3kzrp8EGm5V3F_tkadM0t";       // DDT BOCCIARDI IMPIANTI
const CARTELLA_PROGETTI = "1FpW8u3DFjcLt22frVUj6k-wES0O3Cdvp";  // Progetti clienti
const SOTTOCARTELLA_PREVENTIVI = "Preventivi fornitori";
// Fornitori: dominio della mail -> nome messo davanti ai file dei preventivi. Aggiungine altri qui.
const FORNITORI = { "palagini.it": "PALAGINI", "cllatspa.it": "CLLAT", "cllat.eu": "CLLAT", "mefsrl.it": "MEF" };
const MAX_BYTE = 45 * 1024 * 1024;
const GIORNI = 20;

const PAROLE_DDT = /\bddt\b|d\.d\.t|documento.?di.?trasporto|documento.?di.?consegna|\bbolla\b|bolla di vendita|\bBL\/VEN\b/i;
const PAROLE_PREVENTIVO = /(^|[^a-z])prev([^a-z]|$)|preventiv|offert|quotazion|\bXC\/STD\b/i;
const PAROLE_DA_IGNORARE = /fattur|visura|visuord|conferm|ordin|listin|estratto|sollecit|promo|newsletter|scadenz|pagament|bonific|nota.?di.?credito|auguri/i;
const PAROLE_PROGETTI = /progett|scheda|tavola|planimetri|schema|brochure|catalog/i;

function etichetta(nome) {
  return GmailApp.getUserLabelByName(nome) || GmailApp.createLabel(nome);
}

function sottocartella(madre, nome) {
  const c = madre.getFoldersByName(nome);
  return c.hasNext() ? c.next() : madre.createFolder(nome);
}

function pulisci(t) {
  return String(t || "").replace(/[\/:*?<>|]+/g, "-").replace(/\s+/g, " ").trim();
}

// Salva il file solo se nella cartella non c'è già un file con lo stesso nome e la stessa grandezza
// (Palagini a volte manda la stessa bolla 2 o 3 volte)
function salvaUnaVolta(cartella, blob, nome) {
  const dimensione = blob.getBytes().length;
  const uguali = cartella.getFilesByName(nome);
  while (uguali.hasNext()) {
    if (uguali.next().getSize() === dimensione) return null;
  }
  return cartella.createFile(blob).setName(nome);
}

// La mail da cui arriva il file: salvata in "_mail" e collegata al file (il gestionale la legge da li)
function conMail(file, m, cartellaProgetti) {
  if (!file) return file;
  try {
    const dati = {
      da: m.getFrom(),
      a: m.getTo(),
      cc: m.getCc(),
      data: m.getDate().toISOString(),
      oggetto: m.getSubject(),
      testo: (m.getPlainBody() || "").slice(0, 20000),
      allegati: m.getAttachments({ includeInlineImages: false }).map(function (a) { return a.getName(); }),
    };
    const j = sottocartella(cartellaProgetti, "_mail").createFile(file.getId() + ".json", JSON.stringify(dati), "application/json");
    file.setDescription("mail:" + j.getId());
  } catch (e) {
    console.log("Mail non salvata: " + e);
  }
  return file;
}

// Restituisce quanti file sono stati salvati (anche quelli già presenti contano come salvati)
function salvaMail(m, cartellaDdt, cartellaProgetti) {
  let salvati = 0;
  const da = m.getFrom().toLowerCase();
  const oggetto = m.getSubject() || "";
  const testo = (m.getPlainBody() || "").slice(0, 400);
  const dominio = Object.keys(FORNITORI).find(function (f) { return da.indexOf(f) >= 0; });
  const tutto = oggetto + " " + testo;
  let tipoMail = "";
  if (PAROLE_DDT.test(tutto)) tipoMail = "ddt";
  else if (PAROLE_PREVENTIVO.test(tutto)) tipoMail = "preventivo";
  else if (PAROLE_DA_IGNORARE.test(tutto)) tipoMail = "ignora";
  // Nome del cliente scritto da Palagini nell'oggetto dopo l'asterisco
  const parti = oggetto.split("*");
  const riferimento = (parti[1] || "").trim();
  const nomeFornitore = dominio ? FORNITORI[dominio] : "";

  const allegati = m.getAttachments({ includeInlineImages: false });
  for (let i = 0; i < allegati.length; i++) {
    const a = allegati[i];
    const nome = a.getName() || "allegato";
    const pdf = /\.pdf$/i.test(nome) || a.getContentType() === "application/pdf";
    if (!pdf && !/\.(jpe?g|png|dwg|dxf|docx?|xlsx?)$/i.test(nome)) continue;
    if (/^image[0-9a-f]+\.(jpe?g|png)$/i.test(nome)) continue; // loghi nelle firme
    if (a.getSize() > MAX_BYTE) { console.log("Troppo grande, saltato: " + nome); continue; }

    // Prima decide il nome del file, se non dice niente decide la mail
    let tipo = tipoMail || "altro";
    if (PAROLE_DDT.test(nome)) tipo = "ddt";
    else if (PAROLE_PREVENTIVO.test(nome)) tipo = "preventivo";
    else if (PAROLE_DA_IGNORARE.test(nome)) tipo = "ignora";
    else if (PAROLE_PROGETTI.test(nome) && tipo !== "ddt") tipo = "altro";
    if (tipo === "ignora") { console.log("Ignorato (" + oggetto + "): " + nome); continue; }

    if (tipo === "ddt" && pdf) {
      salvaUnaVolta(cartellaDdt, a.copyBlob(), nome);
    } else if (tipo === "preventivo" && pdf) {
      const titolo = [nomeFornitore, pulisci(parti[0]), pulisci(riferimento)].filter(function (x) { return x; }).join(" - ");
      const f = salvaUnaVolta(sottocartella(cartellaProgetti, SOTTOCARTELLA_PREVENTIVI), a.copyBlob(), titolo + ".pdf");
      conMail(f, m, cartellaProgetti);
    } else {
      // Tutto il resto (progetti, schede, brochure, file senza parole chiave): tra i progetti da smistare
      const nomeFile = nomeFornitore ? nomeFornitore + " - " + pulisci(oggetto) + " - " + nome : nome;
      const f = salvaUnaVolta(cartellaProgetti, a.copyBlob(), nomeFile);
      conMail(f, m, cartellaProgetti);
    }
    salvati++;
  }
  return salvati;
}

function salvaAllegati() {
  // Due giri insieme non devono mai partire (creerebbero doppioni)
  const lucchetto = LockService.getScriptLock();
  if (!lucchetto.tryLock(5000)) return;
  try {
    const fatta = etichetta("Salvata in Drive");
    const scartata = etichetta("Non salvata");
    const errore = etichetta("Errore salvataggio");
    const cartellaDdt = DriveApp.getFolderById(CARTELLA_DDT);
    const cartellaProgetti = DriveApp.getFolderById(CARTELLA_PROGETTI);
    // Messaggi già elaborati (id -> quando): così una mail nuova nella stessa conversazione non si perde
    // e quelle vecchie non si salvano di nuovo
    const prop = PropertiesService.getScriptProperties();
    let fatti = {};
    try { fatti = JSON.parse(prop.getProperty("fatti") || "{}"); } catch (e) { fatti = {}; }
    const limite = Date.now() - (GIORNI + 5) * 24 * 3600 * 1000;

    const discussioni = GmailApp.search("has:attachment newer_than:" + GIORNI + "d -in:spam -in:trash", 0, 100);
    let nuove = 0, file = 0, errori = 0;
    for (let i = 0; i < discussioni.length; i++) {
      const d = discussioni[i];
      const messaggi = d.getMessages();
      let salvatiQui = 0, nuoviQui = 0, erroreQui = false;
      for (let k = 0; k < messaggi.length; k++) {
        const m = messaggi[k];
        if (fatti[m.getId()]) continue;
        if (m.getDate().getTime() < limite) { fatti[m.getId()] = Date.now(); continue; }
        try {
          salvatiQui += salvaMail(m, cartellaDdt, cartellaProgetti);
          fatti[m.getId()] = Date.now();
          nuoviQui++;
        } catch (e) {
          // Non si segna come fatto: riprova al giro dopo
          console.log("Errore con la mail: " + m.getSubject() + " -> " + e);
          erroreQui = true;
          errori++;
        }
      }
      if (erroreQui) d.addLabel(errore);
      if (!nuoviQui) continue;
      nuove += nuoviQui;
      file += salvatiQui;
      if (salvatiQui) { d.addLabel(fatta); d.removeLabel(scartata); if (!erroreQui) d.removeLabel(errore); }
      else if (!erroreQui) d.addLabel(scartata);
    }
    // Si tengono solo gli ultimi giorni (lo spazio per i dati dello script è poco)
    Object.keys(fatti).forEach(function (id) { if (fatti[id] < limite) delete fatti[id]; });
    prop.setProperty("fatti", JSON.stringify(fatti));
    console.log("Fatto: " + nuove + " mail nuove, " + file + " file salvati, " + errori + " errori.");
  } finally {
    lucchetto.releaseLock();
  }
}

// Eseguila UNA volta: le mail già passate (con l'etichetta "Salvata in Drive") vengono segnate come fatte,
// così non si salvano di nuovo; poi fa partire salvaAllegati ogni 5 minuti
function attiva() {
  const fatti = {};
  const vecchie = GmailApp.search('has:attachment newer_than:' + GIORNI + 'd label:"Salvata in Drive"', 0, 300);
  vecchie.forEach(function (d) { d.getMessages().forEach(function (m) { fatti[m.getId()] = Date.now(); }); });
  PropertiesService.getScriptProperties().setProperty("fatti", JSON.stringify(fatti));
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("salvaAllegati").timeBased().everyMinutes(5).create();
  console.log("Controllo automatico attivo ogni 5 minuti. Mail già passate segnate: " + Object.keys(fatti).length);
}
