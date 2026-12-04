import { leggiTutto, supabase } from "./supabase";
import { scritteDaPdf } from "./ddtPdf";

// Progetti e schede dei clienti (script 0059): i file arrivati dalla cartella Drive "Progetti clienti" vengono letti
// qui nel gestionale (nome del file, sottocartella di Drive e, per i PDF, il testo) e smistati:
//  - cliente: il nome dell'anagrafica trovato nel file (nome e cognome in qualsiasi ordine);
//  - argomento: Bagni, Caldaia, Clima… dalle parole del file (nel nome del file e nella cartella contano di più).
// Nessun dato va a servizi esterni. Quello che non si capisce resta "da smistare" e si assegna a mano.

export type ProgettoFile = {
  id: number; drive_id: string | null; nome_file: string; cartella: string | null; percorso: string; tipo: string | null; dimensione: number | null;
  stato: string; cliente_id: number | null; categoria: string | null; motivo: string | null; a_mano: boolean; creato_il: string;
  // Mail da cui è arrivato il file (script 0066), salvata dallo script di Gmail
  mail?: MailFile | null;
};
/** Lo stesso file arrivato più volte (es. Palagini manda due volte la stessa offerta): se ne tiene uno solo, il più recente */
export function senzaDoppioni<T extends ProgettoFile>(lista: T[]): T[] {
  const visti = new Set<string>();
  return lista.filter((x) => {
    const k = `${x.nome_file.trim().toLowerCase()}|${x.dimensione ?? ""}`;
    if (visti.has(k)) return false;
    visti.add(k);
    return true;
  });
}
export type MailFile = { da?: string; a?: string; cc?: string; data?: string; oggetto?: string; testo?: string; allegati?: string[] };

export const CATEGORIE_PROGETTO: { nome: string; icona: string; parole: RegExp }[] = [
  { nome: "Bagni", icona: "🛁", parole: /\bbagn[oi]\b|sanitar|\bwc\b|vaso sospes|lavab|bidet|\bdocci|piatto doccia|mobile bagno|miscelator|rubinett|vasca/g },
  { nome: "Caldaia", icona: "🔥", parole: /caldai|condensazion|generatore di calore|canna fumaria|fumi\b/g },
  { nome: "Clima", icona: "❄️", parole: /climatizz|condizionator|\bsplit\b|multisplit|unit[aà] (esterna|interna)|canalizzat|aria condizionata|\bvrv\b|\bvrf\b/g },
  { nome: "Riscaldamento", icona: "♨️", parole: /radiante|riscaldamento|collettor|termosifon|radiator|pompa di calore|scaldasalviett|ventilconvettor|fan ?coil/g },
  { nome: "Acqua calda", icona: "🚿", parole: /scaldabagno|bollitor|acqua calda sanitaria|\bpuffer\b|accumulo acqua|solare termico/g },
  { nome: "Elettrico", icona: "⚡", parole: /impianto elettrico|quadro elettrico|centralino|interruttor|unifilare|punti? luce|\bprese\b|domotic|illuminazion|\bled\b/g },
  { nome: "Fotovoltaico", icona: "☀️", parole: /fotovoltaic|inverter|pannelli solari|moduli fv|\bkwp\b|batteri[ae] di accumulo|accumulo elettrico/g },
  { nome: "Allarme e videosorveglianza", icona: "🚨", parole: /allarm|antifurto|videosorvegl|telecamer|\btvcc\b|\bnvr\b|\bdvr\b|sensor[ei] volumetric/g },
  { nome: "Automazioni", icona: "🚧", parole: /cancell|automazion|motoriduttor|basculant|serrand|barriera/g },
  { nome: "Cucina", icona: "🍳", parole: /cucina|piano cottura|\bcappa\b|lavastovigli|\bforno\b/g },
  { nome: "Gas", icona: "🧯", parole: /impianto gas|tubazione gas|contatore gas|\bmetano\b|\bgpl\b/g },
  { nome: "Planimetrie e progetti", icona: "📐", parole: /planimetri|\bpiant[ae]\b|progett|\btavola\b|prospett|\bdwg\b|\bdxf\b|scala 1 ?[:/]|rilievo/g },
  { nome: "Documenti", icona: "📄", parole: /dichiarazione di conformit|\bdico\b|librett|certificat|collaud|garanzi|contratt|\bfattur|preventiv|offerta/g },
];
export const ALTRO = { nome: "Altro", icona: "📁" };
// Preventivi mandati dai fornitori (Palagini, CLLAT, MEF…): lo script di Gmail li mette nella sottocartella
// "Preventivi fornitori" di "Progetti clienti"; nella scheda del cliente hanno una linguetta tutta loro.
export const PREVENTIVI_FORNITORI = { nome: "Preventivi da fornitori", icona: "🧾" };
export const CARTELLA_PREVENTIVI_FORNITORI = /preventivi (da )?fornitori/;
export const FOTO = { nome: "Foto", icona: "📷" };
export const iconaCategoria = (nome: string | null) =>
  [...CATEGORIE_PROGETTO, ALTRO, FOTO, PREVENTIVI_FORNITORI].find((c) => c.nome === nome)?.icona ?? "📁";

