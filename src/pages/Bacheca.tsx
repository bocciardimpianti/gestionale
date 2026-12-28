import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, ListTodo, Eye, EyeOff, Link2, Mail, MessageSquare, RotateCcw, Send, Trash2, Users, X } from "lucide-react";
import { supabase } from "../supabase";
import { useAuth } from "../auth";
import { usePreferenza } from "../preferenze";
import MicDettatura from "../components/MicDettatura";
import {
  EVENTO_COMPITI, PESO_PRIORITA, PRIORITA, TIPI, avvisaCompito, fa, linkMail, quando, tipoDi,
  type Compito, type Messaggio, type Priorita, type TipoCompito, type Visto,
} from "../bacheca";

// Bacheca compiti: una chat di gruppo dove ogni messaggio è una cosa da fare, per una o più persone (o per tutti),
// con priorità, scadenza e collegamenti (cliente, preventivo, rapportino, fornitore, mail/ordine da mandare).
// Si vede chi l'ha letto e chi l'ha fatto; finché non è fatto arrivano promemoria sul telefono (script 0093).

type Utente = { id: string; nome: string };
type Collegamento = { tipo: "cliente" | "preventivo" | "rapporto" | "fornitore"; id: number; nome: string; email?: string | null };
type Filtro = "per_me" | "da_me" | "tutti" | "scaduti" | "fatti";

const SELECT = "*, cliente:clienti(nome), fornitore:fornitori(nome, email), preventivo:preventivi(numero, data), rapporto:rapporti(numero, data)";
const dataIt = (d: string) => new Date(d).toLocaleDateString("it-IT");
const iniziali = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("") || "?";

