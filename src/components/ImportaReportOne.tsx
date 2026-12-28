import { useRef, useState } from "react";
import { leggiTutto, registra, supabase } from "../supabase";

// Importazione del file preparato dal database di ReportOne (bocciard.mdb):
// completa i rapporti con orari, tariffe, KM, impianto e righe dei materiali, aggiunge quelli mancanti,
// carica firme/foto dei rapporti e le foto dei materiali, crea le tariffe.

interface Immagine { tipo: string; dati: string }
interface RapportoRO {
  numero: number;
  eliminato: boolean;
  cliente: string | null;
  tecnico: string | null;
  righe: Record<string, unknown>[];
  immagini: Record<string, Immagine>;
  [campo: string]: unknown;
}
interface PreventivoRO {
  gguid: string;
  eliminato: boolean;
  cliente: string | null;
  righe: Record<string, unknown>[];
  [campo: string]: unknown;
}
interface DdtRO {
  gguid: string;
  eliminato: boolean;
  fornitore: string | null;
  righe: Record<string, unknown>[];
  [campo: string]: unknown;
}
interface ScadenzaRO {
  gguid: string;
  gguid_ddt: string | null;
  nominativo: string | null;
  [campo: string]: unknown;
}
interface RichiestaRO {
  gguid: string;
  cliente: string | null;
  [campo: string]: unknown;
}
interface Pacchetto {
  origine: string;
  richieste?: RichiestaRO[];
  scadenziario?: ScadenzaRO[];
  preventivi?: PreventivoRO[];
  ddt_acquisto?: DdtRO[];
  tariffe: Record<string, unknown>[];
  rapporti: RapportoRO[];
  foto_materiali: (Immagine & { codice_interno: string | null; descrizione: string | null })[];
}

const CAMPI = [
  "data", "ora_inizio", "ora_fine", "ore_pausa", "totale_ore", "km_percorsi", "diritto_chiamata", "tariffa_fissa",
  "tariffa_oraria", "tariffa_km", "tariffa", "iva", "tipo_impianto", "impianto", "marca", "modello", "matricola",
  "tecnico_vecchio", "attivita", "note", "stato", "fatto_conto", "pagata", "data_pagamento", "rif_preventivo",
  "totale_preventivo", "considera_totale_preventivo", "azzera_imponibile", "pagamento_contanti", "imponibile",
];

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
const blob = (i: Immagine) => {
  const bin = atob(i.dati);
  const b = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) b[k] = bin.charCodeAt(k);
  return new Blob([b], { type: i.tipo });
};

// Esegue le operazioni in parallelo (pochi alla volta) per fare prima senza sovraccaricare il server
async function aGruppi<T>(lista: T[], quanti: number, fn: (x: T, i: number) => Promise<void>, avanzamento: (n: number) => void) {
  let i = 0;
  let fatti = 0;
  await Promise.all(Array.from({ length: quanti }, async () => {
    while (i < lista.length) {
      const k = i++;
      await fn(lista[k], k);
      if (++fatti % 25 === 0) avanzamento(fatti);
    }
  }));
}

