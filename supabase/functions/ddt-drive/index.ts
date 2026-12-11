// Funzione server: controlla le cartelle Google Drive e porta i file nuovi nel gestionale (il resto lo fa il gestionale aperto):
//  - "DDT BOCCIARDI IMPIANTI": i PDF vanno tra i "DDT in arrivo" (ddt_in_arrivo, archivio "ddt_acquisto/in-arrivo")
//  - "Progetti clienti" (anche le sottocartelle): tutti i file vanno in progetti_file (archivio "progetti"), da smistare
//    per cliente e argomento; documenti e fogli Google vengono salvati in PDF. Script 0059.
// La chiama Supabase ogni 5 minuti (script 0057) e il gestionale quando si apre la sezione DDT di Acquisto.
//
// Segreti su Supabase (Edge Functions → Secrets):
//   GOOGLE_SERVICE_ACCOUNT  = il file JSON della chiave del service account Google (tutto il contenuto)
//   DDT_DRIVE_CARTELLA      = (facoltativo) l'ID della cartella Drive; senza, vale quella "DDT BOCCIARDI IMPIANTI"
//   PROGETTI_DRIVE_CARTELLA = (facoltativo) l'ID della cartella "Progetti clienti"
// Le cartelle Drive vanno condivise (come Visualizzatore) con l'e-mail del service account.
//
// Preventivi dei fornitori nuovi (sottocartella "Preventivi fornitori"): notifica sul telefono (Web Push) a chi
// può vedere la sezione Preventivi fornitori (admin e utenti con il permesso). Usa le chiavi della funzione "notifiche".
//
// Pubblicare con "Verify JWT" disattivato: la funzione legge solo la cartella e non restituisce dati dei DDT.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const CARTELLA = Deno.env.get("DDT_DRIVE_CARTELLA") || "1hWqYSfkbZvu3kzrp8EGm5V3F_tkadM0t";
const PROGETTI = Deno.env.get("PROGETTI_DRIVE_CARTELLA") || "1FpW8u3DFjcLt22frVUj6k-wES0O3Cdvp";
const MAX_BYTE = 45 * 1024 * 1024;
const SITO = "https://bocciardimpianti.github.io/gestionale/";

// Notifica dei preventivi dei fornitori appena arrivati (se le notifiche non sono configurate, non fa niente)
async function avvisaPreventivi(db: ReturnType<typeof createClient>, nomi: string[]) {
  if (!nomi.length) return 0;
  const { data: chiavi } = await db.from("chiavi_notifiche").select("pubblica, privata").eq("id", 1).maybeSingle();
  if (!chiavi) return 0;
  webpush.setVapidDetails(SITO, chiavi.pubblica, chiavi.privata);
  const [{ data: admin }, { data: conPermesso }] = await Promise.all([
    db.from("profili").select("id").eq("ruolo", "admin").eq("attivo", true),
    db.from("permessi").select("utente_id").eq("sezione", "preventivi_fornitori").eq("vedere", true),
  ]);
  const ids = [...new Set([...(admin ?? []).map((p) => p.id as string), ...(conPermesso ?? []).map((p) => p.utente_id as string)])];
  if (!ids.length) return 0;
  const { data: attivi } = await db.from("profili").select("id").in("id", ids).eq("attivo", true);
  const { data: iscrizioni } = await db.from("push_iscrizioni").select("id, endpoint, p256dh, auth").in("utente_id", (attivi ?? []).map((p) => p.id as string));
  const pulito = (n: string) => n.replace(/\.pdf$/i, "").replace(/\s+/g, " ").trim();
  const messaggio = nomi.length === 1
    ? { titolo: "Nuovo preventivo da fornitore", testo: pulito(nomi[0]).slice(0, 160) }
    : { titolo: `${nomi.length} nuovi preventivi da fornitori`, testo: nomi.slice(0, 4).map(pulito).join(" · ").slice(0, 200) };
  let inviate = 0;
  await Promise.all((iscrizioni ?? []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ ...messaggio, url: `${SITO}#/s/preventivi_fornitori`, tag: `preventivi-fornitori-${Date.now()}` }), { TTL: 86400, urgency: "high" });
      inviate++;
    } catch (e) {
      const codice = (e as { statusCode?: number }).statusCode;
      if (codice === 404 || codice === 410) await db.from("push_iscrizioni").delete().eq("id", s.id);
    }
  }));
  return inviate;
}

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const testo64 = (s: string) => b64url(new TextEncoder().encode(s));

