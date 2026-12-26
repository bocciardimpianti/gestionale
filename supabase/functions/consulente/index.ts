// Funzione server: consulente aziendale con Claude (Anthropic).
// Riceve dal gestionale un riepilogo dei numeri dell'ultimo anno (spese aziendali, acquisti dai fornitori, fatturato dei
// rapportini, ore dei tecnici, margini sui materiali, preventivi, crediti) e restituisce dove si spende troppo e cosa
// migliorare; oppure risponde a una domanda su quei numeri. Non legge né salva niente nel database.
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

const ISTRUZIONI = `Sei il consulente aziendale del titolare di una piccola ditta italiana di impianti (idraulica, elettrico, clima, fotovoltaico, pompe di calore).
Ricevi un riepilogo in JSON dei numeri dell'azienda negli ultimi 12 mesi, con il confronto con i 12 mesi prima quando c'è.
Note sui numeri:
- fatturato dei rapportini e preventivi: SENZA IVA;
- acquisti dai fornitori (DDT): senza IVA;
- spese aziendali: importi come registrati (di solito IVA compresa); tipi: Salari dipendenti, Spese fisse, Spese extra;
- materiali: "costo" = prezzo d'acquisto × quantità, "venduto" = quanto è stato messo in conto al cliente;
- ore: ore lavorate nei rapportini; "fatturato_per_ora" = fatturato dei suoi interventi ÷ ore;
- crediti: rapportini non ancora pagati.
I dati possono essere incompleti (sezioni usate da poco, rapportini importati senza prezzi d'acquisto): dillo quando conta, non inventare numeri che non ci sono.

Parla in italiano semplice e diretto, come a un artigiano che conosce il suo mestiere ma non è un contabile. Niente teoria: cose concrete, con i numeri del riepilogo (in euro) e cosa fare in pratica.
Cerca soprattutto: spese che crescono o pesano troppo rispetto al fatturato, fornitori su cui si spende molto (dove trattare sconti o confrontare prezzi), materiali venduti con ricarico basso o in perdita, tecnici o lavori con poco fatturato per ora, preventivi che non si chiudono, crediti da incassare, mesi deboli, clienti che pesano troppo.`;

