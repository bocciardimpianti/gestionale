// Funzione server: l'IA (Claude) legge un file della sezione Spese aziendali (PDF, foto o CSV caricati con "Carica file")
// e propone le spese da registrare (data, tipo, descrizione, importo). Non salva niente: le spese le conferma l'utente.
// Il file viene letto dall'archivio privato "spese" con i permessi di chi chiama.
//
// Pubblicare con "Verify JWT" disattivato (la verifica dell'utente è fatta qui). Usa il segreto ANTHROPIC_API_KEY.
import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const risposta = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MODELLO = "claude-opus-5-5";
const TIPI = ["Salari dipendenti", "Spese fisse", "Spese extra"];
const MAX_BYTE = 25 * 1048576;

const ISTRUZIONI = `Lavori per l'amministrazione di una ditta italiana di impianti.
Ricevi un documento di spesa dell'azienda (bolletta, fattura, affitto, assicurazione, leasing, canone, F24, busta paga, estratto conto, scontrino, ricevuta...).
Ricava le spese da registrare. Di solito un documento è UNA spesa: il totale da pagare (IVA compresa).
Fai più spese solo se il documento elenca chiaramente più pagamenti distinti (es. un elenco di stipendi, più rate con scadenze diverse, un estratto con più addebiti).
Non sommare due volte lo stesso importo e non registrare i subtotali, l'IVA da sola o i consumi già compresi nel totale.

Per ogni spesa:
- data: AAAA-MM-GG, la data che decide il mese di competenza: la data del documento (per affitti, canoni e stipendi il mese a cui si riferiscono);
- data_pagamento: AAAA-MM-GG, quando è stata pagata (se il documento dice pagato/addebitato il...) oppure quando va pagata (scadenza); null se non si capisce;
- tipo: "Salari dipendenti" (stipendi, buste paga, contributi, F24 dei dipendenti, TFR), "Spese fisse" (affitto, utenze luce/gas/acqua/telefono/internet, assicurazioni, leasing, noleggi, canoni, commercialista, software, rate) oppure "Spese extra" (tutto il resto, spese occasionali);
- descrizione: breve, in italiano, con il fornitore e cosa è (es. "Enel Energia - bolletta luce magazzino nov/dic 2026", "Affitto capannone dicembre 2026");
- importo: numero in euro, positivo, con i decimali (es. 128.40).
Se il documento non contiene nessuna spesa leggibile restituisci un elenco vuoto e spiega il motivo in "nota".`;

const SCHEMA = {
  type: "object",
  properties: {
    spese: {
      type: "array",
      items: {
        type: "object",
        properties: {
          data: { type: "string" },
          tipo: { type: "string", enum: TIPI },
          descrizione: { type: "string" },
          importo: { type: "number" },
          data_pagamento: { anyOf: [{ type: "string" }, { type: "null" }] },
        },
        required: ["data", "tipo", "descrizione", "importo", "data_pagamento"],
        additionalProperties: false,
      },
    },
    nota: { type: "string" },
  },
  required: ["spese", "nota"],
  additionalProperties: false,
};

