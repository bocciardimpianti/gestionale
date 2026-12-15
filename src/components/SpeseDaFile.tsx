import { useEffect, useState } from "react";
import { ExternalLink, Plus, Sparkles, Trash2 } from "lucide-react";
import { dataIso, supabase } from "../supabase";
import { TIPI_SPESA } from "../speseAziendali";

// Spese ricavate da un file della sezione Spese aziendali: lette dall'IA (funzione "spese-ia") oppure scritte a mano.
// Le righe si controllano e si correggono, poi "Salva" le registra in spese_aziendali e segna il file come Elaborato.

export type FileSpesa = { id: number; nome_file: string; tipo_spesa: string | null; spese_create: number };
type Riga = { data: string; tipo: string; descrizione: string; importo: string; data_pagamento: string };

const nuovaRiga = (f: FileSpesa): Riga => ({ data: dataIso(new Date()) ?? "", tipo: f.tipo_spesa || "Spese fisse", descrizione: "", importo: "", data_pagamento: "" });
const numero = (s: string) => Number(String(s).replace(/\s|€/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));

export default function SpeseDaFile({ file, modo, onApri, onChiudi, onSalvate }: {
  file: FileSpesa; modo: "leggi" | "mano"; onApri: () => void; onChiudi: () => void; onSalvate: (n: number) => void;
}) {
  const [righe, setRighe] = useState<Riga[]>(modo === "mano" ? [nuovaRiga(file)] : []);
  const [lettura, setLettura] = useState(modo === "leggi");
  const [messaggio, setMessaggio] = useState("");
  const [salvo, setSalvo] = useState(false);

  const leggi = async () => {
    setLettura(true); setMessaggio("");
    const { data, error } = await supabase.functions.invoke("spese-ia", { body: { documento_id: file.id } });
    setLettura(false);
    let errore = (data as { errore?: string } | null)?.errore ?? "";
    if (error && !errore) {
      try { errore = (await (error as { context?: Response }).context?.json())?.errore ?? ""; } catch { /* risposta non JSON */ }
      if (!errore) errore = /Failed to send|not found|404/i.test(error.message)
        ? "Lettura automatica non disponibile: va pubblicata su Supabase la funzione \"spese-ia\". Intanto puoi compilare a mano."
        : error.message;
    }
    if (errore) { setMessaggio(errore); setRighe((r) => (r.length ? r : [nuovaRiga(file)])); return; }
    const spese = ((data as { spese?: { data: string; tipo: string; descrizione: string; importo: number; data_pagamento?: string | null }[] }).spese ?? [])
      .map((s) => ({ data: s.data, tipo: s.tipo, descrizione: s.descrizione, importo: s.importo ? String(s.importo).replace(".", ",") : "", data_pagamento: s.data_pagamento ?? "" }));
    const nota = (data as { nota?: string }).nota ?? "";
    if (!spese.length) { setMessaggio(`Nessuna spesa trovata nel file${nota ? `: ${nota}` : ""}. Compila a mano.`); setRighe([nuovaRiga(file)]); return; }
    setRighe(spese);
    setMessaggio(`${spese.length === 1 ? "Ho trovato 1 spesa" : `Ho trovato ${spese.length} spese`}: controlla e correggi prima di salvare.${nota ? ` (${nota})` : ""}`);
  };
  useEffect(() => { if (modo === "leggi") leggi(); }, []);

  const cambia = (i: number, campo: keyof Riga, valore: string) => setRighe((r) => r.map((x, j) => (j === i ? { ...x, [campo]: valore } : x)));
  const valide = righe.filter((r) => r.data && numero(r.importo) > 0);
  const totale = valide.reduce((t, r) => t + numero(r.importo), 0);

  const salva = async () => {
    const incomplete = righe.filter((r) => (r.descrizione || r.importo) && !(r.data && numero(r.importo) > 0));
    if (incomplete.length) return alert("Ogni spesa deve avere la data e un importo maggiore di zero.");
    if (!valide.length) return alert("Scrivi almeno una spesa con data e importo.");
    setSalvo(true);
    const { error } = await supabase.from("spese_aziendali").insert(valide.map((r) => ({
      data: r.data, tipo: r.tipo, descrizione: r.descrizione.trim() || null, importo: Math.round(numero(r.importo) * 100) / 100, data_pagamento: r.data_pagamento || null,
      note: `Dal file: ${file.nome_file}`,
    })));
    if (error) { setSalvo(false); return alert(/data_pagamento/.test(error.message) ? "Manca la colonna Data di pagamento: esegui su Supabase lo script 0084_spese_data_pagamento.sql" : error.message); }
    await supabase.from("documenti_spese").update({ stato: "Elaborato", spese_create: (file.spese_create ?? 0) + valide.length }).eq("id", file.id);
    setSalvo(false);
    onSalvate(valide.length);
  };

  const euro = (n: number) => n.toLocaleString("it-IT", { style: "currency", currency: "EUR" });
  return (
    <div className="velo" onMouseDown={() => !salvo && !lettura && onChiudi()}>
      <div className="finestra finestra-spese-file" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">Spese dal file<button type="button" className="chiudi" disabled={salvo} onClick={onChiudi}>×</button></div>
        <div className="finestra-corpo">
          <div className="sf-file">
            <b title={file.nome_file}>{file.nome_file}</b>
            <button type="button" className="btn grigio piccolo-btn" onClick={onApri}><ExternalLink size={14} /> Apri il file</button>
            <button type="button" className="btn sf-leggi" disabled={lettura || salvo} onClick={leggi}><Sparkles size={15} /> {modo === "leggi" ? "Rileggi" : "Leggi automaticamente"}</button>
          </div>
          {lettura && <p className="sf-attesa"><span className="sf-rotella" /> Sto leggendo il file… (qualche secondo)</p>}
          {messaggio && !lettura && <p className={/non |errore|manca|troppo|nessuna/i.test(messaggio) ? "errore" : "sf-ok"}>{messaggio}</p>}
          {!lettura && (
            <>
              <div className="sf-righe">
                {righe.map((r, i) => (
                  <div className="sf-riga" key={i}>
                    <label title="Mese di competenza">Data<input type="date" value={r.data} onChange={(e) => cambia(i, "data", e.target.value)} /></label>
                    <label title="Quando è stata pagata o quando va pagata">Pagamento<input type="date" value={r.data_pagamento} onChange={(e) => cambia(i, "data_pagamento", e.target.value)} /></label>
                    <label>Tipo
                      <select value={r.tipo} onChange={(e) => cambia(i, "tipo", e.target.value)}>
                        {TIPI_SPESA.map((t) => <option key={t.nome} value={t.nome}>{t.icona} {t.nome}</option>)}
                      </select>
                    </label>
                    <label className="sf-descr">Descrizione<input value={r.descrizione} placeholder="es. Enel - bolletta luce dicembre" onChange={(e) => cambia(i, "descrizione", e.target.value)} /></label>
                    <label className="sf-importo">Importo €<input inputMode="decimal" value={r.importo} placeholder="0,00" onChange={(e) => cambia(i, "importo", e.target.value)} /></label>
                    <button type="button" className="btn grigio piccolo-btn sf-togli" title="Togli questa riga" onClick={() => setRighe((x) => x.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
              <button type="button" className="btn grigio" onClick={() => setRighe((x) => [...x, nuovaRiga(file)])}><Plus size={15} /> Aggiungi spesa</button>
            </>
          )}
        </div>
        <div className="finestra-piede">
          <span className="sf-totale">{valide.length ? `${valide.length} ${valide.length === 1 ? "spesa" : "spese"} · ${euro(totale)}` : ""}</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn grigio" disabled={salvo} onClick={onChiudi}>Annulla</button>
          <button type="button" className="btn verde" disabled={salvo || lettura || !valide.length} onClick={salva}>{salvo ? "Salvo…" : "Salva le spese"}</button>
        </div>
      </div>
    </div>
  );
}
