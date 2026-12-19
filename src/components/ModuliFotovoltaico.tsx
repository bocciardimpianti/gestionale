import { useState } from "react";
import { Barcode, Plus, X } from "lucide-react";
import LettoreCodice from "./LettoreCodice";

// Impianto fotovoltaico: elenco dei pannelli uno per uno (Pannello 1, 2, 3…) con il numero di serie del pannello
// e quello dell'ottimizzatore montato sotto. Si salva nel campo fv_moduli (script 0091).
// Finché non si modifica, l'elenco è proposto dai numeri di serie già scritti nell'impianto (letti dai DDT).

export type Modulo = { pannello: string; ottimizzatore: string };

const SERIALE = /\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9][A-Z0-9-]{7,}\b/g;

/** Numeri di serie dei pannelli trovati nei testi dell'impianto: il gruppo più numeroso con lo stesso inizio (es. "PNA2026…") */
export function pannelliDaSeriali(...testi: unknown[]): string[] {
  const tutti = [...new Set(testi.map((t) => String(t ?? "").toUpperCase()).join(" ").replace(/HTTPS?:\/\/\S+/g, " ").match(SERIALE) ?? [])]
    .filter((s) => !/^(SERIAL|ZZT|HTTP)/.test(s));
  const gruppi = new Map<string, string[]>();
  for (const s of tutti) { const k = s.slice(0, 3); gruppi.set(k, [...(gruppi.get(k) ?? []), s]); }
  const migliore = [...gruppi.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  return migliore.length >= 2 ? migliore : [];
}

export default function ModuliFotovoltaico({ valore, proposti, numero, modificabile, onCambia }: {
  valore: Modulo[] | null; // salvato
  proposti: string[]; // seriali dei pannelli trovati nell'impianto (se non c'è ancora un elenco salvato)
  numero: number; // numero pannelli scritto nell'impianto
  modificabile: boolean;
  onCambia: (v: Modulo[]) => void;
}) {
  const salvato = Array.isArray(valore) && valore.length > 0;
  const quanti = Math.max(proposti.length, Number.isFinite(numero) ? Math.min(numero, 200) : 0);
  const righe: Modulo[] = salvato ? valore! : Array.from({ length: quanti }, (_, i) => ({ pannello: proposti[i] ?? "", ottimizzatore: "" }));
  const [scansiona, setScansiona] = useState<{ i: number; campo: keyof Modulo } | null>(null);

  const cambia = (i: number, campo: keyof Modulo, v: string) => onCambia(righe.map((r, j) => (j === i ? { ...r, [campo]: v.toUpperCase() } : r)));
  const aggiungi = () => onCambia([...righe, { pannello: "", ottimizzatore: "" }]);
  const togli = (i: number) => onCambia(righe.filter((_, j) => j !== i));

  const cella = (i: number, campo: keyof Modulo, segnaposto: string) => (
    <span className="mfv-cella">
      <input value={righe[i][campo]} placeholder={segnaposto} readOnly={!modificabile} aria-label={`${segnaposto} ${i + 1}`}
        onChange={(e) => cambia(i, campo, e.target.value)} />
      {modificabile && <button type="button" className="mfv-scansiona" title="Leggi il codice a barre con la fotocamera" onClick={() => setScansiona({ i, campo })}><Barcode size={16} /></button>}
    </span>
  );

  return (
    <div className="moduli-fv">
      <div className="mfv-testa">
        <b>Pannelli e ottimizzatori</b>
        <span className="piccolo">{salvato ? `${righe.length} pannelli` : righe.length ? "Proposti dai numeri di serie dell'impianto: controllali e salva" : "Nessun pannello: aggiungili uno per uno"}</span>
      </div>
      {righe.length > 0 && (
        <div className="mfv-tabella">
          <div className="mfv-riga mfv-intestazione"><span>N.</span><span>Pannello (n. di serie)</span><span>Ottimizzatore (n. di serie)</span><span /></div>
          {righe.map((_, i) => (
            <div key={i} className="mfv-riga">
              <span className="mfv-numero">Pannello {i + 1}</span>
              {cella(i, "pannello", "Codice pannello")}
              {cella(i, "ottimizzatore", "Codice ottimizzatore")}
              {modificabile ? <button type="button" className="mfv-togli" aria-label={`Togli il pannello ${i + 1}`} onClick={() => togli(i)}><X size={15} /></button> : <span />}
            </div>
          ))}
        </div>
      )}
      {modificabile && <button type="button" className="btn grigio mfv-aggiungi" onClick={aggiungi}><Plus size={15} /> Aggiungi pannello</button>}
      {scansiona && <LettoreCodice onChiudi={() => setScansiona(null)} onLetto={(c) => { cambia(scansiona.i, scansiona.campo, c.trim()); setScansiona(null); }} />}
    </div>
  );
}