export const normalizza = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[_\-.,;:()/\\'"’]+/g, " ").replace(/\s+/g, " ").trim();
const VUOTE = new Set(["srl", "spa", "snc", "sas", "srls", "ditta", "studio", "sig", "sig ra", "sigra", "dott", "ing", "geom", "arch", "di", "de", "del", "della", "e", "la", "il", "lo", "condominio", "via", "presso", "progetto", "impianti", "costruzioni", "edile", "edilizia", "immobiliare", "societa", "agricola"]);

// Argomenti generici: valgono solo se il file non parla di un impianto preciso (un progetto del bagno va in Bagni)
const GENERICHE = new Set(["Planimetrie e progetti", "Documenti"]);

/** Argomento del file: la categoria con più parole trovate (nome del file e cartella valgono 4 volte il testo) */
export function categoriaDi(nome: string, cartella: string, testo: string, tipo: string | null): { categoria: string; parole: string[] } {
  if (CARTELLA_PREVENTIVI_FORNITORI.test(normalizza(cartella))) return { categoria: PREVENTIVI_FORNITORI.nome, parole: [] };
  const testa = normalizza(`${cartella} ${nome}`), corpo = normalizza(testo).slice(0, 60000);
  let migliore = { categoria: "", punti: 0, parole: [] as string[] };
  for (const c of [...CATEGORIE_PROGETTO.filter((x) => !GENERICHE.has(x.nome)), ...CATEGORIE_PROGETTO.filter((x) => GENERICHE.has(x.nome))]) {
    if (GENERICHE.has(c.nome) && migliore.punti) break;
    const inTesta = testa.match(c.parole) ?? [], inCorpo = corpo.match(c.parole) ?? [];
    const punti = inTesta.length * 4 + Math.min(inCorpo.length, 25);
    if (punti > migliore.punti) migliore = { categoria: c.nome, punti, parole: [...new Set([...inTesta, ...inCorpo])].slice(0, 4) };
  }
  if (migliore.punti) return { categoria: migliore.categoria, parole: migliore.parole };
  return { categoria: /^image\//.test(tipo ?? "") ? FOTO.nome : ALTRO.nome, parole: [] };
}

// Parole uguali o quasi (una lettera di differenza nelle parole lunghe: SAMANTA = SAMANTHA)
function quasiUguale(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}
const ETICHETTE_CLIENTE = new Set(["committente", "cliente", "spett", "spettabile", "sig", "sigg", "intestatario", "proprietario", "ditta", "richiedente"]);

/**
 * Cliente del file: il nome dell'anagrafica trovato nel nome del file, nella cartella o nel testo.
 * Nel testo le parole del nome (in qualsiasi ordine) devono essere vicine tra loro; vale di più dopo
 * "Committente", "Cliente", "Spett.le"…; un cognome che ha un solo cliente basta se è nel nome del file o della cartella.
 */
export function clienteDi(nome: string, cartella: string, testo: string, clienti: { id: number; nome: string }[]) {
  const testa = normalizza(`${cartella} ${nome}`).split(" ").filter(Boolean);
  const corpo = normalizza(testo).slice(0, 120000).split(" ").filter(Boolean);
  // posizioni di ogni parola nel testo (per cercare in fretta)
  const indice = new Map<string, number[]>();
  corpo.forEach((w, k) => { if (w.length >= 3) { const l = indice.get(w); if (l) l.push(k); else indice.set(w, [k]); } });
  const vocaboli = [...indice.keys()];
  const posizioni = (w: string) => {
    const esatte = indice.get(w) ?? [];
    if (w.length < 6) return esatte;
    return [...esatte, ...vocaboli.filter((v) => v !== w && v[0] === w[0] && quasiUguale(v, w)).flatMap((v) => indice.get(v)!)];
  };
  const usi = new Map<string, number>();
  for (const c of clienti) for (const w of new Set(normalizza(c.nome).split(" "))) usi.set(w, (usi.get(w) ?? 0) + 1);

  const trovati: { id: number; nome: string; punti: number }[] = [];
  for (const c of clienti) {
    const parole = [...new Set(normalizza(c.nome).split(" ").filter((w) => w.length >= 3 && !VUOTE.has(w)))];
    if (!parole.length) continue;
    const inTesta = (w: string) => testa.some((t) => quasiUguale(t, w));
    // nel nome del file o della cartella
    if (parole.every(inTesta) && (parole.length > 1 || parole[0].length >= 5)) { trovati.push({ ...c, punti: 6 + parole.length * 0.1 }); continue; }
    if (parole.length > 1 && parole.some((w) => w.length >= 5 && usi.get(w) === 1 && inTesta(w))) { trovati.push({ ...c, punti: 4 }); continue; }
    if (parole.length < 2) continue;
    // nel testo: tutte le parole entro 6 parole l'una dall'altra
    const pos = parole.map(posizioni);
    if (pos.some((l) => !l.length)) continue;
    let migliore = -1;
    for (const k of pos[0]) {
      if (!pos.slice(1).every((l) => l.some((x) => Math.abs(x - k) <= 6))) continue;
      const dopoEtichetta = corpo.slice(Math.max(0, k - 12), k).some((w) => ETICHETTE_CLIENTE.has(w));
      migliore = Math.max(migliore, dopoEtichetta ? 4 : 2);
    }
    if (migliore > 0) trovati.push({ ...c, punti: migliore + parole.length * 0.1 });
  }
  trovati.sort((a, b) => b.punti - a.punti);
  const primo = trovati[0];
  const unico = primo && (!trovati[1] || trovati[1].punti < primo.punti - 0.5);
  return { cliente: unico ? primo : null, candidati: trovati.slice(0, 4) };
}

let inCorso: Promise<unknown> | null = null;
export const EVENTO_PROGETTI = "progetti-smistati";

/** Legge e smista i file arrivati da Drive (uno alla volta) */
export async function smistaProgetti(avanzamento: (s: string) => void = () => {}) {
  const esito = { smistati: 0, daSmistare: 0, errori: 0 };
  if (inCorso) { await inCorso.catch(() => {}); return esito; }
  let finito = () => {};
  inCorso = new Promise((ok) => { finito = () => ok(null); });
  try {
    let clienti: { id: number; nome: string }[] | null = null;
    let fornitori: string[] | null = null;
    for (let giro = 0; giro < 60; giro++) {
      const { data, error } = await supabase.rpc("prendi_progetto_da_leggere");
      if (error || !data?.length) break;
      const x = data[0] as ProgettoFile;
      try {
        avanzamento(`Lettura di ${x.nome_file}…`);
        clienti ??= (await leggiTutto("clienti", "id, nome", true)) as unknown as { id: number; nome: string }[];
        let testo = "";
        if ((x.tipo ?? "").includes("pdf") || /\.pdf$/i.test(x.nome_file)) {
          const { data: file } = await supabase.storage.from("progetti").download(x.percorso);
          if (file) testo = await scritteDaPdf(file).then((s) => s.map((y) => y.s).join(" ")).catch(() => "");
        }
        // Anche l'oggetto e il testo della mail aiutano a capire cliente e argomento
        if (x.mail) testo = `${x.mail.oggetto ?? ""}\n${(x.mail.testo ?? "").slice(0, 3000)}\n${testo}`;
        const { categoria, parole } = categoriaDi(x.nome_file, x.cartella ?? "", testo, x.tipo);
        // Fornitori (Palagini, CLLAT, MEF…) e la nostra azienda non sono mai il cliente: nemmeno se in anagrafica clienti
        // c'è una voce con lo stesso nome. Si confronta la prima parola significativa del nome (es. "palagini").
        fornitori ??= await leggiTutto("fornitori", "nome", true).then((f) => (f as unknown as { nome: string }[]).map((y) => normalizza(y.nome))).catch(() => []);
        const chiaviFornitori = new Set(["bocciardi", ...fornitori.map((n) => n.split(" ").find((w) => w.length >= 3 && !VUOTE.has(w)) ?? "").filter(Boolean)]);
        const ammessi = clienti.filter((c) => {
          const n = normalizza(c.nome);
          return !fornitori!.includes(n) && !n.split(" ").some((w) => chiaviFornitori.has(w));
        });
        const daFornitore = categoria === PREVENTIVI_FORNITORI.nome;
        // Offerte Palagini: il cliente è scritto nell'oggetto dopo l'asterisco (es. "XC/STD/2769362 30/11/2026 * Fabio").
        // Vale solo quello: nel PDF ci sono anche il fornitore, noi e altri nomi.
        const riferimento = (x.mail?.oggetto ?? "").split("*")[1]?.trim() ?? "";
        let { cliente, candidati } = riferimento
          ? clienteDi(riferimento, "", riferimento, ammessi)
          : clienteDi(daFornitore ? x.nome_file.replace(/^[^-]+ - /, "") : x.nome_file, daFornitore ? "" : x.cartella ?? "", testo, ammessi);
        // Solo il nome (es. "Fabio", senza cognome) e più clienti con quel nome: si lascia da assegnare, con i possibili
        if (riferimento && !cliente) {
          const parole = normalizza(riferimento).split(" ").filter((w) => w.length >= 3 && !VUOTE.has(w));
          const possibili = ammessi.filter((c) => { const n = normalizza(c.nome).split(" "); return parole.some((w) => n.some((v) => quasiUguale(v, w))); });
          if (possibili.length === 1 && parole.length) cliente = { ...possibili[0], punti: 3 };
          else candidati = possibili.slice(0, 6).map((c) => ({ ...c, punti: 1 }));
        }
        const motivo = cliente
          ? `cliente "${cliente.nome}" trovato ${normalizza(`${x.cartella ?? ""} ${x.nome_file}`).includes(normalizza(cliente.nome).split(" ")[0]) ? "nel nome del file o della cartella" : "nel testo"}${parole.length ? ` · argomento da: ${parole.join(", ")}` : ""}`
          : riferimento
            ? `nell'oggetto c'è "${riferimento}": ${candidati.length ? `più clienti possibili: ${candidati.map((c) => c.nome).join(", ")}` : "nessun cliente con questo nome in anagrafica"}`
            : candidati.length ? `più clienti possibili: ${candidati.map((c) => c.nome).join(", ")}` : "nessun cliente dell'anagrafica trovato nel file";
        await supabase.from("progetti_file").update({
          stato: cliente ? "smistato" : "da_smistare", cliente_id: cliente?.id ?? null, categoria, motivo, aggiornato_il: new Date().toISOString(),
        }).eq("id", x.id);
        if (cliente) esito.smistati++; else esito.daSmistare++;
      } catch (e) {
        await supabase.from("progetti_file").update({ stato: "errore", motivo: (e as Error).message, aggiornato_il: new Date().toISOString() }).eq("id", x.id);
        esito.errori++;
      }
    }
  } finally {
    finito();
    inCorso = null;
    if (esito.smistati || esito.daSmistare || esito.errori) window.dispatchEvent(new CustomEvent(EVENTO_PROGETTI, { detail: esito }));
  }
  return esito;
}

/** Apre un file in una nuova scheda del browser */
// Preventivi fornitori visti dall'utente (script 0078): numerino dei nuovi su cartelle, menu e barra in alto
export const EVENTO_VISTI = "preventivi-visti";
export async function segnaVisti(ids: number[]) {
  if (!ids.length) return;
  const { error } = await supabase.from("progetti_visti").upsert(ids.map((progetto_id) => ({ progetto_id })), { onConflict: "utente,progetto_id", ignoreDuplicates: true });
  if (!error) window.dispatchEvent(new CustomEvent(EVENTO_VISTI));
}
export const NUOVO_PER_GIORNI = 30;
export const eRecente = (creato: string) => Date.now() - new Date(creato).getTime() < NUOVO_PER_GIORNI * 24 * 3600 * 1000;

export async function apriProgetto(x: Pick<ProgettoFile, "percorso"> & { id?: number }) {
  if (x.id) segnaVisti([x.id]);
  const w = window.open("", "_blank");
  const { data, error } = await supabase.storage.from("progetti").createSignedUrl(x.percorso, 3600);
  if (error || !data) { w?.close(); return alert("File non trovato: " + (error?.message ?? "")); }
  if (w) w.location.href = data.signedUrl; else location.href = data.signedUrl;
}
