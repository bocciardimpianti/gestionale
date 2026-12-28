import { useEffect, useMemo, useState } from "react";
import { FileText, MapPin, Phone, Users, MessageSquare } from "lucide-react";
import { supabase } from "../supabase";
import { useAuth } from "../auth";
import { usePreferenza } from "../preferenze";
import { COLORI_STATO } from "./Griglia";
import { creaRapportinoDa, prendiInCarico } from "../archivi";
import { avvisaRichiesta } from "../notifiche";
import { fa } from "../bacheca";

// Richieste di intervento a schede (come la bacheca compiti): urgenti in rosso, stato a colori, cliente e richiesta in grande,
// telefono e indirizzo da toccare, tecnico da scegliere al volo, e i pulsanti per prenderla in carico o farne il rapportino.
// Vista "Per tecnico" per vedere chi ha cosa. La scheda completa si apre toccando la richiesta.

type Riga = Record<string, unknown> & { id: number };
type Tecnico = { id: number; nome: string; utente_id: string | null };
type Filtro = "aperte" | "da_assegnare" | "mie" | "urgenti" | "completate" | "tutte";
const CHIUSE = ["Completata", "Annullata"];
const aperta = (r: Riga) => !CHIUSE.includes(String(r.stato));
const iniziali = (n: string) => n.split(/\s+/).map((x) => x.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join("") || "?";

export default function RichiesteSchede({ righe, onApri, onAggiorna, messaggio }: {
  righe: Riga[]; onApri: (r: Riga) => void; onAggiorna: () => void; messaggio: (m: string) => void;
}) {
  const { profilo, puo } = useAuth();
  const [tecnici, setTecnici] = useState<Tecnico[]>([]);
  const [pref, setPref] = usePreferenza("richieste_schede", { filtro: "aperte" as Filtro, vista: "elenco" as "elenco" | "tecnici" });
  useEffect(() => {
    supabase.from("tecnici").select("id, nome, utente_id").is("eliminato_il", null).order("nome").then(({ data }) => setTecnici((data ?? []) as Tecnico[]));
  }, []);
  const mioTecnico = tecnici.find((t) => t.utente_id === profilo?.id)?.id ?? null;
  const modificabile = puo("richieste", "modificare");

  const filtra = (f: Filtro, r: Riga) =>
    f === "aperte" ? aperta(r)
    : f === "da_assegnare" ? aperta(r) && !r.tecnico_id
    : f === "mie" ? aperta(r) && !!mioTecnico && Number(r.tecnico_id) === mioTecnico
    : f === "urgenti" ? aperta(r) && !!r.urgente
    : f === "completate" ? !aperta(r)
    : true;
  const elenco = useMemo(() => righe.filter((r) => filtra(pref.filtro, r)).sort((a, b) =>
    Number(aperta(b)) - Number(aperta(a)) || Number(!!b.urgente) - Number(!!a.urgente)
    || String(b.data_richiesta ?? b.creato_il ?? "").localeCompare(String(a.data_richiesta ?? a.creato_il ?? ""))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [righe, pref.filtro, mioTecnico]);

  const assegna = async (r: Riga, tecnicoId: number | null) => {
    const { error } = await supabase.from("richieste").update({ tecnico_id: tecnicoId }).eq("id", r.id);
    if (error) return alert(error.message);
    onAggiorna();
    if (tecnicoId) avvisaRichiesta(r.id).then((m) => { if (m) messaggio(m); });
  };

  const filtri: [Filtro, string][] = [["aperte", "Aperte"], ["da_assegnare", "Da assegnare"], ...(mioTecnico ? [["mie", "Mie"] as [Filtro, string]] : []),
    ["urgenti", "Urgenti"], ["completate", "Completate"], ["tutte", "Tutte"]];

  return (
    <div className="rs-pagina">
      <div className="bc-filtri">
        <div className="bc-pillole">
          {filtri.map(([f, et]) => {
            const n = righe.filter((r) => filtra(f, r)).length;
            return (
              <button key={f} type="button" className={`${pref.filtro === f ? "attivo" : ""} ${(f === "urgenti" || f === "da_assegnare") && n ? "rosso" : ""}`}
                onClick={() => setPref((p) => ({ ...p, filtro: f }))}>{et} <span className="bc-num">{n}</span></button>
            );
          })}
        </div>
        <div className="bc-pillole bc-vista">
          <button type="button" className={pref.vista === "elenco" ? "attivo" : ""} onClick={() => setPref((p) => ({ ...p, vista: "elenco" }))}><MessageSquare size={15} /> Elenco</button>
          <button type="button" className={pref.vista === "tecnici" ? "attivo" : ""} onClick={() => setPref((p) => ({ ...p, vista: "tecnici" }))}><Users size={15} /> Per tecnico</button>
        </div>
      </div>

      {pref.vista === "tecnici" ? (
        <div className="bc-persone">
          {[{ id: 0, nome: "Da assegnare", utente_id: null } as Tecnico, ...tecnici].map((t) => {
            const sue = righe.filter((r) => aperta(r) && (t.id ? Number(r.tecnico_id) === t.id : !r.tecnico_id))
              .sort((a, b) => Number(!!b.urgente) - Number(!!a.urgente));
            if (t.id && !sue.length) return null;
            return (
              <div key={t.id} className={`bc-colonna ${t.id ? "" : "rs-da-assegnare"}`}>
                <div className="bc-col-testa">
                  <span className="bc-avatar">{t.id ? iniziali(t.nome) : "?"}</span><b>{t.nome}</b>
                  <div className="bc-col-num">
                    <span>{sue.length} aperte</span>
                    {sue.some((r) => r.urgente) && <span className="rosso">{sue.filter((r) => r.urgente).length} urgenti</span>}
                    {sue.some((r) => r.stato === "In carico") && <span className="verde">{sue.filter((r) => r.stato === "In carico").length} in carico</span>}
                  </div>
                </div>
                {sue.map((r) => (
                  <button key={r.id} type="button" className={`bc-mini ${r.urgente ? "pr-urgente scaduto" : "pr-normale"}`} onClick={() => onApri(r)}>
                    <span className="bc-mini-tipo">{r.urgente ? "🚨 Urgente · " : ""}{String(r.stato)}</span>
                    <span><b>{String(r.cliente || r.nominativo || "Cliente")}</b> — {String(r.descrizione ?? "").slice(0, 90)}</span>
                    <span className="piccolo">{fa(String(r.data_richiesta ?? r.creato_il))}</span>
                  </button>
                ))}
                {!sue.length && <p className="piccolo">Niente da assegnare 👍</p>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bc-elenco">
          {!elenco.length && <p className="bc-vuoto">{pref.filtro === "aperte" ? "Nessuna richiesta aperta. 👍" : "Nessuna richiesta qui."}</p>}
          {elenco.map((r) => {
            const stato = String(r.stato ?? "Da assegnare");
            const colore = COLORI_STATO[stato] ?? "#9aa5b1";
            const chi = String(r.cliente || r.nominativo || "Cliente");
            const tel = String(r.telefono ?? "").trim();
            const indirizzo = String(r.indirizzo ?? "").trim();
            return (
              <div key={r.id} className={`bc-compito rs-richiesta ${r.urgente && aperta(r) ? "pr-urgente scaduto" : ""} ${aperta(r) ? "" : "chiuso"}`} style={r.urgente && aperta(r) ? undefined : { borderLeftColor: colore }}>
                <div className="bc-testa">
                  <span className="bc-avatar" style={{ background: colore }}>{iniziali(chi)}</span>
                  <div className="bc-chi"><span className="piccolo">Richiesta {fa(String(r.data_richiesta ?? r.creato_il))}</span></div>
                  {!!r.urgente && aperta(r) && <span className="bc-prio pr-urgente">Urgente</span>}
                  <span className="rs-stato" style={{ background: colore }}>{stato}</span>
                </div>
                <div className="bc-corpo" onClick={() => onApri(r)}>
                  <span className="rs-cliente">{chi}</span>
                  <p>{String(r.descrizione ?? "")}</p>
                </div>
                <div className="bc-info">
                  {tel && <a className="bc-chip" href={`tel:${tel.replace(/\s+/g, "")}`}><Phone size={13} /> {tel}</a>}
                  {indirizzo && <a className="bc-chip" href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(indirizzo)}`} target="_blank" rel="noopener"><MapPin size={13} /> {indirizzo}</a>}
                  {!!r.rapporto_id && <button type="button" className="bc-chip" onClick={() => { sessionStorage.setItem("apri-rapporto", String(r.rapporto_id)); location.hash = "#/s/rapporti"; }}><FileText size={13} /> Rapportino collegato</button>}
                </div>
                <div className="rs-tecnico">
                  <span className="bc-et">Tecnico</span>
                  {modificabile && aperta(r) ? (
                    <select value={String(r.tecnico_id ?? "")} onChange={(e) => assegna(r, e.target.value ? Number(e.target.value) : null)}>
                      <option value="">— Da assegnare —</option>
                      {tecnici.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                    </select>
                  ) : <b>{String(r.tecnico || "—")}</b>}
                  {stato === "In carico" && !!r.presa_in_carico_il && <span className="piccolo">in carico {fa(String(r.presa_in_carico_il))}</span>}
                </div>
                <div className="bc-piede">
                  {aperta(r) && stato !== "In carico" && (
                    <button type="button" className="btn bc-fatto" onClick={() => prendiInCarico(r).then((ok) => { if (ok) onAggiorna(); })}>✋ Prendi in carico</button>
                  )}
                  {aperta(r) && puo("rapporti", "creare") && <button type="button" className="btn blu" onClick={() => creaRapportinoDa(r)}>🔧 Crea rapportino</button>}
                  <button type="button" className="link" onClick={() => onApri(r)}>Apri la scheda</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