export default function Bacheca() {
  const { profilo, puo } = useAuth();
  const io = profilo?.id ?? "";
  const [compiti, setCompiti] = useState<Compito[]>([]);
  const [messaggi, setMessaggi] = useState<Messaggio[]>([]);
  const [visti, setVisti] = useState<Visto[]>([]);
  const [utenti, setUtenti] = useState<Utente[]>([]);
  const [errore, setErrore] = useState("");
  const [caricato, setCaricato] = useState(false);
  const [pref, setPref] = usePreferenza("bacheca", { filtro: "per_me" as Filtro, vista: "chat" as "chat" | "persone" });
  const [cerca, setCerca] = useState("");
  const [params, setParams] = useSearchParams();
  const aperto = Number(params.get("apri")) || null;

  const carica = useCallback(async () => {
    const da = new Date(Date.now() - 45 * 86400_000).toISOString();
    const [c, u] = await Promise.all([
      supabase.from("compiti").select(SELECT).is("eliminato_il", null).or(`stato.eq.aperto,modificato_il.gte.${da}`).order("creato_il", { ascending: false }).limit(500),
      supabase.rpc("utenti_bacheca"),
    ]);
    if (c.error) { setErrore(/compiti|schema cache|does not exist/i.test(c.error.message) ? "Esegui su Supabase lo script 0093_bacheca.sql" : c.error.message); setCaricato(true); return; }
    const elenco = (c.data ?? []) as Compito[];
    setCompiti(elenco);
    setUtenti((u.data ?? []) as Utente[]);
    const ids = elenco.map((x) => x.id);
    const m: Messaggio[] = []; const v: Visto[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const pezzo = ids.slice(i, i + 200);
      const [rm, rv] = await Promise.all([
        supabase.from("compiti_messaggi").select("*").in("compito_id", pezzo).order("creato_il"),
        supabase.from("compiti_visti").select("*").in("compito_id", pezzo),
      ]);
      m.push(...((rm.data ?? []) as Messaggio[])); v.push(...((rv.data ?? []) as Visto[]));
    }
    setMessaggi(m); setVisti(v); setErrore(""); setCaricato(true);
    window.dispatchEvent(new Event(EVENTO_COMPITI));
  }, []);

  // Tempo reale: ogni cambiamento (anche da un altro telefono) ricarica la bacheca
  useEffect(() => {
    carica();
    let t: number | undefined;
    const presto = () => { clearTimeout(t); t = window.setTimeout(carica, 400); };
    const canale = supabase.channel("bacheca")
      .on("postgres_changes", { event: "*", schema: "public", table: "compiti" }, presto)
      .on("postgres_changes", { event: "*", schema: "public", table: "compiti_messaggi" }, presto)
      .on("postgres_changes", { event: "*", schema: "public", table: "compiti_visti" }, presto)
      .subscribe();
    const ogni = setInterval(carica, 120_000);
    return () => { clearTimeout(t); clearInterval(ogni); supabase.removeChannel(canale); };
  }, [carica]);

  const nome = useCallback((u: string | null) => utenti.find((x) => x.id === u)?.nome ?? (u === io ? (profilo?.nome || "Io") : "Utente"), [utenti, io, profilo?.nome]);
  const perChi = (c: Compito) => (c.assegnati.length ? c.assegnati : utenti.map((u) => u.id).filter((u) => u !== c.creato_da));
  const perMe = (c: Compito) => (c.assegnati.length ? c.assegnati.includes(io) : c.creato_da !== io);
  const vistoDa = (c: Compito, u: string) => visti.find((v) => v.compito_id === c.id && v.utente === u);

  const segnaVisto = useCallback(async (c: Compito) => {
    if (!io || visti.some((v) => v.compito_id === c.id && v.utente === io)) return;
    setVisti((x) => [...x, { compito_id: c.id, utente: io, visto_il: new Date().toISOString() }]);
    await supabase.from("compiti_visti").upsert({ compito_id: c.id, utente: io }, { onConflict: "compito_id,utente", ignoreDuplicates: true });
    window.dispatchEvent(new Event(EVENTO_COMPITI));
  }, [io, visti]);

  const filtrati = useMemo(() => {
    const q = cerca.trim().toLowerCase();
    return compiti
      .filter((c) => {
        const aperto = c.stato === "aperto";
        switch (pref.filtro) {
          case "per_me": if (!aperto || !perMe(c)) return false; break;
          case "da_me": if (!aperto || c.creato_da !== io) return false; break;
          case "tutti": if (!aperto) return false; break;
          case "scaduti": if (!aperto || !c.scadenza || new Date(c.scadenza) > new Date()) return false; break;
          case "fatti": if (aperto) return false; break;
        }
        if (!q) return true;
        return [c.testo, c.cliente?.nome, c.fornitore?.nome, c.mail_a, c.esito, nome(c.creato_da), ...c.assegnati.map(nome)].some((s) => String(s ?? "").toLowerCase().includes(q));
      })
      .sort((a, b) => {
        if (pref.filtro === "fatti") return String(b.fatto_il ?? b.modificato_il).localeCompare(String(a.fatto_il ?? a.modificato_il));
        const sa = a.scadenza && new Date(a.scadenza) < new Date() ? 0 : 1, sb = b.scadenza && new Date(b.scadenza) < new Date() ? 0 : 1;
        if (sa !== sb) return sa - sb;
        if (PESO_PRIORITA[a.priorita] !== PESO_PRIORITA[b.priorita]) return PESO_PRIORITA[a.priorita] - PESO_PRIORITA[b.priorita];
        if (a.scadenza && b.scadenza) return a.scadenza.localeCompare(b.scadenza);
        if (a.scadenza || b.scadenza) return a.scadenza ? -1 : 1;
        return b.creato_il.localeCompare(a.creato_il);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compiti, pref.filtro, cerca, io, utenti]);

  const conta = (f: Filtro) => compiti.filter((c) => {
    if (f === "fatti") return c.stato !== "aperto";
    if (c.stato !== "aperto") return false;
    if (f === "per_me") return perMe(c);
    if (f === "da_me") return c.creato_da === io;
    if (f === "scaduti") return !!c.scadenza && new Date(c.scadenza) < new Date();
    return true;
  }).length;

  // Aperto da una notifica: il compito si mostra anche se il filtro lo nasconderebbe
  const daNotifica = aperto ? compiti.find((c) => c.id === aperto) : undefined;
  const elenco = daNotifica && !filtrati.includes(daNotifica) ? [daNotifica, ...filtrati] : filtrati;

  if (!puo("bacheca", "vedere")) return <p className="errore">Non hai il permesso per la bacheca compiti.</p>;

  return (
    <div className="pagina-bacheca">
      <div className="testata"><h1><span className="icona-titolo"><ListTodo size={20} /></span>Bacheca compiti</h1></div>
      {errore && <p className="errore">{errore}</p>}

      {puo("bacheca", "creare") && <NuovoCompito utenti={utenti} io={io} onCreato={carica} />}

      <div className="bc-filtri">
        <div className="bc-pillole">
          {([["per_me", "Per me"], ["da_me", "Scritti da me"], ["tutti", "Tutti aperti"], ["scaduti", "Scaduti"], ["fatti", "Fatti"]] as [Filtro, string][]).map(([f, et]) => (
            <button key={f} type="button" className={`${pref.filtro === f ? "attivo" : ""} ${f === "scaduti" && conta(f) ? "rosso" : ""}`} onClick={() => setPref((p) => ({ ...p, filtro: f }))}>
              {et} <span className="bc-num">{conta(f)}</span>
            </button>
          ))}
        </div>
        <input type="search" placeholder="Cerca…" value={cerca} onChange={(e) => setCerca(e.target.value)} />
        <div className="bc-pillole bc-vista">
          <button type="button" className={pref.vista === "chat" ? "attivo" : ""} onClick={() => setPref((p) => ({ ...p, vista: "chat" }))}><MessageSquare size={15} /> Elenco</button>
          <button type="button" className={pref.vista === "persone" ? "attivo" : ""} onClick={() => setPref((p) => ({ ...p, vista: "persone" }))}><Users size={15} /> Per persona</button>
        </div>
      </div>

      {pref.vista === "persone" ? (
        <PerPersona compiti={compiti} utenti={utenti} perChi={perChi} vistoDa={vistoDa} onApri={(id) => { setPref((p) => ({ ...p, vista: "chat", filtro: "tutti" })); setParams({ apri: String(id) }); }} />
      ) : (
        <div className="bc-elenco">
          {caricato && !elenco.length && <p className="bc-vuoto">{pref.filtro === "per_me" ? "Niente da fare per te. 👍" : "Nessun compito qui."}</p>}
          {elenco.map((c) => (
            <SchedaCompito key={c.id} c={c} io={io} nome={nome} perChi={perChi(c)} vistoDa={(u) => vistoDa(c, u)}
              messaggi={messaggi.filter((m) => m.compito_id === c.id)} evidenziato={c.id === aperto}
              utenti={utenti} onVisto={() => perMe(c) && segnaVisto(c)} onCambiato={carica}
              onChiudiEvidenza={() => { params.delete("apri"); setParams(params); }} />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- nuovo compito

function NuovoCompito({ utenti, io, onCreato }: { utenti: Utente[]; io: string; onCreato: () => void }) {
  const [testo, setTesto] = useState("");
  const [tipo, setTipo] = useState<TipoCompito>("da_fare");
  const [priorita, setPriorita] = useState<Priorita>("normale");
  const [assegnati, setAssegnati] = useState<string[]>([]);
  const [scadenza, setScadenza] = useState("");
  const [rapida, setRapida] = useState("");
  const [colleg, setColleg] = useState<Collegamento[]>([]);
  const [mail, setMail] = useState({ a: "", oggetto: "", testo: "" });
  const [altro, setAltro] = useState(false);
  const [salvo, setSalvo] = useState(false);
  const [errore, setErrore] = useState("");
  const conMail = tipo === "mail" || tipo === "ordine";

  // La mail del cliente o del fornitore collegato si propone da sola
  useEffect(() => {
    if (!conMail || mail.a) return;
    const c = colleg.find((x) => x.email);
    if (c?.email) setMail((m) => ({ ...m, a: c.email! }));
  }, [conMail, colleg, mail.a]);

  const scadenzaRapida = (giorni: number, ore: number, nome: string) => {
    setRapida(nome);
    const d = new Date(); d.setDate(d.getDate() + giorni); d.setHours(ore, 0, 0, 0);
    if (giorni === 0 && d < new Date()) d.setHours(new Date().getHours() + 2, 0, 0, 0);
    const z = (n: number) => String(n).padStart(2, "0");
    setScadenza(`${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`);
  };

  const invia = async () => {
    if (!testo.trim()) return;
    setSalvo(true); setErrore("");
    const id = (t: Collegamento["tipo"]) => colleg.find((x) => x.tipo === t)?.id ?? null;
    const { data, error } = await supabase.from("compiti").insert({
      testo: testo.trim(), tipo, priorita, assegnati, scadenza: scadenza ? new Date(scadenza).toISOString() : null,
      cliente_id: id("cliente"), preventivo_id: id("preventivo"), rapporto_id: id("rapporto"), fornitore_id: id("fornitore"),
      mail_a: conMail ? mail.a.trim() || null : null, mail_oggetto: conMail ? mail.oggetto.trim() || null : null, mail_testo: conMail ? mail.testo.trim() || null : null,
      creato_da: io,
    }).select("id").single();
    setSalvo(false);
    if (error) { setErrore(error.message); return; }
    avvisaCompito(data.id, "nuovo");
    setTesto(""); setTipo("da_fare"); setPriorita("normale"); setAssegnati([]); setScadenza(""); setRapida(""); setColleg([]); setMail({ a: "", oggetto: "", testo: "" }); setAltro(false);
    onCreato();
  };

  const altri = utenti.filter((u) => u.id !== io);
  return (
    <div className={`bc-nuovo pr-${priorita}`}>
      <div className="bc-scrivi">
        <textarea rows={2} placeholder="Scrivi cosa c'è da fare (es. «Chiamare Rossi per l'appuntamento caldaia»)…" value={testo}
          onChange={(e) => setTesto(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) invia(); }} />
        <MicDettatura testoLibero onTesto={(t) => setTesto((x) => (x ? x.trimEnd() + " " : "") + t)} />
      </div>

      <div className="bc-riga">
        <span className="bc-et">Per chi</span>
        <div className="bc-pillole">
          <button type="button" className={!assegnati.length ? "attivo" : ""} onClick={() => setAssegnati([])}>Tutti</button>
          {altri.map((u) => (
            <button key={u.id} type="button" className={assegnati.includes(u.id) ? "attivo" : ""}
              onClick={() => setAssegnati((a) => (a.includes(u.id) ? a.filter((x) => x !== u.id) : [...a, u.id]))}>{u.nome}</button>
          ))}
          <button type="button" className={assegnati.length === 1 && assegnati[0] === io ? "attivo" : ""} onClick={() => setAssegnati([io])}>Promemoria per me</button>
        </div>
      </div>

      <div className="bc-riga">
        <span className="bc-et">Priorità</span>
        <div className="bc-pillole bc-priorita">
          {PRIORITA.map((p) => (
            <button key={p.v} type="button" title={p.ogni} className={`pr-${p.v} ${priorita === p.v ? "attivo" : ""}`} onClick={() => setPriorita(p.v)}>{p.etichetta}</button>
          ))}
        </div>
      </div>

      <div className="bc-riga">
        <span className="bc-et">Entro</span>
        <div className="bc-pillole">
          <button type="button" className={!scadenza ? "attivo" : ""} onClick={() => { setScadenza(""); setRapida(""); }}>Nessuna scadenza</button>
          <button type="button" className={scadenza && rapida === "oggi" ? "attivo" : ""} onClick={() => scadenzaRapida(0, 18, "oggi")}>Oggi</button>
          <button type="button" className={scadenza && rapida === "domani" ? "attivo" : ""} onClick={() => scadenzaRapida(1, 12, "domani")}>Domani</button>
          <button type="button" className={scadenza && rapida === "venerdi" ? "attivo" : ""} onClick={() => scadenzaRapida((5 - new Date().getDay() + 7) % 7, 18, "venerdi")}>Venerdì</button>
          <input type="datetime-local" className={scadenza && !rapida ? "attivo" : ""} value={scadenza} onChange={(e) => { setScadenza(e.target.value); setRapida(""); }} />
          {scadenza && <span className="bc-scelta">⏰ {quando(new Date(scadenza).toISOString()).testo}</span>}
        </div>
      </div>

      {altro && (
        <>
          <div className="bc-riga">
            <span className="bc-et">Che cos'è</span>
            <div className="bc-pillole">
              {TIPI.map((t) => <button key={t.v} type="button" className={tipo === t.v ? "attivo" : ""} onClick={() => setTipo(t.v)}>{t.icona} {t.etichetta}</button>)}
            </div>
          </div>
          <div className="bc-riga">
            <span className="bc-et">Collega</span>
            <div className="bc-colleg">
              {colleg.map((x) => (
                <span key={x.tipo} className="bc-chip">{ICONA_COLLEG[x.tipo]} {x.nome}
                  <button type="button" aria-label="Togli" onClick={() => setColleg((c) => c.filter((y) => y.tipo !== x.tipo))}><X size={13} /></button></span>
              ))}
              <CercaCollegamento onScelto={(x) => setColleg((c) => [...c.filter((y) => y.tipo !== x.tipo), x])} />
            </div>
          </div>
          {conMail && (
            <div className="bc-mail">
              <input type="email" placeholder={tipo === "ordine" ? "E-mail del fornitore" : "A chi (e-mail)"} value={mail.a} onChange={(e) => setMail({ ...mail, a: e.target.value })} />
              <input placeholder="Oggetto" value={mail.oggetto} onChange={(e) => setMail({ ...mail, oggetto: e.target.value })} />
              <textarea rows={3} placeholder={tipo === "ordine" ? "Materiali da ordinare (codice, quantità)…" : "Testo della mail…"} value={mail.testo} onChange={(e) => setMail({ ...mail, testo: e.target.value })} />
            </div>
          )}
        </>
      )}

      <div className="bc-azioni">
        <button type="button" className="link" onClick={() => setAltro(!altro)}><Link2 size={15} /> {altro ? "Meno opzioni" : "Tipo, cliente, preventivo, mail…"}</button>
        {errore && <span className="errore">{errore}</span>}
        <button type="button" className="btn blu" disabled={!testo.trim() || salvo} onClick={invia}><Send size={16} /> {salvo ? "Invio…" : "Invia"}</button>
      </div>
    </div>
  );
}

const ICONA_COLLEG: Record<Collegamento["tipo"], string> = { cliente: "👤", preventivo: "📝", rapporto: "🔧", fornitore: "🏭" };

function CercaCollegamento({ onScelto }: { onScelto: (c: Collegamento) => void }) {
  const [tipo, setTipo] = useState<Collegamento["tipo"]>("cliente");
  const [q, setQ] = useState("");
  const [risultati, setRisultati] = useState<Collegamento[]>([]);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setRisultati([]); return; }
    let attivo = true;
    const timer = setTimeout(async () => {
      let out: Collegamento[] = [];
      const like = `%${t.replace(/[%,()]/g, " ")}%`;
      if (tipo === "cliente" || tipo === "fornitore") {
        const { data } = await supabase.from(tipo === "cliente" ? "clienti" : "fornitori").select("id, nome, email").is("eliminato_il", null).ilike("nome", like).order("nome").limit(12);
        out = (data ?? []).map((r) => ({ tipo, id: r.id, nome: r.nome, email: r.email }));
      } else {
        // Preventivi e rapportini: per numero o per nome del cliente
        const tab = tipo === "preventivo" ? "preventivi" : "rapporti";
        const { data: cl } = await supabase.from("clienti").select("id").is("eliminato_il", null).ilike("nome", like).limit(30);
        const idCl = (cl ?? []).map((c) => c.id);
        let qq = supabase.from(tab).select("id, numero, data, cliente:clienti(nome, email)").is("eliminato_il", null).order("data", { ascending: false }).limit(12);
        qq = /^\d+$/.test(t) ? (tipo === "preventivo" ? qq.ilike("numero", `%${t}%`) : qq.eq("numero", Number(t))) : qq.in("cliente_id", idCl.length ? idCl : [-1]);
        const { data } = await qq;
        out = ((data ?? []) as unknown as { id: number; numero: string | number | null; data: string; cliente: { nome: string; email: string | null } | null }[]).map((r) => ({
          tipo, id: r.id, email: r.cliente?.email,
          nome: `${tipo === "preventivo" ? "Preventivo" : "Rapportino"} ${r.numero ?? ""} del ${dataIt(r.data)}${r.cliente?.nome ? ` – ${r.cliente.nome}` : ""}`,
        }));
      }
      if (attivo) setRisultati(out);
    }, 250);
    return () => { attivo = false; clearTimeout(timer); };
  }, [q, tipo]);

  return (
    <div className="bc-cerca">
      <select value={tipo} onChange={(e) => { setTipo(e.target.value as Collegamento["tipo"]); setRisultati([]); }}>
        <option value="cliente">Cliente</option><option value="preventivo">Preventivo</option>
        <option value="rapporto">Rapportino</option><option value="fornitore">Fornitore</option>
      </select>
      <input placeholder={tipo === "preventivo" || tipo === "rapporto" ? "Numero o nome del cliente" : "Nome…"} value={q} onChange={(e) => setQ(e.target.value)} />
      {risultati.length > 0 && (
        <ul className="bc-risultati">
          {risultati.map((r) => <li key={r.id}><button type="button" onClick={() => { onScelto(r); setQ(""); setRisultati([]); }}>{ICONA_COLLEG[r.tipo]} {r.nome}</button></li>)}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- scheda di un compito

function SchedaCompito({ c, io, nome, perChi, vistoDa, messaggi, evidenziato, utenti, onVisto, onCambiato, onChiudiEvidenza }: {
  c: Compito; io: string; nome: (u: string | null) => string; perChi: string[]; vistoDa: (u: string) => Visto | undefined;
  messaggi: Messaggio[]; evidenziato: boolean; utenti: Utente[]; onVisto: () => void; onCambiato: () => void; onChiudiEvidenza: () => void;
}) {
  const [apri, setApri] = useState(evidenziato);
  const [risposta, setRisposta] = useState("");
  const [chiudo, setChiudo] = useState(false);
  const [esito, setEsito] = useState("");
  const [modifica, setModifica] = useState(false);
  const [sceltaPreventivo, setSceltaPreventivo] = useState(false);
  const { puo } = useAuth();
  const rif = useRef<HTMLDivElement>(null);
  const t = tipoDi(c.tipo);
  const q = c.scadenza ? quando(c.scadenza) : null;
  const aperto = c.stato === "aperto";
  const risposte = messaggi.filter((m) => !m.sistema).length;

  // Letto quando resta sullo schermo per un attimo
  useEffect(() => {
    const el = rif.current;
    if (!el || !aperto) return;
    let timer: number | undefined;
    const oss = new IntersectionObserver(([e]) => {
      clearTimeout(timer);
      if (e.isIntersecting) timer = window.setTimeout(onVisto, 1200);
    }, { threshold: 0.6 });
    oss.observe(el);
    return () => { clearTimeout(timer); oss.disconnect(); };
  }, [onVisto, aperto]);
  useEffect(() => { if (evidenziato) { setApri(true); rif.current?.scrollIntoView({ behavior: "smooth", block: "center" }); } }, [evidenziato]);

  const aggiorna = async (campi: Partial<Compito>) => {
    const { error } = await supabase.from("compiti").update(campi).eq("id", c.id);
    if (error) alert(error.message); else onCambiato();
    return !error;
  };
  const fatto = async () => {
    if (await aggiorna({ stato: "fatto", esito: esito.trim() || null })) { avvisaCompito(c.id, "fatto"); setChiudo(false); setEsito(""); }
  };
  const rispondi = async () => {
    const testo = risposta.trim();
    if (!testo) return;
    const { error } = await supabase.from("compiti_messaggi").insert({ compito_id: c.id, utente: io, testo });
    if (error) { alert(error.message); return; }
    setRisposta(""); avvisaCompito(c.id, "messaggio", testo); onVisto(); onCambiato();
  };

  const linkApri = (sez: string, id: number) => `#/s/${sez}?apri=${id}`;
  return (
    <div ref={rif} className={`bc-compito pr-${c.priorita} ${aperto ? "" : "chiuso"} ${q?.scaduto && aperto ? "scaduto" : ""} ${evidenziato ? "evidenziato" : ""}`}>
      <div className="bc-testa">
        <span className="bc-avatar" title={nome(c.creato_da)}>{iniziali(nome(c.creato_da))}</span>
        <div className="bc-chi">
          <b>{nome(c.creato_da)}</b> <span className="piccolo">→ {c.assegnati.length ? c.assegnati.map(nome).join(", ") : "tutti"} · {fa(c.creato_il)}</span>
        </div>
        <span className={`bc-prio pr-${c.priorita}`}>{PRIORITA.find((p) => p.v === c.priorita)?.etichetta}</span>
        {evidenziato && <button type="button" className="bc-x" aria-label="Chiudi" onClick={onChiudiEvidenza}><X size={16} /></button>}
      </div>

      <div className="bc-corpo" onClick={() => setApri(!apri)}>
        <span className={`bc-tipo tipo-${c.tipo}`}><span aria-hidden>{t.icona}</span> {t.etichetta}</span>
        <p>{c.testo}</p>
      </div>

      <div className="bc-info">
        {q && aperto && <span className={`bc-scad ${q.scaduto ? "rosso" : q.vicino ? "giallo" : ""}`}>⏰ {q.testo}</span>}
        {c.cliente_id && <a className="bc-chip" href={linkApri("clienti", c.cliente_id)}>👤 Cliente: {c.cliente?.nome ?? "—"}</a>}
        {c.preventivo_id && <a className="bc-chip" href={linkApri("preventivi", c.preventivo_id)}>📝 Preventivo {c.preventivo?.numero ?? ""}</a>}
        {c.rapporto_id && <a className="bc-chip" href={linkApri("rapporti", c.rapporto_id)}>🔧 Rapportino {c.rapporto?.numero ?? ""}</a>}
        {c.fornitore_id && <a className="bc-chip" href={linkApri("fornitori", c.fornitore_id)}>🏭 Fornitore: {c.fornitore?.nome ?? "—"}</a>}
        {(c.mail_a || c.mail_testo) && <a className="bc-chip blu" href={linkMail(c)}><Mail size={13} /> {c.tipo === "ordine" ? "Manda l'ordine" : "Manda la mail"}{c.mail_a ? ` a ${c.mail_a}` : ""}</a>}
      </div>

      {c.tipo === "preventivo" && aperto && puo("preventivi", "creare") && (
        <div className="bc-fai-prev">
          <button type="button" className="btn blu" onClick={() => setSceltaPreventivo(!sceltaPreventivo)}>📝 {c.preventivo_id ? "Fai un altro preventivo" : "Fai il preventivo"}</button>
          {sceltaPreventivo && (
            <>
              <button type="button" className="btn grigio" onClick={() => {
                // Scheda del nuovo preventivo già con il cliente del compito; al salvataggio si collega al compito
                sessionStorage.setItem("nuovo:preventivi", JSON.stringify({ ...(c.cliente_id ? { cliente_id: c.cliente_id, cliente: c.cliente?.nome ?? "" } : {}), _compito_id: c.id }));
                location.hash = "#/s/preventivi?nuovo=1";
              }}>➕ Nuovo preventivo</button>
              <button type="button" className="btn grigio" onClick={() => {
                location.hash = `#/s/preventivi?dafornitore=1&compito=${c.id}${c.cliente_id ? `&cliente=${c.cliente_id}` : ""}`;
              }}>📥 Da preventivi fornitori</button>
            </>
          )}
        </div>
      )}

      <div className="bc-letto">
        {perChi.map((u) => {
          const v = vistoDa(u);
          const fattoDaLui = !aperto && c.fatto_da === u;
          return (
            <span key={u} className={`bc-persona ${fattoDaLui ? "fatto" : v ? "visto" : "non-visto"}`}
              title={fattoDaLui ? `Fatto ${c.fatto_il ? fa(c.fatto_il) : ""}` : v ? `Letto ${fa(v.visto_il)}` : "Non ancora letto"}>
              {fattoDaLui ? <Check size={12} /> : v ? <Eye size={12} /> : <EyeOff size={12} />} {nome(u)}
            </span>
          );
        })}
        {c.promemoria_inviati > 0 && aperto && <span className="piccolo">🔔 {c.promemoria_inviati} promemoria</span>}
        {risposte > 0 && <button type="button" className="link" onClick={() => setApri(!apri)}><MessageSquare size={13} /> {risposte}</button>}
      </div>

      {!aperto && (
        <p className="bc-esito">{c.stato === "fatto" ? "✅ Fatto" : "🚫 Annullato"}{c.fatto_da ? ` da ${nome(c.fatto_da)}` : ""}{c.fatto_il ? ` · ${fa(c.fatto_il)}` : ""}{c.esito ? ` — ${c.esito}` : ""}</p>
      )}

      {apri && (
        <div className="bc-filo">
          {messaggi.map((m) => (
            <div key={m.id} className={`bc-msg ${m.sistema ? "sistema" : m.utente === io ? "mio" : ""}`}>
              {!m.sistema && <b>{nome(m.utente)} </b>}{m.testo} <span className="piccolo">{fa(m.creato_il)}</span>
            </div>
          ))}
          <div className="bc-rispondi">
            <input placeholder="Rispondi…" value={risposta} onChange={(e) => setRisposta(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") rispondi(); }} />
            <MicDettatura testoLibero onTesto={(x) => setRisposta((r) => (r ? r.trimEnd() + " " : "") + x)} />
            <button type="button" className="btn blu" aria-label="Invia risposta" disabled={!risposta.trim()} onClick={rispondi}><Send size={15} /></button>
          </div>
          {modifica && (
            <div className="bc-modifica">
              <div className="bc-pillole bc-priorita">
                {PRIORITA.map((p) => <button key={p.v} type="button" className={`pr-${p.v} ${c.priorita === p.v ? "attivo" : ""}`} onClick={() => aggiorna({ priorita: p.v })}>{p.etichetta}</button>)}
              </div>
              <label className="bc-et">Scadenza <input type="datetime-local" defaultValue={c.scadenza ? toLocale(c.scadenza) : ""}
                onBlur={(e) => { const v = e.target.value ? new Date(e.target.value).toISOString() : null; if (v !== c.scadenza) aggiorna({ scadenza: v }); }} /></label>
              <div className="bc-pillole">
                <button type="button" className={!c.assegnati.length ? "attivo" : ""} onClick={() => aggiorna({ assegnati: [] })}>Tutti</button>
                {utenti.map((u) => (
                  <button key={u.id} type="button" className={c.assegnati.includes(u.id) ? "attivo" : ""}
                    onClick={() => aggiorna({ assegnati: c.assegnati.includes(u.id) ? c.assegnati.filter((x) => x !== u.id) : [...c.assegnati, u.id] })}>{u.nome}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="bc-piede">
        {aperto ? (
          chiudo ? (
            <div className="bc-chiudi">
              <input autoFocus placeholder="Com'è andata? (facoltativo)" value={esito} onChange={(e) => setEsito(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") fatto(); }} />
              <button type="button" className="btn bc-fatto" onClick={fatto}><Check size={16} /> Conferma fatto</button>
              <button type="button" className="link" onClick={() => setChiudo(false)}>Annulla</button>
            </div>
          ) : (
            <>
              <button type="button" className="btn bc-fatto" onClick={() => setChiudo(true)}><Check size={16} /> Fatto</button>
              <button type="button" className="link" onClick={() => setApri(!apri)}><MessageSquare size={15} /> Rispondi</button>
              <button type="button" className="link" onClick={() => { setApri(true); setModifica(!modifica); }}>Modifica</button>
              {c.creato_da === io && <button type="button" className="link rosso" onClick={() => confirm("Annullare questo compito?") && aggiorna({ stato: "annullato" })}>Annulla compito</button>}
            </>
          )
        ) : (
          <>
            <button type="button" className="link" onClick={() => aggiorna({ stato: "aperto" })}><RotateCcw size={15} /> Riapri</button>
            <button type="button" className="link" onClick={() => setApri(!apri)}><MessageSquare size={15} /> Storia</button>
            {c.creato_da === io && <button type="button" className="link rosso" onClick={() => confirm("Eliminare questo compito dalla bacheca?") && aggiorna({ eliminato_il: new Date().toISOString() } as Partial<Compito>)}><Trash2 size={15} /> Elimina</button>}
          </>
        )}
      </div>
    </div>
  );
}

function toLocale(iso: string) {
  const d = new Date(iso); const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}

// ---------------------------------------------------------------- vista per persona (per controllare)

function PerPersona({ compiti, utenti, perChi, vistoDa, onApri }: {
  compiti: Compito[]; utenti: Utente[]; perChi: (c: Compito) => string[]; vistoDa: (c: Compito, u: string) => Visto | undefined; onApri: (id: number) => void;
}) {
  const settimana = Date.now() - 7 * 86400_000;
  return (
    <div className="bc-persone">
      {utenti.map((u) => {
        const suoi = compiti.filter((c) => perChi(c).includes(u.id));
        const aperti = suoi.filter((c) => c.stato === "aperto").sort((a, b) => PESO_PRIORITA[a.priorita] - PESO_PRIORITA[b.priorita]);
        const scaduti = aperti.filter((c) => c.scadenza && new Date(c.scadenza) < new Date()).length;
        const nonLetti = aperti.filter((c) => !vistoDa(c, u.id)).length;
        const fattiSett = compiti.filter((c) => c.stato === "fatto" && c.fatto_da === u.id && c.fatto_il && new Date(c.fatto_il).getTime() > settimana).length;
        return (
          <div key={u.id} className="bc-colonna">
            <div className="bc-col-testa">
              <span className="bc-avatar">{iniziali(u.nome)}</span><b>{u.nome}</b>
              <div className="bc-col-num">
                <span title="Da fare">{aperti.length} da fare</span>
                {scaduti > 0 && <span className="rosso">{scaduti} scaduti</span>}
                {nonLetti > 0 && <span className="giallo">{nonLetti} non letti</span>}
                <span className="verde" title="Fatti negli ultimi 7 giorni">{fattiSett} fatti in 7 gg</span>
              </div>
            </div>
            {aperti.map((c) => {
              const q = c.scadenza ? quando(c.scadenza) : null;
              return (
                <button key={c.id} type="button" className={`bc-mini pr-${c.priorita} ${q?.scaduto ? "scaduto" : ""}`} onClick={() => onApri(c.id)}>
                  <span className="bc-mini-tipo">{tipoDi(c.tipo).icona} {tipoDi(c.tipo).etichetta}</span>
                  <span>{c.testo}</span>
                  <span className="piccolo">{vistoDa(c, u.id) ? "👁 letto" : "non letto"}{q ? ` · ${q.testo}` : ""}</span>
                </button>
              );
            })}
            {!aperti.length && <p className="piccolo">Niente in sospeso 👍</p>}
          </div>
        );
      })}
    </div>
  );
}