export default function ImportaReportOne({ onChiudi, onFinito }: { onChiudi: () => void; onFinito: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [stato, setStato] = useState("");
  const [inCorso, setInCorso] = useState(false);
  const [errori, setErrori] = useState<string[]>([]);
  // Solo quello che manca: non si modifica niente di quello che c'è già nel gestionale
  // (si aggiungono i documenti nuovi e, nei rapportini già presenti, solo i campi vuoti, le righe se non ne hanno e firme/foto mancanti)
  const [soloMancanti, setSoloMancanti] = useState(true);

  const importa = async (file: File) => {
    setInCorso(true);
    setErrori([]);
    const err: string[] = [];
    try {
      setStato("Lettura del file…");
      const p = JSON.parse(await file.text()) as Pacchetto;
      p.rapporti ??= [];
      p.tariffe ??= [];
      p.foto_materiali ??= [];
      const preventivi = p.preventivi ?? [];
      const ddt = p.ddt_acquisto ?? [];
      const scadenze = p.scadenziario ?? [];
      const richieste = p.richieste ?? [];
      if (p.origine !== "ReportOne") throw new Error("Il file non è un'esportazione di ReportOne preparata per il gestionale");

      // 1. Tariffe
      setStato("Tariffe…");
      if (p.tariffe.length) {
        const { error } = await supabase.from("tariffe").upsert(p.tariffe, { onConflict: "nome", ignoreDuplicates: soloMancanti });
        if (error) err.push("Tariffe: " + error.message);
      }

      // 2. Anagrafiche per collegare clienti, tecnici e materiali
      setStato("Lettura di clienti, tecnici, materiali e rapporti esistenti…");
      const [clienti, tecnici, materiali, esistenti] = await Promise.all([
        leggiTutto("clienti", "id, nome"),
        leggiTutto("tecnici", "id, nome"),
        leggiTutto("materiali", "id, codice_interno, descrizione, foto"),
        leggiTutto("rapporti", soloMancanti
          ? `id, numero, pagata, firma, foto1, foto2, foto3, foto4, eliminato_il, cliente_id, tecnico_id, ${CAMPI.filter((c) => !["data", "pagata"].includes(c)).join(", ")}, data, cliente:clienti(nome)`
          : "id, numero, data, pagata, firma, foto1, foto2, foto3, foto4, eliminato_il, cliente:clienti(nome)"),
      ]);
      const idCliente = new Map(clienti.map((c) => [norm(c.nome), c.id]));
      const idTecnico = new Map(tecnici.map((t) => [norm(t.nome), t.id]));
      const idMateriale = new Map(materiali.filter((m) => m.codice_interno).map((m) => [norm(m.codice_interno), m.id]));
      // Per numero, preferendo il rapportino attivo a quello nel Cestino (es. una prova sostituita)
      const perNumero = new Map<number, (typeof esistenti)[number]>();
      for (const r of esistenti) { const k = Number(r.numero); if (!perNumero.has(k) || perNumero.get(k)!.eliminato_il) perNumero.set(k, r); }
      // Rapportini con materiali messi nel gestionale (non importati): quei materiali non si toccano
      // (con "solo quello che manca": tutti i rapportini che hanno già delle righe)
      const conMaterialiNostri = new Set<number>();
      for (let da = 0; ; da += 1000) {
        let q = supabase.from("righe_rapporto").select("rapporto_id");
        if (!soloMancanti) q = q.eq("importata", false);
        const { data } = await q.order("id").range(da, da + 999);
        for (const x of data ?? []) conMaterialiNostri.add(Number(x.rapporto_id));
        if (!data || data.length < 1000) break;
      }
      // Stesso numero ma lavoro diverso (data o cliente diversi): numerati per conto loro da gestionale e ReportOne → non si toccano
      const pulito = (x: unknown) => String(x ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
      const conflitti = new Set<number>();
      for (const r of p.rapporti) {
        const es = perNumero.get(r.numero);
        if (!es || es.eliminato_il) continue;
        const dataRo = String(r.data ?? "").slice(0, 10), dataEs = String(es.data ?? "").slice(0, 10);
        const cRo = pulito(r.cliente), cEs = pulito(es.cliente);
        const clienteDiverso = !!cRo && !!cEs && cRo !== cEs && !cRo.includes(cEs) && !cEs.includes(cRo);
        if ((dataRo && dataEs && dataRo !== dataEs) || clienteDiverso) conflitti.add(r.numero);
      }

      // Clienti presenti nei rapporti ma non in anagrafica (es. eliminati in ReportOne): si creano
      const mancanti = [...new Set([...p.rapporti, ...preventivi].map((r) => r.cliente).filter((c): c is string => !!c && !idCliente.has(norm(c))))];
      if (mancanti.length && confirm(`${mancanti.length} clienti dei documenti non sono in anagrafica:\n${mancanti.slice(0, 15).join("\n")}${mancanti.length > 15 ? "\n…" : ""}\n\nVuoi crearli?`)) {
        const { data, error } = await supabase.from("clienti").insert(mancanti.map((nome) => ({ nome }))).select("id, nome");
        if (error) err.push("Clienti: " + error.message);
        for (const c of data ?? []) idCliente.set(norm(c.nome), c.id);
      }

      // 3. Rapporti: aggiornamento di quelli esistenti (per numero) e creazione dei mancanti
      const nuovi = p.rapporti.filter((r) => !perNumero.has(r.numero) || perNumero.get(r.numero)!.eliminato_il).length;
      if (!confirm(
        "File ReportOne:\n" +
        (soloMancanti ? "SOLO QUELLO CHE MANCA: i dati già nel gestionale non si modificano.\n" : "ATTENZIONE: i documenti già presenti vengono AGGIORNATI con i dati di ReportOne.\n") +
        (p.rapporti.length ? `• ${p.rapporti.length} rapporti: ${nuovi} da aggiungere, ${p.rapporti.length - nuovi - conflitti.size} già presenti${soloMancanti ? " (si riempiono solo i campi vuoti)" : " da completare"}` +
          (conflitti.size ? `, ${conflitti.size} SALTATI perché nel gestionale lo stesso numero è un altro lavoro (risolvili prima con "ReportOne: confronta e importa (.csv)")` : "") + "\n" : "") +
        (preventivi.length ? `• ${preventivi.length} preventivi con le loro righe\n` : "") +
        (ddt.length ? `• ${ddt.length} DDT di acquisto con le loro righe (la giacenza dei materiali non cambia)\n` : "") +
        (scadenze.length ? `• ${scadenze.length} scadenze dello scadenziario (da importare dopo i DDT di acquisto)\n` : "") +
        (richieste.length ? `• ${richieste.length} richieste di intervento\n` : "") +
        (p.foto_materiali.length ? `• ${p.foto_materiali.length} foto di materiali\n` : "") +
        "\nProcedere?",
      )) {
        setInCorso(false);
        setStato("");
        return;
      }

      const idRapporto = new Map<number, number>();
      let completati = 0;
      await aGruppi(p.rapporti.filter((r) => !conflitti.has(r.numero)), 6, async (r) => {
        const record: Record<string, unknown> = {};
        for (const c of CAMPI) if (r[c] !== undefined) record[c] = r[c];
        const esistente = perNumero.get(r.numero);
        if (soloMancanti && esistente && !esistente.eliminato_il) {
          // Già nel gestionale: si riempiono solo i campi vuoti, il resto non si tocca
          const vuoto = (v: unknown) => v === null || v === undefined || v === "" || v === 0;
          const es0 = esistente as Record<string, unknown>;
          const agg: Record<string, unknown> = {};
          for (const c of CAMPI) if (!["pagata", "data_pagamento", "stato", "fatto_conto", "imponibile"].includes(c) && record[c] !== undefined && !vuoto(record[c]) && vuoto(es0[c])) agg[c] = record[c];
          const cid = r.cliente ? idCliente.get(norm(r.cliente)) : undefined;
          const tid = r.tecnico ? idTecnico.get(norm(r.tecnico)) : undefined;
          if (cid && !es0.cliente_id) agg.cliente_id = cid;
          if (tid && !es0.tecnico_id) agg.tecnico_id = tid;
          if (Object.keys(agg).length) {
            const { error } = await supabase.from("rapporti").update(agg).eq("id", esistente.id);
            if (error) err.push(`Rapporto ${r.numero}: ${error.message}`); else completati++;
          }
          idRapporto.set(r.numero, esistente.id);
          return;
        }
        // "Pagata" messa nel gestionale non si toglie mai
        if (esistente?.pagata && !esistente.eliminato_il && !r.pagata) { delete record.pagata; delete record.data_pagamento; }
        const es = esistente && !esistente.eliminato_il ? esistente : undefined;
        // Cliente e tecnico: su un rapportino già presente si cambiano solo se il nome si trova (mai svuotati)
        const cid = r.cliente ? idCliente.get(norm(r.cliente)) : undefined;
        const tid = r.tecnico ? idTecnico.get(norm(r.tecnico)) : undefined;
        if (cid || !es) record.cliente_id = cid ?? null;
        if (tid || !es) record.tecnico_id = tid ?? null;
        if (r.eliminato && !es?.eliminato_il) record.eliminato_il = new Date().toISOString();
        const risposta = es
          ? await supabase.from("rapporti").update(record).eq("id", es.id).select("id").single()
          : await supabase.from("rapporti").insert({ ...record, numero: r.numero }).select("id").single();
        if (risposta.error) {
          err.push(`Rapporto ${r.numero}: ${risposta.error.message}`);
          return;
        }
        idRapporto.set(r.numero, risposta.data.id);
      }, (n) => setStato(`Rapporti… ${n} / ${p.rapporti.length}`));

      // 4. Righe dei materiali (non scaricano di nuovo la giacenza: "importata")
      // (i materiali messi a mano nel gestionale restano: si sostituiscono solo righe importate o mancanti)
      const conRighe = p.rapporti.filter((r) => r.righe.length && idRapporto.has(r.numero) && !conMaterialiNostri.has(idRapporto.get(r.numero)!));
      const materialiTenuti = p.rapporti.filter((r) => r.righe.length && idRapporto.has(r.numero) && conMaterialiNostri.has(idRapporto.get(r.numero)!)).length;
      await aGruppi(conRighe, 6, async (r) => {
        const id = idRapporto.get(r.numero)!;
        const del = await supabase.from("righe_rapporto").delete().eq("rapporto_id", id);
        if (del.error) return void err.push(`Righe rapporto ${r.numero}: ${del.error.message}`);
        const righe = r.righe.map((x) => ({
          ...x,
          rapporto_id: id,
          materiale_id: x.codice_articolo ? idMateriale.get(norm(x.codice_articolo)) ?? null : null,
          importata: true,
        }));
        const ins = await supabase.from("righe_rapporto").insert(righe);
        if (ins.error) err.push(`Righe rapporto ${r.numero}: ${ins.error.message}`);
      }, (n) => setStato(`Righe dei materiali… ${n} / ${conRighe.length} rapporti`));

      // 5. Firme e foto dei rapporti (solo se il rapporto non ne ha già)
      const conImmagini = p.rapporti.filter((r) => Object.keys(r.immagini).length && idRapporto.has(r.numero));
      await aGruppi(conImmagini, 3, async (r) => {
        const id = idRapporto.get(r.numero)!;
        const es = perNumero.get(r.numero);
        const agg: Record<string, string> = {};
        for (const [campo, img] of Object.entries(r.immagini)) {
          if (es?.[campo]) continue;
          const percorso = `${id}/${campo}-reportone.${img.tipo === "image/png" ? "png" : "jpg"}`;
          const up = await supabase.storage.from("rapporti").upload(percorso, blob(img), { contentType: img.tipo, upsert: true });
          if (up.error) err.push(`Immagine rapporto ${r.numero}: ${up.error.message}`);
          else agg[campo] = percorso;
        }
        if (Object.keys(agg).length) {
          const { error } = await supabase.from("rapporti").update(agg).eq("id", id);
          if (error) err.push(`Immagini rapporto ${r.numero}: ${error.message}`);
        }
      }, (n) => setStato(`Firme e foto dei rapporti… ${n} / ${conImmagini.length}`));

      // 6. Foto dei materiali (solo per i materiali che non ne hanno)
      const perCodiceDescr = new Map(materiali.map((m) => [`${norm(m.codice_interno)}|${norm(m.descrizione)}`, m]));
      const perCodice = new Map(materiali.filter((m) => m.codice_interno).map((m) => [norm(m.codice_interno), m]));
      const daCaricare = p.foto_materiali
        .map((f) => ({ f, m: perCodiceDescr.get(`${norm(f.codice_interno)}|${norm(f.descrizione)}`) ?? (f.codice_interno ? perCodice.get(norm(f.codice_interno)) : undefined) }))
        .filter((x) => x.m && !x.m.foto);
      await aGruppi(daCaricare, 4, async ({ f, m }) => {
        const percorso = `${m!.id}/foto-reportone.${f.tipo === "image/png" ? "png" : "jpg"}`;
        const up = await supabase.storage.from("materiali").upload(percorso, blob(f), { contentType: f.tipo, upsert: true });
        if (up.error) return void err.push(`Foto materiale ${f.codice_interno}: ${up.error.message}`);
        const { error } = await supabase.from("materiali").update({ foto: percorso }).eq("id", m!.id);
        if (error) err.push(`Foto materiale ${f.codice_interno}: ${error.message}`);
      }, (n) => setStato(`Foto dei materiali… ${n} / ${daCaricare.length}`));

      // 7. Preventivi con le righe (riconosciuti dal codice ReportOne: si possono reimportare senza doppioni)
      let preventiviFatti = 0;
      if (preventivi.length) {
        const giaPresenti = await leggiTutto("preventivi", "id, gguid_reportone, cliente_id, data, totale, eliminato_il");
        const perGguid = new Map(giaPresenti.filter((x) => x.gguid_reportone).map((x) => [String(x.gguid_reportone), x.id]));
        // Preventivi fatti nel gestionale (senza codice ReportOne): stesso cliente, data e totale = già presente
        const chiavePrev = (c: unknown, d: unknown, t: unknown) => `${c ?? ""}|${String(d ?? "").slice(0, 10)}|${Math.round(Number(t ?? 0))}`;
        const prevNostri = new Set(giaPresenti.filter((x) => !x.gguid_reportone && !x.eliminato_il).map((x) => chiavePrev(x.cliente_id, x.data, x.totale)));
        const idPerBarre = new Map(materiali.filter((m) => m.codice_interno).map((m) => [norm(m.codice_interno), m.id]));
        await aGruppi(preventivi, 6, async (pv) => {
          const { righe, cliente, gguid, eliminato, ...campi } = pv;
          const record: Record<string, unknown> = { ...campi, gguid_reportone: gguid, cliente_id: cliente ? idCliente.get(norm(cliente)) ?? null : null };
          if (eliminato) record.eliminato_il = new Date().toISOString();
          const es = perGguid.get(gguid);
          if (es && soloMancanti) return;
          if (soloMancanti && (eliminato || prevNostri.has(chiavePrev(record.cliente_id, campi.data, campi.totale)))) return;
          const risposta = es
            ? await supabase.from("preventivi").update(record).eq("id", es).select("id").single()
            : await supabase.from("preventivi").insert(record).select("id").single();
          if (risposta.error) return void err.push(`Preventivo ${pv.numero}: ${risposta.error.message}`);
          const id = risposta.data.id;
          const del = await supabase.from("righe_preventivo").delete().eq("preventivo_id", id);
          if (del.error) return void err.push(`Righe preventivo ${pv.numero}: ${del.error.message}`);
          if (righe.length) {
            const ins = await supabase.from("righe_preventivo").insert(righe.map((x) => ({
              ...x, preventivo_id: id, materiale_id: x.codice_barre ? idPerBarre.get(norm(x.codice_barre)) ?? null : null,
            })));
            if (ins.error) return void err.push(`Righe preventivo ${pv.numero}: ${ins.error.message}`);
          }
          preventiviFatti++;
        }, (n) => setStato(`Preventivi… ${n} / ${preventivi.length}`));
      }

      // 8. DDT di acquisto con le righe (riconosciuti dal codice ReportOne); i fornitori mancanti si possono creare
      let ddtFatti = 0;
      const ddtGiaNostri = new Set<string>();
      if (ddt.length) {
        setStato("Lettura dei fornitori e dei DDT esistenti…");
        const [fornitori, giaPresenti] = await Promise.all([leggiTutto("fornitori", "id, nome"), leggiTutto("ddt_acquisto", "id, gguid_reportone, fornitore_id, numero_ddt, eliminato_il")]);
        const idFornitore = new Map(fornitori.map((f) => [norm(f.nome), f.id]));
        const fornMancanti = [...new Map(ddt.filter((d) => d.fornitore && !idFornitore.has(norm(d.fornitore))).map((d) => [norm(d.fornitore), d.fornitore!])).values()];
        if (fornMancanti.length && confirm(`${fornMancanti.length} fornitori dei DDT non sono in anagrafica:\n${fornMancanti.slice(0, 15).join("\n")}${fornMancanti.length > 15 ? "\n…" : ""}\n\nVuoi crearli?`)) {
          const { data, error } = await supabase.from("fornitori").insert(fornMancanti.map((nome) => ({ nome }))).select("id, nome");
          if (error) err.push("Fornitori: " + error.message);
          for (const f of data ?? []) idFornitore.set(norm(f.nome), f.id);
        }
        const perGguid = new Map(giaPresenti.filter((x) => x.gguid_reportone).map((x) => [String(x.gguid_reportone), x.id]));
        // DDT caricati nel gestionale (es. dal Drive, senza codice ReportOne): stesso fornitore e numero DDT = già presente
        const chiaveDdt = (f: unknown, n: unknown) => `${f ?? ""}|${String(n ?? "").replace(/[^0-9a-z]/gi, "").replace(/^0+/, "").toLowerCase()}`;
        const ddtNostri = new Set(giaPresenti.filter((x) => !x.gguid_reportone && !x.eliminato_il && x.numero_ddt).map((x) => chiaveDdt(x.fornitore_id, x.numero_ddt)));
        const idPerCodice = new Map(materiali.filter((m) => m.codice_interno).map((m) => [norm(m.codice_interno), m.id]));
        await aGruppi(ddt, 6, async (d) => {
          const { righe, fornitore, gguid, eliminato, ...campi } = d;
          const record: Record<string, unknown> = { ...campi, gguid_reportone: gguid, fornitore_id: fornitore ? idFornitore.get(norm(fornitore)) ?? null : null };
          if (eliminato) record.eliminato_il = new Date().toISOString();
          const es = perGguid.get(gguid);
          if (es && soloMancanti) return;
          if (soloMancanti && (eliminato || (record.fornitore_id && campi.numero_ddt && ddtNostri.has(chiaveDdt(record.fornitore_id, campi.numero_ddt))))) { ddtGiaNostri.add(gguid); return; }
          const risposta = es
            ? await supabase.from("ddt_acquisto").update(record).eq("id", es).select("id").single()
            : await supabase.from("ddt_acquisto").insert(record).select("id").single();
          if (risposta.error) return void err.push(`DDT ${d.numero}: ${risposta.error.message}`);
          const id = risposta.data.id;
          const del = await supabase.from("righe_ddt_acquisto").delete().eq("ddt_id", id);
          if (del.error) return void err.push(`Righe DDT ${d.numero}: ${del.error.message}`);
          if (righe.length) {
            const ins = await supabase.from("righe_ddt_acquisto").insert(righe.map((x) => ({
              ...x, ddt_id: id, materiale_id: x.codice_barre ? idPerCodice.get(norm(x.codice_barre)) ?? null : null,
            })));
            if (ins.error) return void err.push(`Righe DDT ${d.numero}: ${ins.error.message}`);
          }
          ddtFatti++;
        }, (n) => setStato(`DDT di acquisto… ${n} / ${ddt.length}`));
      }

      // 9. Scadenziario: collegato ai DDT importati da ReportOne (riconosciuti dal codice ReportOne)
      let scadenzeFatte = 0;
      if (scadenze.length) {
        setStato("Lettura di DDT e fornitori per lo scadenziario…");
        const [ddtPresenti, forn, scadPresenti] = await Promise.all([leggiTutto("ddt_acquisto", "id, gguid_reportone, fornitore_id, numero_ddt, eliminato_il"), leggiTutto("fornitori", "id, nome"),
          soloMancanti ? leggiTutto("scadenziario", "data, importo, nominativo, gguid_reportone") : Promise.resolve([])]);
        const chiaveScad = (d: unknown, i: unknown, nom: unknown) => `${String(d ?? "").slice(0, 10)}|${Number(i ?? 0).toFixed(2)}|${norm(String(nom ?? ""))}`;
        const scadNostre = new Set((scadPresenti as Record<string, unknown>[]).filter((x) => !x.gguid_reportone).map((x) => chiaveScad(x.data, x.importo, x.nominativo)));
        const idDdt = new Map(ddtPresenti.filter((x) => x.gguid_reportone).map((x) => [String(x.gguid_reportone), x.id]));
        const idForn = new Map(forn.map((f) => [norm(f.nome), f.id]));
        if (soloMancanti) {
          // Scadenze di DDT di ReportOne non importati (perché già nel gestionale, con le loro rate, o eliminati): si saltano
          const prima = scadenze.length;
          const tenute = scadenze.filter((x) => (!x.gguid_ddt || idDdt.has(x.gguid_ddt)) && !scadNostre.has(chiaveScad(x.data, x.importo, x.nominativo)));
          scadenze.splice(0, scadenze.length, ...tenute);
          if (prima !== tenute.length) err.push(`Scadenziario: ${prima - tenute.length} scadenze saltate perché già nel gestionale (o di DDT già presenti)`);
        }
        const senzaDdt = scadenze.filter((x) => x.gguid_ddt && !idDdt.has(x.gguid_ddt)).length;
        if (senzaDdt && !confirm(`${senzaDdt} scadenze appartengono a DDT di acquisto non ancora importati: resteranno senza collegamento al DDT.\nConviene prima importare "ReportOne - DDT di acquisto.json".\n\nContinuare comunque?`)) {
          setInCorso(false);
          setStato(`Scadenziario non importato: ${senzaDdt} scadenze appartengono a DDT di acquisto non ancora importati. Importa prima "ReportOne - DDT di acquisto.json" dalla sezione DDT di Acquisto, poi ripeti.`);
          return;
        }
        const record = scadenze.map(({ gguid, gguid_ddt, ...campi }) => ({
          ...campi, gguid_reportone: gguid,
          ddt_id: gguid_ddt ? idDdt.get(gguid_ddt) ?? null : null,
          fornitore_id: campi.nominativo ? idForn.get(norm(campi.nominativo)) ?? null : null,
        }));
        for (let i = 0; i < record.length; i += 500) {
          setStato(`Scadenziario… ${i} / ${record.length}`);
          const { error } = await supabase.from("scadenziario").upsert(record.slice(i, i + 500), { onConflict: "gguid_reportone", ignoreDuplicates: soloMancanti });
          if (error) err.push(`Scadenziario (righe ${i + 1}-${i + 500}): ${error.message}`);
          else scadenzeFatte += Math.min(500, record.length - i);
        }
      }

      // 10. Richieste di intervento (cliente in anagrafica se c'è, altrimenti resta il nominativo)
      let richiesteFatte = 0;
      if (richieste.length) {
        const { error } = await supabase.from("richieste").upsert(richieste.map(({ gguid, cliente, ...campi }) => ({
          ...campi, gguid_reportone: gguid,
          cliente_id: cliente ? idCliente.get(norm(cliente)) ?? null : null,
          // Il nominativo serve solo per chi non è in anagrafica
          nominativo: cliente && !idCliente.has(norm(cliente)) ? cliente : null,
        })), { onConflict: "gguid_reportone", ignoreDuplicates: soloMancanti });
        if (error) err.push("Richieste di intervento: " + error.message);
        else richiesteFatte = richieste.length;
      }

      await registra("rapporti_importato_reportone", {
        file: file.name, rapporti: idRapporto.size, nuovi, righe: conRighe.length, foto_materiali: daCaricare.length, errori: err.length,
      });
      setStato(
        `Importazione completata: ${idRapporto.size} rapporti (${nuovi} nuovi${soloMancanti ? `, ${completati} già presenti con campi vuoti riempiti` : ""}), materiali in ${conRighe.length} rapporti, ` +
        `${conImmagini.length} rapporti con firme/foto, ${daCaricare.length} foto di materiali, ${p.tariffe.length} tariffe, ${preventiviFatti} preventivi, ${ddtFatti} DDT di acquisto, ${scadenzeFatte} scadenze, ${richiesteFatte} richieste.` +
        (conflitti.size ? ` ${conflitti.size} rapporti saltati per numero già usato da un altro lavoro (n. ${[...conflitti].sort((a, b) => b - a).slice(0, 10).join(", ")}${conflitti.size > 10 ? "…" : ""}).` : "") +
        (materialiTenuti ? ` In ${materialiTenuti} rapporti sono stati tenuti i materiali inseriti nel gestionale.` : "") +
        (err.length ? ` ${err.length} errori (vedi sotto).` : ""),
      );
      setErrori(err);
      onFinito();
    } catch (e) {
      setStato("Errore: " + (e as Error).message);
    }
    setInCorso(false);
  };

  return (
    <div className="velo" onMouseDown={() => !inCorso && onChiudi()}>
      <div className="finestra finestra-backup" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">Importa dati da ReportOne</div>
        <div className="finestra-corpo">
          <p style={{ marginTop: 0 }}>
            Scegli il file preparato dal database di ReportOne (es. <b>"ReportOne - materiali dei rapporti.json"</b>, <b>"ReportOne - completamento rapporti.json"</b>, <b>"ReportOne - preventivi.json"</b>, <b>"ReportOne - DDT di acquisto.json"</b> o <b>"ReportOne - scadenziario.json"</b>).
          </p>
          <p className="piccolo">
            Completa i rapporti con ora inizio e fine, tariffe, KM, impianto e righe dei materiali; aggiunge i rapporti mancanti,
            le tariffe, le firme e foto dei rapporti e le foto dei materiali. Si può ripetere senza creare doppioni.
          </p>
          <label className="ro-solo-mancanti">
            <input type="checkbox" checked={soloMancanti} disabled={inCorso} onChange={(e) => setSoloMancanti(e.target.checked)} />
            <span><b>Aggiungi solo quello che manca</b> (consigliato): i documenti già nel gestionale non si modificano; nei rapportini già presenti si riempiono solo i campi vuoti, le righe se non ne hanno e le firme/foto che mancano.</span>
          </label>
          {stato && <p className={stato.startsWith("Errore") ? "errore" : "ok"}>{stato}</p>}
          {errori.length > 0 && (
            <details>
              <summary className="errore">{errori.length} errori</summary>
              <pre className="piccolo" style={{ maxHeight: 200, overflow: "auto", whiteSpace: "pre-wrap" }}>{errori.join("\n")}</pre>
            </details>
          )}
          <input ref={fileRef} type="file" accept=".json" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) importa(f);
          }} />
        </div>
        <div className="finestra-piede">
          <button type="button" className="btn grigio" disabled={inCorso} onClick={onChiudi}>Chiudi</button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn blu" disabled={inCorso} onClick={() => fileRef.current?.click()}>
            {inCorso ? "Importazione in corso…" : "Scegli il file e importa"}
          </button>
        </div>
      </div>
    </div>
  );
}