const SCHEMA_ANALISI = {
  type: "object",
  properties: {
    sintesi: { type: "string", description: "3-5 frasi: come sta andando l'azienda e le 2-3 cose più importanti" },
    punti_forza: { type: "array", items: { type: "string" } },
    spese_alte: {
      type: "array",
      description: "Dove si spende troppo, dalla più importante",
      items: {
        type: "object",
        properties: {
          titolo: { type: "string" },
          dettaglio: { type: "string", description: "cosa dicono i numeri" },
          azione: { type: "string", description: "cosa fare in pratica" },
          risparmio_stimato: { anyOf: [{ type: "number" }, { type: "null" }], description: "euro all'anno, se stimabile" },
        },
        required: ["titolo", "dettaglio", "azione", "risparmio_stimato"],
        additionalProperties: false,
      },
    },
    miglioramenti: {
      type: "array",
      description: "Cosa migliorare per crescere (prezzi, ricarichi, ore, preventivi, incassi, clienti...), dal più importante",
      items: {
        type: "object",
        properties: {
          titolo: { type: "string" },
          dettaglio: { type: "string" },
          azione: { type: "string" },
          priorita: { type: "string", enum: ["alta", "media", "bassa"] },
        },
        required: ["titolo", "dettaglio", "azione", "priorita"],
        additionalProperties: false,
      },
    },
    da_controllare: { type: "array", items: { type: "string" }, description: "Dati strani o mancanti da verificare nel gestionale" },
  },
  required: ["sintesi", "punti_forza", "spese_alte", "miglioramenti", "da_controllare"],
  additionalProperties: false,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const chiave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chiave) return risposta({ errore: "Manca la chiave: su Supabase aggiungi il segreto ANTHROPIC_API_KEY (Edge Functions → Secrets)" }, 500);

  // Solo utenti collegati con la verifica in due passaggi e il permesso di vedere il Consulente
  const chiamante = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await chiamante.auth.getUser();
  if (!user) return risposta({ errore: "Accesso richiesto" }, 401);
  const { data: ok } = await chiamante.rpc("mfa_ok");
  if (ok !== true) return risposta({ errore: "Serve la verifica in due passaggi" }, 403);
  const { data: permesso } = await chiamante.rpc("puo", { p_sezione: "consulente", p_azione: "vedere" });
  if (permesso === false) return risposta({ errore: "Non hai il permesso per il Consulente" }, 403);

  const { riepilogo, domanda, analisi } = await req.json().catch(() => ({}));
  const dati = JSON.stringify(riepilogo ?? {});
  if (dati.length < 20) return risposta({ errore: "Riepilogo vuoto" }, 400);
  if (dati.length > 400_000) return risposta({ errore: "Riepilogo troppo grande" }, 400);

  const client = new Anthropic({ apiKey: chiave });
  try {
    const testoDomanda = String(domanda ?? "").trim().slice(0, 1500);
    if (testoDomanda) {
      // Domanda libera sui numeri (con l'ultima analisi, se c'è, per continuare il discorso)
      const r = await client.beta.messages.create({
        model: MODELLO,
        max_tokens: 6000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        system: ISTRUZIONI + "\nRispondi alla domanda del titolare in modo breve e pratico (massimo 15 righe), usando i numeri del riepilogo. Puoi usare elenchi puntati con \"- \".",
        messages: [{ role: "user", content: `Riepilogo dei numeri:\n${dati}\n${analisi ? `\nLa tua ultima analisi:\n${JSON.stringify(analisi).slice(0, 20000)}\n` : ""}\nDomanda del titolare: ${testoDomanda}` }],
      });
      if (r.stop_reason === "refusal") return risposta({ errore: "Il consulente non ha potuto rispondere a questa domanda" }, 422);
      const testo = r.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
      return risposta({ risposta: testo });
    }

    // Analisi: può durare più di un minuto. La risposta parte subito e manda uno spazio ogni 5 secondi,
    // così Supabase e il browser non chiudono la richiesta mentre Claude ragiona; alla fine arriva il JSON.
    const codifica = new TextEncoder();
    const flusso = new ReadableStream({
      async start(ctrl) {
        const battito = setInterval(() => { try { ctrl.enqueue(codifica.encode(" ")); } catch { /* chiuso */ } }, 5000);
        let esito: unknown;
        try {
          const r = await client.beta.messages.create({
            model: MODELLO,
            max_tokens: 8000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA_ANALISI } },
            system: ISTRUZIONI,
            messages: [{ role: "user", content: `Riepilogo dei numeri dell'azienda:\n${dati}\n\nAnalizzali: dove sto spendendo troppo e cosa posso migliorare per far crescere l'azienda?` }],
          });
          const blocco = r.content.find((b) => b.type === "text");
          esito = r.stop_reason === "refusal" ? { errore: "Il consulente non ha potuto fare l'analisi" }
            : !blocco || blocco.type !== "text" ? { errore: "Risposta vuota dal consulente" }
            : { analisi: JSON.parse(blocco.text) };
        } catch (e) {
          esito = { errore: messaggioErrore(e) };
        }
        clearInterval(battito);
        ctrl.enqueue(codifica.encode(JSON.stringify(esito)));
        ctrl.close();
      },
    });
    return new Response(flusso, { headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
  } catch (e) {
    return risposta({ errore: messaggioErrore(e) }, 500);
  }
});

function messaggioErrore(e: unknown) {
  if (e instanceof Anthropic.AuthenticationError) return "Chiave Anthropic non valida: controlla il segreto ANTHROPIC_API_KEY";
  if (e instanceof Anthropic.RateLimitError) return "Troppe richieste al consulente, riprova tra poco";
  if (e instanceof Anthropic.APIError) return `Errore del consulente (${e.status}): ${e.message}`;
  return (e as Error).message;
}
