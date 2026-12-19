import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Copy, Mail, MessageCircle, Plus, X } from "lucide-react";
import { supabase } from "../supabase";
import { useAuth } from "../auth";
import { useIndietroChiude } from "../telefono";
import { leggiDdt, scritteDaPdf } from "../ddtPdf";
import { linkWhatsapp } from "../whatsapp";
import type { ProgettoFile } from "../progettiClienti";

// "Ordina materiale" da un preventivo/offerta di un fornitore:
//  1) si legge il PDF e si elencano i suoi articoli (codice, descrizione, quantità);
//  2) si scelgono uno per uno quelli da ordinare, con la quantità (si possono aggiungere righe a mano);
//  3) si prepara il testo dell'ordine (saluti, codici, quantità, nome di chi ordina) e si manda
//     per e-mail o WhatsApp: si apre l'app già compilata, basta premere Invia.

type Articolo = { k: number; codice: string; descrizione: string; um: string; quantita: string; scelto: boolean; aMano?: boolean };

const numero = (v: string) => Number(String(v).replace(",", "."));
const testoQ = (n: number) => String(Math.round(n * 1000) / 1000).replace(".", ",");
// Cellulare scritto nella firma della mail del preventivo (es. "C 334 9716720"): è chi ha fatto l'offerta
const cellulareDaMail = (t: string | undefined) => /(?:^|[^\d])(3\d{2}[\s./-]?\d{3}[\s./-]?\d{3,4})(?!\d)/.exec(t ?? "")?.[1] ?? "";
const indirizzoMail = (t: string | undefined) => /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(t ?? "")?.[0] ?? "";
const parolaChiave = (t: string) => (t.match(/[\p{L}\p{N}]+/gu) ?? []).filter((p) => !/^(s\.?r\.?l|spa|snc|sas|srls|figli|di|e)$/i.test(p)).sort((a, b) => b.length - a.length)[0] ?? "";
// Fornitore dal nome del file ("PALAGINI - Offerta …") o dal dominio della mail
const fornitoreDaFile = (x: ProgettoFile) =>
  /^([A-ZÀ-Ü0-9&.' ]{2,30}) - /.exec(x.nome_file)?.[1]?.trim() ?? (/@([\w-]+)\./.exec(x.mail?.da ?? "")?.[1] ?? "").toUpperCase();

export default function OrdinaMateriale({ file, fornitore: fornitoreDato, cliente, onChiudi }: {
  file: ProgettoFile;
  fornitore?: string;
  cliente?: string | null;
  onChiudi: () => void;
}) {
  const { profilo, puoWhatsapp } = useAuth();
  const [passo, setPasso] = useState<"scelta" | "ordine">("scelta");
  const [articoli, setArticoli] = useState<Articolo[] | null>(null);
  const [avviso, setAvviso] = useState("");
  const [riferimento, setRiferimento] = useState("");
  const [fornitore, setFornitore] = useState(fornitoreDato || fornitoreDaFile(file));
  const [mail, setMail] = useState(indirizzoMail(file.mail?.da));
  const [telefono, setTelefono] = useState(cellulareDaMail(file.mail?.testo));
  const [oggetto, setOggetto] = useState("");
  const [messaggio, setMessaggio] = useState("");
  const [copiato, setCopiato] = useState(false);
  useIndietroChiude(true, onChiudi);
  useIndietroChiude(passo === "ordine", () => setPasso("scelta"));

  // 1) Lettura del PDF del preventivo
  useEffect(() => {
    let attivo = true;
    (async () => {
      const titolo = file.nome_file.replace(/^[A-ZÀ-Ü0-9&.' ]{2,30} - /, "").replace(/\.[a-z0-9]{2,4}$/i, "");
      setRiferimento(titolo);
      if (!/pdf/i.test(file.tipo ?? "") && !/\.pdf$/i.test(file.nome_file)) {
        setAvviso("Il file non è un PDF: aggiungi a mano gli articoli da ordinare.");
        return setArticoli([]);
      }
      const { data, error } = await supabase.storage.from("progetti").download(file.percorso);
      if (!attivo) return;
      if (error || !data) { setAvviso("File non trovato: aggiungi a mano gli articoli da ordinare."); return setArticoli([]); }
      try {
        const letto = leggiDdt(await scritteDaPdf(data), file.nome_file);
        if (!attivo) return;
        if (letto?.nomeFornitore && !fornitoreDato && !fornitore) setFornitore(letto.nomeFornitore);
        if (letto?.numeroDdt) setRiferimento(`n. ${letto.numeroDdt}${letto.data ? ` del ${letto.data.split("-").reverse().join("/")}` : ""}`);
        // Contributi e spese (RAEE, trasporto, imballo…) non sono articoli da ordinare
        const righe = (letto?.righe ?? []).filter((r) => (r.descrizione.trim() || r.codice.trim())
          && !(!r.codice.trim() && /contribut|raee|spese|trasport|imball|sconto/i.test(r.descrizione)));
        setArticoli(righe.map((r, k) => ({ k, codice: r.codice.trim(), descrizione: r.descrizione.trim(), um: r.um.trim(), quantita: testoQ(r.quantita > 0 ? r.quantita : 1), scelto: false })));
        if (!righe.length) setAvviso(letto ? "Non sono riuscito a leggere gli articoli di questo preventivo: aggiungili a mano." : "Il PDF è una scansione e non si può leggere: aggiungi a mano gli articoli da ordinare.");
      } catch {
        if (attivo) { setAvviso("Non sono riuscito a leggere il PDF: aggiungi a mano gli articoli da ordinare."); setArticoli([]); }
      }
    })();
    return () => { attivo = false; };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  // Contatti del fornitore dall'anagrafica (e-mail se la mail del preventivo non c'è, cellulare per WhatsApp)
  useEffect(() => {
    const parola = parolaChiave(fornitore);
    if (parola.length < 3) return;
    supabase.from("fornitori").select("nome, email, cellulare, telefono").ilike("nome", `%${parola}%`).is("eliminato_il", null).limit(5).then(({ data }) => {
      const f = (data ?? [])[0] as { nome: string; email: string | null; cellulare: string | null; telefono: string | null } | undefined;
      if (!f) return;
      setMail((m) => m || indirizzoMail(f.email ?? ""));
      setTelefono((t) => t || String(f.cellulare || f.telefono || ""));
    });
  }, [fornitore]);

  const scelti = (articoli ?? []).filter((a) => a.scelto && (a.codice || a.descrizione) && numero(a.quantita) > 0);
  const cambia = (k: number, campi: Partial<Articolo>) => setArticoli((l) => (l ?? []).map((a) => (a.k === k ? { ...a, ...campi } : a)));
  const aggiungiAMano = () => setArticoli((l) => [...(l ?? []), { k: Date.now(), codice: "", descrizione: "", um: "", quantita: "1", scelto: true, aMano: true }]);

  // 2) Testo dell'ordine
  const testoOrdine = useMemo(() => {
    const ora = new Date().getHours();
    const firma = [profilo?.nome?.trim(), "Bocciardi Impianti"].filter(Boolean).join("\n");
    const elenco = scelti.map((a) => `• ${[a.codice, a.descrizione].filter(Boolean).join(" – ")} – Q.tà ${testoQ(numero(a.quantita))}${a.um ? " " + a.um : ""}`).join("\n");
    return [
      `${ora >= 14 ? "Buonasera" : "Buongiorno"},`,
      `con la presente vi chiediamo di ordinare il seguente materiale${riferimento ? `, come da vostra offerta ${riferimento}` : ""}${cliente ? ` (cantiere ${cliente})` : ""}:`,
      "",
      elenco,
      "",
      `Totale: ${scelti.length} ${scelti.length === 1 ? "articolo" : "articoli"}.`,
      "Vi chiediamo cortesemente conferma dell'ordine e dei tempi di consegna.",
      "",
      "Grazie, cordiali saluti",
      firma,
    ].join("\n");
  }, [scelti, riferimento, cliente, profilo?.nome]); // eslint-disable-line react-hooks/exhaustive-deps

  const preparaOrdine = () => {
    setMessaggio(testoOrdine);
    setOggetto(`Ordine materiale${riferimento ? ` – rif. offerta ${riferimento}` : ""}${cliente ? ` – ${cliente}` : ""}`);
    setPasso("ordine");
  };
  const inviaMail = () => {
    location.href = `mailto:${encodeURIComponent(mail.trim()).replace(/%40/g, "@")}?subject=${encodeURIComponent(oggetto)}&body=${encodeURIComponent(messaggio)}`;
  };
  const inviaWhatsapp = () => {
    const base = linkWhatsapp(telefono) ?? "https://wa.me/"; // senza numero: si sceglie il contatto in WhatsApp
    window.open(`${base}?text=${encodeURIComponent(messaggio)}`, "_blank");
  };
  const copia = async () => {
    try { await navigator.clipboard.writeText(messaggio); setCopiato(true); setTimeout(() => setCopiato(false), 2000); }
    catch { alert("Non riesco a copiare: seleziona il testo e copialo a mano."); }
  };

  return (
    <div className="velo" onMouseDown={onChiudi}>
      <div className="finestra finestra-ordina" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">
          {passo === "ordine" && <button type="button" className="indietro-ddt" aria-label="Torna ai materiali" onClick={() => setPasso("scelta")}><ArrowLeft size={20} /></button>}
          {passo === "scelta" ? `Ordina materiale${fornitore ? ` – ${fornitore}` : ""}` : "Ordine pronto da inviare"}
          <button type="button" className="chiudi" onClick={onChiudi}><X size={20} /></button>
        </div>
        <div className="finestra-corpo">
          {passo === "scelta" ? (
            <>
              <p className="piccolo om-file">📄 {file.nome_file}{cliente ? ` · 👤 ${cliente}` : ""}</p>
              {!articoli && <p className="piccolo">Lettura del preventivo…</p>}
              {avviso && <p className="avviso-om">{avviso}</p>}
              {articoli && articoli.length > 0 && (
                <label className="om-tutti">
                  <input type="checkbox" checked={articoli.every((a) => a.scelto)} onChange={(e) => setArticoli((l) => (l ?? []).map((a) => ({ ...a, scelto: e.target.checked })))} />
                  Seleziona tutti ({articoli.length})
                </label>
              )}
              <div className="om-righe">
                {articoli?.map((a) => (
                  <div key={a.k} className={`om-riga${a.scelto ? " scelta" : ""}`}>
                    <input type="checkbox" aria-label="Da ordinare" checked={a.scelto} onChange={(e) => cambia(a.k, { scelto: e.target.checked })} />
                    {a.aMano ? (
                      <span className="om-testo om-a-mano">
                        <input placeholder="Codice" value={a.codice} onChange={(e) => cambia(a.k, { codice: e.target.value })} />
                        <input placeholder="Descrizione" value={a.descrizione} onChange={(e) => cambia(a.k, { descrizione: e.target.value })} />
                      </span>
                    ) : (
                      <span className="om-testo" onClick={() => cambia(a.k, { scelto: !a.scelto })}>
                        {a.codice && <b>{a.codice}</b>}
                        <span>{a.descrizione}</span>
                      </span>
                    )}
                    <span className="om-quantita">
                      <input type="text" inputMode="decimal" aria-label="Quantità" value={a.quantita}
                        onChange={(e) => cambia(a.k, { quantita: e.target.value.replace(/[^0-9.,]/g, ""), scelto: true })} />
                      {a.aMano ? <input className="om-um" placeholder="UM" value={a.um} onChange={(e) => cambia(a.k, { um: e.target.value })} /> : <span>{a.um}</span>}
                    </span>
                    {a.aMano && <button type="button" className="om-togli" aria-label="Togli la riga" onClick={() => setArticoli((l) => (l ?? []).filter((x) => x.k !== a.k))}><X size={16} /></button>}
                  </div>
                ))}
              </div>
              {articoli && <button type="button" className="btn grigio om-aggiungi" onClick={aggiungiAMano}><Plus size={16} /> Aggiungi un articolo a mano</button>}
            </>
          ) : (
            <>
              <label className="om-campo">Fornitore<input value={fornitore} onChange={(e) => setFornitore(e.target.value)} /></label>
              <label className="om-campo">E-mail<input type="email" value={mail} placeholder="indirizzo del fornitore" onChange={(e) => setMail(e.target.value)} /></label>
              {puoWhatsapp && <label className="om-campo">WhatsApp<input type="tel" value={telefono} placeholder="vuoto: scegli il contatto in WhatsApp" onChange={(e) => setTelefono(e.target.value)} /></label>}
              <label className="om-campo">Oggetto<input value={oggetto} onChange={(e) => setOggetto(e.target.value)} /></label>
              <label className="om-campo om-messaggio">Messaggio (puoi correggerlo)
                <textarea value={messaggio} onChange={(e) => setMessaggio(e.target.value)} rows={14} />
              </label>
            </>
          )}
        </div>
        <div className="finestra-piede om-piede">
          {passo === "scelta" ? (
            <>
              <button type="button" className="btn grigio" onClick={onChiudi}>Annulla</button>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn blu" disabled={!scelti.length} onClick={preparaOrdine}>
                Prepara ordine{scelti.length ? ` (${scelti.length})` : ""}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn grigio" onClick={copia}><Copy size={16} /> {copiato ? "Copiato ✓" : "Copia"}</button>
              <span style={{ flex: 1 }} />
              {puoWhatsapp && <button type="button" className="btn om-whatsapp" onClick={inviaWhatsapp}><MessageCircle size={16} /> WhatsApp</button>}
              <button type="button" className="btn blu" disabled={!mail.trim()} title={mail.trim() ? "Apre l'app di posta con l'ordine già scritto" : "Scrivi l'e-mail del fornitore"} onClick={inviaMail}><Mail size={16} /> Invia e-mail</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
