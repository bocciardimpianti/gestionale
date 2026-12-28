// Funzione server: notifiche sul telefono (Web Push) per le richieste di intervento e i conti dei clienti.
// - "chiave": chiave pubblica per iscrivere il dispositivo (la coppia di chiavi viene creata la prima volta e resta sul server)
// - "richiesta": avvisa il tecnico assegnato, oppure tutti i tecnici se la richiesta non è assegnata
// - "prova": manda una notifica di prova ai dispositivi di chi la chiede
// - "conti": clienti appena andati oltre la soglia del conto (Conti Clienti) → avviso agli amministratori, una volta per cliente
// - "compito": bacheca compiti → avvisa le persone di un compito nuovo, chi l'ha scritto quando è fatto, gli altri di una risposta
// - "promemoria": ogni 15 minuti (pianificato su Supabase, script 0093) → ricorda i compiti non letti, in scadenza o scaduti
// - "fgas": impianti arrivati al 20° giorno dall'installazione senza documento F-gas → avviso agli amministratori, una volta
//
// Pubblicare con "Verify JWT" disattivato (la verifica dell'utente è fatta qui). Nessun segreto da impostare.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const risposta = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Indirizzo del gestionale: identifica chi invia verso i servizi di notifica e si apre toccando la notifica
const SITO = "https://bocciardimpianti.github.io/gestionale/";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const chiamante = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const corpo = await req.json().catch(() => ({}));
  const { azione, id } = corpo;
  const servizio = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // Il promemoria dei compiti parte da solo ogni 15 minuti, senza utente: manda solo gli avvisi già dovuti
  const { data: { user: io } } = azione === "promemoria" ? { data: { user: null } } : await chiamante.auth.getUser();
  if (!io && azione !== "promemoria") return risposta({ errore: "Accesso richiesto" }, 401);

  // Chiavi di invio: create alla prima richiesta
  let { data: chiavi, error: errChiavi } = await servizio.from("chiavi_notifiche").select("pubblica, privata").eq("id", 1).maybeSingle();
  if (errChiavi) return risposta({ errore: `Esegui su Supabase lo script 0022_notifiche.sql (${errChiavi.message})` }, 500);
  if (!chiavi) {
    const nuove = webpush.generateVAPIDKeys();
    const { error: errNuove } = await servizio.from("chiavi_notifiche").insert({ id: 1, pubblica: nuove.publicKey, privata: nuove.privateKey });
    if (errNuove && !/duplicate/i.test(errNuove.message)) return risposta({ errore: `Chiavi non salvate: ${errNuove.message}` }, 500);
    ({ data: chiavi } = await servizio.from("chiavi_notifiche").select("pubblica, privata").eq("id", 1).single());
  }
  webpush.setVapidDetails(SITO, chiavi!.pubblica, chiavi!.privata);


  // Invio a tutti i dispositivi degli utenti indicati; le iscrizioni scadute vengono tolte
  const invia = async (utenti: string[], messaggio: Record<string, unknown>) => {
    if (!utenti.length) return 0;
    const { data: iscrizioni } = await servizio.from("push_iscrizioni").select("id, endpoint, p256dh, auth").in("utente_id", utenti);
    let inviate = 0;
    await Promise.all((iscrizioni ?? []).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(messaggio), { TTL: 86400, urgency: "high" });
        inviate++;
        await servizio.from("push_iscrizioni").update({ ultimo_invio: new Date().toISOString() }).eq("id", s.id);
      } catch (e) {
        const codice = (e as { statusCode?: number }).statusCode;
        if (codice === 404 || codice === 410) await servizio.from("push_iscrizioni").delete().eq("id", s.id);
      }
    }));
    return inviate;
  };

  try {
    switch (azione) {
      case "chiave":
        return risposta({ chiave: chiavi!.pubblica });

      case "prova": {
        const inviate = await invia([io!.id], { titolo: "Notifiche attive", testo: "Su questo dispositivo arriveranno gli avvisi delle richieste di intervento e dei preventivi dei fornitori.", url: SITO });
        return risposta({ inviate });
      }

      case "richiesta": {
        const { data: puo } = await chiamante.rpc("puo", { p_sezione: "richieste", p_azione: "vedere" });
        if (puo !== true) return risposta({ errore: "Non autorizzato" }, 403);
        const { data: r } = await servizio.from("richieste")
          .select("id, descrizione, nominativo, urgente, stato, tecnico_id, notificata_il, notificato_tecnico_id, eliminato_il, cliente:clienti(nome)")
          .eq("id", id).maybeSingle();
        if (!r || r.eliminato_il || ["Completata", "Annullata"].includes(r.stato)) return risposta({ inviate: 0, motivo: "chiusa" });
        // Già avvisato chi doveva: niente doppioni modificando la richiesta
        if (r.tecnico_id ? r.notificato_tecnico_id === r.tecnico_id : r.notificata_il) return risposta({ inviate: 0, motivo: "già notificata" });

        let tecnici = servizio.from("tecnici").select("id, nome, utente_id").is("eliminato_il", null).not("utente_id", "is", null);
        if (r.tecnico_id) tecnici = tecnici.eq("id", r.tecnico_id);
        const { data: elenco } = await tecnici;
        const destinatari = [...new Set((elenco ?? []).map((t) => t.utente_id as string))].filter((u) => u !== io!.id || r.tecnico_id);
        const { data: attivi } = await servizio.from("profili").select("id").in("id", destinatari.length ? destinatari : ["00000000-0000-0000-0000-000000000000"]).eq("attivo", true);
        const cliente = (r.cliente as { nome?: string } | null)?.nome || r.nominativo || "Cliente";
        const inviate = await invia((attivi ?? []).map((p) => p.id), {
          titolo: `${r.urgente ? "URGENTE – " : ""}${r.tecnico_id ? "Richiesta assegnata a te" : "Nuova richiesta di intervento"}`,
          testo: `${cliente}: ${String(r.descrizione ?? "").slice(0, 140)}`,
          url: `${SITO}#/s/richieste?apri=${r.id}`,
          tag: `richiesta-${r.id}`,
        });
        await servizio.from("richieste").update({ notificata_il: new Date().toISOString(), notificato_tecnico_id: r.tecnico_id }).eq("id", r.id);
        await servizio.from("registro").insert({ utente_id: io!.id, azione: "richieste_notificata", dettagli: { id: r.id, tecnico_id: r.tecnico_id, dispositivi: inviate } });
        return risposta({ inviate, destinatari: (elenco ?? []).filter((t) => destinatari.includes(t.utente_id as string)).map((t) => t.nome) });
      }

      case "compito": {
        const { data: puo } = await chiamante.rpc("puo", { p_sezione: "bacheca", p_azione: "vedere" });
        if (puo !== true) return risposta({ errore: "Non autorizzato" }, 403);
        const { data: c } = await servizio.from("compiti").select("id, testo, priorita, assegnati, creato_da, stato, esito, scadenza").eq("id", id).maybeSingle();
        if (!c) return risposta({ inviate: 0 });
        const { data: profili } = await servizio.from("profili").select("id, nome, email, ruolo, attivo");
        const { data: permessi } = await servizio.from("permessi").select("utente_id").eq("sezione", "bacheca").eq("vedere", true);
        const conPermesso = new Set((permessi ?? []).map((x) => x.utente_id as string));
        const attivi = (profili ?? []).filter((p) => p.attivo && (p.ruolo === "admin" || conPermesso.has(p.id)));
        const nome = (u: string) => { const p = (profili ?? []).find((x) => x.id === u); return p?.nome || String(p?.email ?? "").split("@")[0] || "Qualcuno"; };
        const persone: string[] = (c.assegnati as string[])?.length ? c.assegnati as string[] : attivi.map((p) => p.id as string).filter((u) => u !== c.creato_da);
        const evento = String(corpo.evento ?? "nuovo");
        let dest: string[] = [];
        let titolo = "";
        let testo = String(c.testo ?? "").slice(0, 140);
        if (evento === "nuovo") {
          dest = persone;
          titolo = `${c.priorita === "urgente" ? "URGENTE – " : c.priorita === "alta" ? "Importante – " : ""}${nome(io!.id)} ti ha scritto`;
        } else if (evento === "fatto") {
          dest = [c.creato_da as string];
          titolo = `✅ Fatto da ${nome(io!.id)}`;
          if (c.esito) testo = `${testo}\n→ ${String(c.esito).slice(0, 120)}`;
        } else if (evento === "messaggio") {
          dest = [...new Set([c.creato_da as string, ...((c.assegnati as string[])?.length ? c.assegnati as string[] : [])])];
          titolo = `💬 ${nome(io!.id)} ha risposto`;
          testo = `${String(corpo.testo ?? "").slice(0, 120)}\n(${testo.slice(0, 60)})`;
        }
        dest = dest.filter((u) => u !== io!.id && attivi.some((p) => p.id === u));
        const inviate = await invia(dest, { titolo, testo, url: `${SITO}#/s/bacheca?apri=${c.id}`, tag: `compito-${c.id}` });
        return risposta({ inviate, destinatari: dest.map(nome) });
      }

      case "promemoria": {
        const { data: daRicordare, error } = await servizio.rpc("compiti_promemoria");
        if (error) return risposta({ inviate: 0, motivo: `Esegui lo script 0093_bacheca.sql (${error.message})` });
        let inviate = 0;
        for (const c of (daRicordare ?? []) as { id: number; destinatari: string[]; titolo: string; testo: string }[]) {
          inviate += await invia(c.destinatari, { titolo: c.titolo, testo: c.testo, url: `${SITO}#/s/bacheca?apri=${c.id}`, tag: `compito-${c.id}` });
        }
        return risposta({ inviate, compiti: (daRicordare ?? []).length });
      }

      case "conti": {
        const { data: daAvvisare, error } = await servizio.rpc("conti_da_avvisare");
        if (error) return risposta({ inviate: 0, motivo: `Esegui lo script 0040_conti_clienti.sql (${error.message})` });
        const clienti = (daAvvisare ?? []) as { cliente_id: number; cliente: string; totale: number; soglia: number }[];
        if (!clienti.length) return risposta({ inviate: 0 });
        const { data: amministratori } = await servizio.from("profili").select("id").eq("ruolo", "admin").eq("attivo", true);
        const euro = (v: number) => Number(v).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
        let inviate = 0;
        for (const c of clienti) {
          inviate += await invia((amministratori ?? []).map((p) => p.id as string), {
            titolo: "Conto cliente oltre la soglia",
            testo: `${c.cliente}: ${euro(c.totale)} da riscuotere (soglia ${euro(c.soglia)})`,
            url: `${SITO}#/s/conti_clienti`,
            tag: `conto-${c.cliente_id}`,
          });
        }
        await servizio.from("registro").insert({ utente_id: io!.id, azione: "conti_oltre_soglia", dettagli: { clienti: clienti.map((c) => c.cliente), dispositivi: inviate } });
        return risposta({ inviate, clienti: clienti.map((c) => c.cliente) });
      }

      case "fgas": {
        const { data: daAvvisare, error } = await servizio.rpc("fgas_da_avvisare");
        if (error) return risposta({ inviate: 0, motivo: `Esegui lo script 0042_fgas.sql (${error.message})` });
        const impianti = (daAvvisare ?? []) as { id: number; cliente: string | null; macchina: string | null; data_installazione: string; giorni_mancanti: number }[];
        if (!impianti.length) return risposta({ inviate: 0 });
        const { data: amministratori } = await servizio.from("profili").select("id").eq("ruolo", "admin").eq("attivo", true);
        let inviate = 0;
        for (const f of impianti) {
          const g = f.giorni_mancanti;
          inviate += await invia((amministratori ?? []).map((p) => p.id as string), {
            titolo: g < 0 ? "Documento F-gas scaduto" : "Documento F-gas da depositare",
            testo: `${f.cliente ?? "Cliente"}${f.macchina ? ` – ${f.macchina}` : ""}: ${g < 0 ? `scaduto da ${-g} giorni` : g === 0 ? "scade oggi" : `mancano ${g} giorni`}`,
            url: `${SITO}#/s/fgas?apri=${f.id}`,
            tag: `fgas-${f.id}`,
          });
        }
        await servizio.from("registro").insert({ utente_id: io!.id, azione: "fgas_avviso", dettagli: { impianti: impianti.map((f) => f.id), dispositivi: inviate } });
        return risposta({ inviate, impianti: impianti.length });
      }
    }
    return risposta({ errore: "Azione sconosciuta" }, 400);
  } catch (e) {
    return risposta({ errore: (e as Error).message }, 500);
  }
});