const base64 = (buf: Uint8Array) => {
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const chiave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chiave) return risposta({ errore: "Manca la chiave: su Supabase aggiungi il segreto ANTHROPIC_API_KEY (Edge Functions → Secrets)" }, 500);

  const chiamante = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await chiamante.auth.getUser();
  if (!user) return risposta({ errore: "Accesso richiesto" }, 401);
  const { data: ok } = await chiamante.rpc("mfa_ok");
  if (ok !== true) return risposta({ errore: "Serve la verifica in due passaggi" }, 403);

  const { documento_id } = await req.json().catch(() => ({}));
  const { data: doc, error: errDoc } = await chiamante.from("documenti_spese")
    .select("id, nome_file, percorso, tipo_file, tipo_spesa").eq("id", Number(documento_id)).maybeSingle();
  if (errDoc) return risposta({ errore: errDoc.message }, 500);
  if (!doc) return risposta({ errore: "File non trovato o senza permesso" }, 404);

  const { data: blob, error: errFile } = await chiamante.storage.from("spese").download(doc.percorso);
  if (errFile || !blob) return risposta({ errore: `Non riesco a leggere il file: ${errFile?.message ?? ""}` }, 500);
  if (blob.size > MAX_BYTE) return risposta({ errore: "File troppo grande per la lettura automatica" }, 413);
  const byte = new Uint8Array(await blob.arrayBuffer());

  const nome = String(doc.nome_file ?? "");
  const mime = String(doc.tipo_file || blob.type || "");
  let contenuto: Record<string, unknown>;
  if (/pdf/i.test(mime) || /\.pdf$/i.test(nome)) {
    contenuto = { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64(byte) } };
  } else if (/^image\/(jpeg|png|gif|webp)$/i.test(mime)) {
    contenuto = { type: "image", source: { type: "base64", media_type: mime.toLowerCase(), data: base64(byte) } };
  } else if (/csv|text\/plain/i.test(mime) || /\.(csv|txt)$/i.test(nome)) {
    contenuto = { type: "text", text: `Contenuto del file ${nome}:\n\n${new TextDecoder().decode(byte).slice(0, 150000)}` };
  } else {
    return risposta({ errore: "La lettura automatica funziona con PDF, foto (JPG/PNG) e CSV. Per i file Excel usa \"Importa da Excel\" o compila a mano." }, 415);
  }

  const suggerimento = doc.tipo_spesa ? `\nChi ha caricato il file ha indicato il tipo "${doc.tipo_spesa}": usalo, salvo che il documento dica chiaramente altro.` : "";
  const oggi = new Date().toISOString().slice(0, 10);

  try {
    const client = new Anthropic({ apiKey: chiave });
    const r = await client.beta.messages.create({
      model: MODELLO,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      system: [{ type: "text", text: ISTRUZIONI, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: [contenuto, { type: "text", text: `Nome del file: ${nome}. Oggi è il ${oggi}.${suggerimento}\nRicava le spese.` }] as never }],
    });
    if (r.stop_reason === "refusal") return risposta({ errore: "L'IA non ha potuto leggere questo file" }, 502);
    if (r.stop_reason === "max_tokens") return risposta({ errore: "Risposta dell'IA troppo lunga: compila a mano" }, 502);
    const blocco = r.content.find((b) => b.type === "text");
    if (!blocco || blocco.type !== "text") return risposta({ errore: "Risposta vuota dall'IA" }, 502);
    const dati = JSON.parse(blocco.text);
    const spese = (Array.isArray(dati.spese) ? dati.spese : []).slice(0, 100).map((s: Record<string, unknown>) => ({
      data: /^\d{4}-\d{2}-\d{2}$/.test(String(s.data)) ? String(s.data) : oggi,
      tipo: TIPI.includes(String(s.tipo)) ? String(s.tipo) : (doc.tipo_spesa ?? "Spese extra"),
      descrizione: String(s.descrizione ?? "").slice(0, 300),
      importo: Math.round(Math.abs(Number(s.importo) || 0) * 100) / 100,
      data_pagamento: /^\d{4}-\d{2}-\d{2}$/.test(String(s.data_pagamento)) ? String(s.data_pagamento) : null,
    }));
    return risposta({ spese, nota: String(dati.nota ?? "") });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return risposta({ errore: "Chiave Anthropic non valida: controlla il segreto ANTHROPIC_API_KEY" }, 500);
    if (e instanceof Anthropic.RateLimitError) return risposta({ errore: "Troppe richieste all'IA, riprova tra poco" }, 429);
    if (e instanceof Anthropic.APIError) return risposta({ errore: `Errore dell'IA (${e.status}): ${e.message}` }, 502);
    return risposta({ errore: (e as Error).message }, 500);
  }
});