// Accesso a Drive con il service account (JWT firmato con la sua chiave privata)
async function tokenGoogle(sa: { client_email: string; private_key: string }) {
  const ora = Math.floor(Date.now() / 1000);
  const testa = testo64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const corpo = testo64(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/drive.readonly",
    aud: "https://oauth2.googleapis.com/token", iat: ora, exp: ora + 3600,
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const chiave = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const firma = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", chiave, new TextEncoder().encode(`${testa}.${corpo}`)));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${testa}.${corpo}.${b64url(firma)}` }),
  });
  const d = await r.json();
  if (!r.ok || !d.access_token) throw new Error("Accesso a Google non riuscito: " + (d.error_description ?? d.error ?? r.status));
  return d.access_token as string;
}

type FileDrive = { id: string; name: string; mimeType: string; size?: string; description?: string; cartella: string };
// Tutti i file di una cartella e delle sue sottocartelle (con il percorso delle sottocartelle)
async function fileDi(token: string, cartella: string, percorso = "", profondita = 0): Promise<FileDrive[]> {
  const out: FileDrive[] = [];
  let pagina = "";
  do {
    const q = encodeURIComponent(`'${cartella}' in parents and trashed = false`);
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size,description)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true${pagina ? `&pageToken=${pagina}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error?.message ?? String(r.status));
    for (const f of d.files ?? []) {
      // "_mail": le mail salvate dallo script di Gmail (lette insieme al file a cui appartengono, non sono progetti)
      if (f.mimeType === "application/vnd.google-apps.folder") { if (profondita < 5 && f.name !== "_mail") out.push(...await fileDi(token, f.id, percorso ? `${percorso}/${f.name}` : f.name, profondita + 1)); }
      else out.push({ ...f, cartella: percorso });
    }
    pagina = d.nextPageToken ?? "";
  } while (pagina);
  return out;
}

// Progetti clienti: i file nuovi nell'archivio "progetti" e in progetti_file
async function progetti(token: string, db: ReturnType<typeof createClient>) {
  let files: FileDrive[];
  try { files = await fileDi(token, PROGETTI); } catch (e) { return { errore: "Cartella Progetti clienti non leggibile (è condivisa con l'account di servizio?): " + (e as Error).message }; }
  if (!files.length) return { nuovi: 0 };
  const visti = new Set<string>();
  for (let i = 0; i < files.length; i += 200) {
    const { data } = await db.from("progetti_file").select("drive_id").in("drive_id", files.slice(i, i + 200).map((f) => f.id));
    for (const x of data ?? []) visti.add(x.drive_id);
  }
  let nuovi = 0;
  const errori: string[] = [];
  const preventivi: string[] = [];
  for (const f of files.filter((f) => !visti.has(f.id)).slice(0, 40)) {
    // Documenti e fogli Google: salvati in PDF; gli altri file come sono
    const google = f.mimeType.startsWith("application/vnd.google-apps.");
    if (google && !/document|spreadsheet|presentation|drawing/.test(f.mimeType)) continue;
    if (Number(f.size ?? 0) > MAX_BYTE) { errori.push(`${f.name}: troppo grande`); continue; }
    const url = google
      ? `https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=application/pdf`
      : `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) { errori.push(`${f.name}: download non riuscito (${r.status})`); continue; }
    const dati = new Uint8Array(await r.arrayBuffer());
    const nome = google ? `${f.name}.pdf` : f.name;
    const tipo = google ? "application/pdf" : f.mimeType;
    const estensione = nome.includes(".") ? nome.slice(nome.lastIndexOf(".")).toLowerCase().replace(/[^.a-z0-9]/g, "") : "";
    const percorso = `drive/${f.id}${estensione}`;
    const up = await db.storage.from("progetti").upload(percorso, dati, { contentType: tipo, upsert: true });
    if (up.error) { errori.push(`${f.name}: ${up.error.message}`); continue; }
    // Mail da cui arriva il file (lo script di Gmail scrive nella descrizione "mail:<id del file .json>")
    let mail: unknown = null;
    const idMail = /^mail:([\w-]+)/.exec(f.description ?? "")?.[1];
    if (idMail) {
      const rm = await fetch(`https://www.googleapis.com/drive/v3/files/${idMail}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } });
      if (rm.ok) mail = await rm.json().catch(() => null);
    }
    const riga = { drive_id: f.id, nome_file: nome, cartella: f.cartella || null, percorso, tipo, dimensione: dati.length };
    let { error } = await db.from("progetti_file").insert(mail ? { ...riga, mail } : riga);
    // Script 0066 non ancora eseguito: si salva senza la mail
    if (error && /mail/.test(error.message) && mail) ({ error } = await db.from("progetti_file").insert(riga));
    if (error && !/duplicate|unique/i.test(error.message)) { errori.push(`${f.name}: ${error.message}`); continue; }
    if (!error) { nuovi++; if (/^preventivi fornitori/i.test(f.cartella)) preventivi.push(nome); }
  }
  const notificati = await avvisaPreventivi(db, preventivi).catch(() => 0);
  return { nuovi, errori, preventivi: preventivi.length, notificati };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const grezzo = Deno.env.get("GOOGLE_SERVICE_ACCOUNT");
    if (!grezzo) return json({ errore: "Manca il segreto GOOGLE_SERVICE_ACCOUNT su Supabase" }, 500);
    const sa = JSON.parse(grezzo);
    const token = await tokenGoogle(sa);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // PDF nella cartella (anche Drive condivisi)
    const q = encodeURIComponent(`'${CARTELLA}' in parents and mimeType = 'application/pdf' and trashed = false`);
    const elenco = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,createdTime)&pageSize=200&orderBy=createdTime&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } });
    const dati = await elenco.json();
    if (!elenco.ok) throw new Error("Cartella Drive non leggibile (è condivisa con " + sa.client_email + "?): " + (dati.error?.message ?? elenco.status));
    const files = (dati.files ?? []) as { id: string; name: string }[];
    // Progetti clienti (script 0059): se la tabella non c'è ancora, si salta
    const prog = await progetti(token, db).catch((e) => ({ errore: (e as Error).message }));
    if (!files.length) return json({ nuovi: 0, cartella: 0, progetti: prog });

    const { data: gia, error: e1 } = await db.from("ddt_in_arrivo").select("drive_id").in("drive_id", files.map((f) => f.id));
    if (e1) throw new Error(e1.message);
    const visti = new Set((gia ?? []).map((x) => x.drive_id));
    let nuovi = 0;
    const errori: string[] = [];
    for (const f of files.filter((f) => !visti.has(f.id))) {
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) { errori.push(`${f.name}: download non riuscito (${r.status})`); continue; }
      const pdf = new Uint8Array(await r.arrayBuffer());
      const percorso = `in-arrivo/${f.id}.pdf`;
      const up = await db.storage.from("ddt_acquisto").upload(percorso, pdf, { contentType: "application/pdf", upsert: true });
      if (up.error) { errori.push(`${f.name}: ${up.error.message}`); continue; }
      const { error } = await db.from("ddt_in_arrivo").insert({ drive_id: f.id, nome_file: f.name, percorso });
      if (error && !/duplicate|unique/i.test(error.message)) { errori.push(`${f.name}: ${error.message}`); continue; }
      if (!error) nuovi++;
    }
    return json({ nuovi, cartella: files.length, errori, progetti: prog });
  } catch (e) {
    return json({ errore: (e as Error).message }, 500);
  }
});
