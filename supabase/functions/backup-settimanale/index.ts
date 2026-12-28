// Funzione server: copia di sicurezza di tutti i dati del gestionale (tabelle) in un unico file JSON.
// La chiama ogni settimana lo script Google "Backup gestionale" (account bocciardigestionale), che salva il file
// in Google Drive (cartella "Backup gestionale") e tiene le ultime 12 copie.
//
// Pubblicare con "Verify JWT" disattivato. È protetta da una parola d'ordine:
//   segreto su Supabase (Edge Functions → Secrets): BACKUP_TOKEN = una parola lunga inventata da te
//   la stessa parola va nello script Google (TOKEN).
// Le foto e i PDF non sono dentro: restano nell'archivio file di Supabase e in Drive.
// Non vanno nel backup solo le chiavi segrete delle notifiche e gli indirizzi tecnici dei telefoni iscritti.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const TABELLE = [
  "clienti", "fornitori", "tecnici", "impianti", "materiali_impianto", "rapporti", "righe_rapporto", "preventivi", "righe_preventivo",
  "ddt_acquisto", "righe_ddt_acquisto", "ddt_in_arrivo", "prelievi_ddt", "abbinamenti_fornitore", "movimenti_materiali", "materiali",
  "scadenziario", "richieste", "fgas", "spese_aziendali", "progetti_file", "archivi", "tipologie_pagamento", "modalita_pagamento",
  "banche", "province", "nazioni", "periodi", "stati_documento", "tariffe", "tariffe_preventivo", "unita_misura", "note_dashboard",
  "sezioni", "profili", "permessi", "sinonimi_ricerca", "registro",
  "acconti_clienti", "accordi_chiamata", "fasce_chiamata", "impostazioni", "documenti_spese", "progetti_visti", "preferenze_utente",
  "unioni_materiali", "correzioni_impianti", "compiti", "compiti_messaggi", "compiti_visti", "voci_impianto", "voci_impianto_kit", "ambienti_tipo", "ambienti_tipo_voci",
  "serie_civili", "serie_frutti", "quadri_contenitori", "lavori_categorie", "lavori_categorie_materiali", "lavori_preventivo",
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const token = Deno.env.get("BACKUP_TOKEN");
  if (!token || token.length < 16) return json({ errore: "Manca il segreto BACKUP_TOKEN (almeno 16 caratteri) su Supabase" }, 500);
  if (req.headers.get("x-backup-token") !== token) return json({ errore: "Parola d'ordine sbagliata" }, 401);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const tabelle: Record<string, unknown[]> = {};
  const saltate: Record<string, string> = {};
  for (const t of TABELLE) {
    const righe: unknown[] = [];
    let errore = "";
    for (let da = 0; ; da += 1000) {
      const { data, error } = await db.from(t).select("*").range(da, da + 999);
      if (error) { errore = error.message; break; }
      righe.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    // Tabella che non esiste (script non eseguito): si salta e si dice
    if (errore) saltate[t] = errore; else tabelle[t] = righe;
  }
  const conteggi = Object.fromEntries(Object.entries(tabelle).map(([t, r]) => [t, r.length]));
  return json({ gestionale: "Bocciardi Impianti", creato_il: new Date().toISOString(), conteggi, saltate, tabelle });
});
