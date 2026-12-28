import { supabase } from "./supabase";

// Bacheca compiti (script 0093): tipi, priorità e avvisi sul telefono tramite la funzione "notifiche".

export type Compito = {
  id: number; testo: string; tipo: TipoCompito; priorita: Priorita; scadenza: string | null; assegnati: string[];
  cliente_id: number | null; preventivo_id: number | null; rapporto_id: number | null; fornitore_id: number | null;
  mail_a: string | null; mail_oggetto: string | null; mail_testo: string | null;
  stato: "aperto" | "fatto" | "annullato"; esito: string | null; fatto_da: string | null; fatto_il: string | null;
  creato_da: string; creato_il: string; modificato_il: string; promemoria_inviati: number;
  cliente?: { nome: string } | null; fornitore?: { nome: string; email: string | null } | null;
  preventivo?: { numero: string | null; data: string } | null; rapporto?: { numero: number | null; data: string } | null;
};
export type Messaggio = { id: number; compito_id: number; utente: string | null; testo: string; sistema: boolean; creato_il: string };
export type Visto = { compito_id: number; utente: string; visto_il: string };

export type TipoCompito = "da_fare" | "chiamata" | "mail" | "ordine" | "preventivo" | "intervento" | "nota";
export type Priorita = "bassa" | "normale" | "alta" | "urgente";

export const TIPI: { v: TipoCompito; etichetta: string; icona: string }[] = [
  { v: "da_fare", etichetta: "Da fare", icona: "📌" },
  { v: "chiamata", etichetta: "Chiamare", icona: "📞" },
  { v: "mail", etichetta: "Mail da mandare", icona: "✉️" },
  { v: "ordine", etichetta: "Ordine da fare", icona: "📦" },
  { v: "preventivo", etichetta: "Preventivo da fare", icona: "📝" },
  { v: "intervento", etichetta: "Intervento", icona: "🔧" },
  { v: "nota", etichetta: "Solo da leggere", icona: "💬" },
];
export const PRIORITA: { v: Priorita; etichetta: string; ogni: string }[] = [
  { v: "bassa", etichetta: "Bassa", ogni: "promemoria ogni 3 giorni" },
  { v: "normale", etichetta: "Normale", ogni: "promemoria ogni giorno" },
  { v: "alta", etichetta: "Alta", ogni: "promemoria ogni 4 ore" },
  { v: "urgente", etichetta: "Urgente", ogni: "promemoria ogni ora" },
];
export const PESO_PRIORITA: Record<Priorita, number> = { urgente: 0, alta: 1, normale: 2, bassa: 3 };
export const tipoDi = (t: TipoCompito) => TIPI.find((x) => x.v === t) ?? TIPI[0];

export const EVENTO_COMPITI = "compiti-aggiornati";

// Avviso sul telefono (silenzioso se le notifiche non sono pronte): compito nuovo, fatto, risposta
export function avvisaCompito(id: number, evento: "nuovo" | "fatto" | "messaggio", testo?: string) {
  supabase.functions.invoke("notifiche", { body: { azione: "compito", id, evento, testo } }).catch(() => {});
}

export const ora = () => new Date();
/** "tra 2 ore", "scaduto da 1 giorno", "oggi alle 15:00" */
export function quando(scadenza: string): { testo: string; scaduto: boolean; vicino: boolean } {
  const d = new Date(scadenza);
  const diff = d.getTime() - Date.now();
  const ore = Math.abs(diff) / 3_600_000;
  const hhmm = d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const stessoGiorno = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const domani = new Date(); domani.setDate(domani.getDate() + 1);
  if (diff < 0) {
    const t = ore < 1 ? `${Math.max(1, Math.round(ore * 60))} min` : ore < 48 ? `${Math.round(ore)} ${Math.round(ore) === 1 ? "ora" : "ore"}` : `${Math.round(ore / 24)} giorni`;
    return { testo: `Scaduto da ${t}`, scaduto: true, vicino: true };
  }
  const testo = stessoGiorno(d, new Date()) ? `Oggi entro le ${hhmm}` : stessoGiorno(d, domani) ? `Domani entro le ${hhmm}`
    : `Entro ${d.toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" })} ${hhmm}`;
  return { testo, scaduto: false, vicino: ore < 4 };
}

export function fa(data: string) {
  const s = (Date.now() - new Date(data).getTime()) / 1000;
  if (s < 60) return "adesso";
  if (s < 3600) return `${Math.round(s / 60)} min fa`;
  if (s < 86400) return `${Math.round(s / 3600)} h fa`;
  const d = new Date(data);
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

export function linkMail(c: Pick<Compito, "mail_a" | "mail_oggetto" | "mail_testo">) {
  const q = new URLSearchParams();
  if (c.mail_oggetto) q.set("subject", c.mail_oggetto);
  if (c.mail_testo) q.set("body", c.mail_testo);
  return `mailto:${encodeURIComponent(c.mail_a ?? "").replace(/%40/g, "@")}?${q.toString().replace(/\+/g, "%20")}`;
}

// Il preventivo fatto per un compito si collega al compito (si apre dal compito) e lo si scrive nella sua chat
export async function collegaCompito(compitoId: number, preventivoId: number) {
  const { data: p } = await supabase.from("preventivi").select("numero").eq("id", preventivoId).maybeSingle();
  await supabase.from("compiti").update({ preventivo_id: preventivoId }).eq("id", compitoId);
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await supabase.from("compiti_messaggi").insert({ compito_id: compitoId, utente: user.id, testo: `📝 Preventivo ${p?.numero ?? ""} creato: si apre dal collegamento qui sopra. Quando è pronto e mandato, segna il compito come fatto.` });
  window.dispatchEvent(new Event(EVENTO_COMPITI));
}
