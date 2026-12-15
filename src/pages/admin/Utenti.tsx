import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft, BadgeEuro, Check, ChevronDown, Copy, Eraser, FileText, KeyRound, LayoutGrid, MessageCircle, Search, ShieldCheck,
  Sliders, Trash2, TrendingUp, UserCog, UserPlus, Wrench,
} from "lucide-react";
import { adminUtenti, AZIONI, supabase, type Azione, type Permesso, type Portata, type Profilo, type Sezione } from "../../supabase";
import { useAuth } from "../../auth";
import { COLORI_ICONE, ICONE } from "../../Layout";

// Utenti, permessi e tecnici (solo admin): elenco degli utenti a sinistra, scheda dell'utente a destra
// con tre linguette: Profilo, Cosa può fare (permessi per sezione, "quali vede"), Opzioni extra.

export const MANSIONI = ["Titolare", "Tecnico", "Commerciale", "Amministrativo", "Magazzino"];
type Livello = "V" | "VC" | "VCM" | "VCME" | "tutto";
const AZIONI_DI: Record<Livello, Azione[]> = {
  V: ["vedere"], VC: ["vedere", "creare"], VCM: ["vedere", "creare", "modificare"],
  VCME: ["vedere", "creare", "modificare", "esportare"], tutto: ["vedere", "creare", "modificare", "eliminare", "esportare"],
};
// Permessi tipici di ogni mansione (modelli da cui partire, poi modificabili)
const PERMESSI_TIPICI: Record<string, Record<string, Livello>> = {
  Tecnico: { home: "V", clienti: "VC", impianti: "VCM", rapporti: "VCM", agenda: "V", richieste: "V", materiali: "V" },
  Commerciale: { home: "V", clienti: "VCM", impianti: "V", rapporti: "V", agenda: "V", preventivi: "VCME", richieste: "VCM", materiali: "V" },
  Amministrativo: {
    home: "V", clienti: "VCME", fornitori: "VCME", tecnici: "VCM", impianti: "VCM", rapporti: "VCME", agenda: "V", preventivi: "VCME",
    richieste: "VCM", ddt_acquisto: "VCME", materiali: "VCME", scadenziario: "VCME", conti_clienti: "VCME", fgas: "VCME",
  },
  Magazzino: { home: "V", fornitori: "V", rapporti: "V", ddt_acquisto: "VCM", materiali: "VCME" },
  Titolare: Object.fromEntries(["home", "clienti", "fornitori", "tecnici", "impianti", "rapporti", "agenda", "preventivi", "richieste", "ddt_acquisto", "materiali", "scadenziario", "conti_clienti", "fgas"].map((k) => [k, "tutto" as Livello])),
};
// "Quali vede" proposto dai modelli
const PORTATE_TIPICHE: Record<string, Record<string, Portata>> = {
  Tecnico: { rapporti: "propri_clienti", ddt_acquisto: "propri", richieste: "propri" },
};
// Sezioni in cui si può scegliere "quali vede"
const PORTATE: Record<string, { valore: Portata; nome: string; spiega: string }[]> = {
  rapporti: [
    { valore: "tutti", nome: "Tutti i rapportini", spiega: "Vede i rapportini di tutti i tecnici" },
    { valore: "propri_clienti", nome: "I suoi + storico dei suoi clienti", spiega: "I suoi rapportini e, in sola lettura, quelli degli altri sui clienti per cui ha lavorato" },
    { valore: "propri", nome: "Solo i suoi", spiega: "Solo i rapportini fatti da lui (o in cui è il tecnico)" },
  ],
  ddt_acquisto: [
    { valore: "tutti", nome: "Tutti i DDT", spiega: "Vede i DDT di tutti" },
    { valore: "propri", nome: "Solo i suoi", spiega: "Solo i DDT caricati da lui o intestati a lui" },
  ],
  richieste: [
    { valore: "tutti", nome: "Tutte le richieste", spiega: "Vede le richieste di tutti" },
    { valore: "propri", nome: "Le sue + da assegnare", spiega: "Le richieste assegnate a lui e quelle ancora libere da prendere in carico" },
  ],
};
const AZIONI_EXTRA: { a: Azione; nome: string }[] = [
  { a: "creare", nome: "Crea" }, { a: "modificare", nome: "Modifica" }, { a: "eliminare", nome: "Elimina" }, { a: "esportare", nome: "Esporta" },
];

// Parole di un nome in ordine (per abbinare "Michael Gronchi" a "Gronchi Michael")
const paroleNome = (t: unknown) => String(t ?? "").toLowerCase().split(/[^a-zà-ú]+/).filter((w) => w.length >= 2).sort().join(" ");
const iniziali = (u: Profilo) => (u.nome || u.email).replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
type Tecnico = { id: number; nome: string; utente_id: string | null };
const vuoto = (utente_id: string, sezione: string): Permesso =>
  ({ utente_id, sezione, vedere: false, creare: false, modificare: false, eliminare: false, esportare: false, portata: "tutti" });
const daModello = (utente_id: string, sezioni: Sezione[], mansione: string): Record<string, Permesso> =>
  Object.fromEntries(sezioni.map((s) => {
    const consentite = AZIONI_DI[PERMESSI_TIPICI[mansione]?.[s.chiave]] ?? [];
    return [s.chiave, { ...vuoto(utente_id, s.chiave), ...Object.fromEntries(AZIONI.map((a) => [a, consentite.includes(a)])), portata: PORTATE_TIPICHE[mansione]?.[s.chiave] ?? "tutti" }];
  }));
async function salvaPermessi(righe: Permesso[]) {
  let { error } = await supabase.from("permessi").upsert(righe);
  // Senza lo script 0086 la colonna "quali vede" non c'è: si salvano le azioni e si avvisa
  if (error && /portata/.test(error.message)) {
    const senza = righe.map(({ portata: _p, ...r }) => r);
    ({ error } = await supabase.from("permessi").upsert(senza));
    if (!error && righe.some((r) => r.portata && r.portata !== "tutti"))
      throw new Error("permessi salvati, ma per \"Quali vede\" esegui su Supabase lo script 0086_permessi_portata.sql");
  }
  if (error) throw error;
}

export default function Utenti() {
  const { profilo: io, sezioni } = useAuth();
  const [utenti, setUtenti] = useState<Profilo[]>([]);
  const [tecnici, setTecnici] = useState<Tecnico[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [cerca, setCerca] = useState("");
  const [nuovo, setNuovo] = useState(false);
  const [messaggio, setMessaggio] = useState("");

  const carica = useCallback(async () => {
    const [{ data }, { data: tec }] = await Promise.all([
      supabase.from("profili").select("*").order("nome"),
      supabase.from("tecnici").select("id, nome, utente_id").is("eliminato_il", null).order("nome"),
    ]);
    setTecnici(tec ?? []);
    setUtenti(data ?? []);
  }, []);
  useEffect(() => { carica(); }, [carica]);
  useEffect(() => { if (!selId && utenti.length && window.innerWidth > 900) setSelId(utenti[0].id); }, [utenti, selId]);

  const esegui = async (fn: () => Promise<unknown>, ok: string) => {
    setMessaggio("");
    try { await fn(); setMessaggio(ok); await carica(); return true; }
    catch (e) { setMessaggio("Errore: " + (e as Error).message); return false; }
  };

  const visibili = utenti.filter((u) => !cerca.trim() || `${u.nome} ${u.email} ${u.mansione ?? ""}`.toLowerCase().includes(cerca.trim().toLowerCase()));
  const sel = utenti.find((u) => u.id === selId) ?? null;

  return (
    <div className={`pu${sel ? " pu-aperto" : ""}`}>
      <div className="barra-titolo">
        <h2>Utenti, permessi e tecnici</h2>
        <button className="primario pu-nuovo" onClick={() => setNuovo(true)}><UserPlus size={16} /> Nuovo utente</button>
      </div>
      {messaggio && <p className={`pu-messaggio ${messaggio.startsWith("Errore") ? "errore" : "ok"}`} onClick={() => setMessaggio("")}>{messaggio}</p>}

      <div className="pu-corpo">
        <aside className="pu-elenco">
          <label className="pu-cerca"><Search size={15} /><input value={cerca} onChange={(e) => setCerca(e.target.value)} placeholder="Cerca utente…" /></label>
          {visibili.map((u) => {
            const t = tecnici.find((x) => x.utente_id === u.id);
            return (
              <button key={u.id} type="button" className={`pu-carta${u.id === selId ? " scelta" : ""}${u.attivo ? "" : " spento"}`} onClick={() => setSelId(u.id)}>
                <span className={`pu-avatar${u.ruolo === "admin" ? " admin" : ""}`}>{iniziali(u)}</span>
                <span className="pu-carta-testo">
                  <b>{u.nome || u.email}</b>
                  <span>{u.email}</span>
                  <span className="pu-etichette">
                    {u.ruolo === "admin" ? <i className="pu-et admin">Admin</i> : <i className="pu-et">{u.mansione || "Standard"}</i>}
                    {t && <i className="pu-et tecnico"><Wrench size={10} /> {t.nome}</i>}
                    {!u.attivo && <i className="pu-et spento">Disattivato</i>}
                  </span>
                </span>
              </button>
            );
          })}
          {!visibili.length && <p className="piccolo">Nessun utente.</p>}
        </aside>

        <section className="pu-dettaglio">
          {sel ? <SchedaUtente key={sel.id} utente={sel} io={io} sezioni={sezioni} utenti={utenti} tecnici={tecnici} esegui={esegui}
            onIndietro={() => setSelId(null)} />
            : <div className="pu-vuoto"><UserCog size={40} /><p>Scegli un utente dall'elenco</p></div>}
        </section>
      </div>

      {nuovo && <NuovoUtente sezioni={sezioni} tecnici={tecnici} onChiudi={() => setNuovo(false)}
        onCreato={(avvisi, id) => { setNuovo(false); setMessaggio(avvisi.length ? "Errore: utente creato, ma " + avvisi.join("; ") : "Utente creato"); carica().then(() => id && setSelId(id)); }} />}
    </div>
  );
}

type Esegui = (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;

function SchedaUtente({ utente: u, io, sezioni, utenti, tecnici, esegui, onIndietro }: {
  utente: Profilo; io: Profilo | null; sezioni: Sezione[]; utenti: Profilo[]; tecnici: Tecnico[]; esegui: Esegui; onIndietro: () => void;
}) {
  const [linguetta, setLinguetta] = useState<"profilo" | "permessi" | "extra">(u.ruolo === "standard" ? "permessi" : "profilo");
  const [modifica, setModifica] = useState(false);
  const tecnico = tecnici.find((x) => x.utente_id === u.id);
  const io_stesso = u.id === io?.id;

  const aggiorna = (campi: Partial<Profilo>, ok = "Utente aggiornato") => esegui(async () => {
    const { error } = await supabase.from("profili").update(campi).eq("id", u.id);
    if (error) throw new Error(/guadagno/.test(error.message) ? "per questa opzione esegui su Supabase lo script 0086_permessi_portata.sql" : error.message);
  }, ok);

  // "Fa interventi": collega l'utente al tecnico con lo stesso nome, oppure crea il tecnico; togliendo la spunta lo scollega
  const impostaTecnico = (attivo: boolean) => esegui(async () => {
    if (!attivo) {
      const { error } = await supabase.from("tecnici").update({ utente_id: null }).eq("utente_id", u.id);
      if (error) throw error;
      return;
    }
    const nome = u.nome || u.email;
    const libero = tecnici.find((t) => !t.utente_id && paroleNome(t.nome) === paroleNome(nome));
    if (libero) {
      const { error } = await supabase.from("tecnici").update({ utente_id: u.id }).eq("id", libero.id);
      if (error) throw error;
      return;
    }
    const scelto = prompt(`Nome del tecnico per ${u.email} (come comparirà nei rapportini e in agenda):`, nome);
    if (!scelto?.trim()) return;
    const esistente = tecnici.find((t) => !t.utente_id && paroleNome(t.nome) === paroleNome(scelto));
    const { error } = esistente
      ? await supabase.from("tecnici").update({ utente_id: u.id }).eq("id", esistente.id)
      : await supabase.from("tecnici").insert({ nome: scelto.trim(), utente_id: u.id });
    if (error) throw error;
  }, attivo ? "Utente collegato come tecnico" : "Utente non più tecnico (lo storico dei suoi rapportini resta)");

  const impostaMansione = (mansione: string) => esegui(async () => {
    const { error } = await supabase.from("profili").update({ mansione: mansione || null }).eq("id", u.id);
    if (error) throw error;
    if (u.ruolo === "standard" && PERMESSI_TIPICI[mansione] && confirm(`Applicare a ${u.nome || u.email} i permessi tipici di "${mansione}"?\n\nPotrai modificarli dopo in "Cosa può fare".`))
      await salvaPermessi(Object.values(daModello(u.id, sezioni, mansione)));
  }, "Mansione salvata");

  return (
    <div className="pu-scheda">
      <div className="pu-testa">
        <button type="button" className="pu-indietro" onClick={onIndietro} title="Torna all'elenco"><ArrowLeft size={18} /></button>
        <span className={`pu-avatar grande${u.ruolo === "admin" ? " admin" : ""}`}>{iniziali(u)}</span>
        <div className="pu-testa-testo">
          <h3>{u.nome || u.email}</h3>
          <span>{u.email}</span>
        </div>
        <span className="pu-etichette">
          {u.ruolo === "admin" ? <i className="pu-et admin"><ShieldCheck size={11} /> Admin</i> : <i className="pu-et">{u.mansione || "Standard"}</i>}
          {tecnico && <i className="pu-et tecnico"><Wrench size={11} /> Tecnico {tecnico.nome}</i>}
          {!u.attivo && <i className="pu-et spento">Disattivato</i>}
        </span>
      </div>

      <div className="pu-linguette">
        <button type="button" className={linguetta === "permessi" ? "attiva" : ""} onClick={() => setLinguetta("permessi")}><LayoutGrid size={15} /> Cosa può fare</button>
        <button type="button" className={linguetta === "extra" ? "attiva" : ""} onClick={() => setLinguetta("extra")}><Sliders size={15} /> Opzioni extra</button>
        <button type="button" className={linguetta === "profilo" ? "attiva" : ""} onClick={() => setLinguetta("profilo")}><UserCog size={15} /> Profilo e accesso</button>
      </div>

      {linguetta === "permessi" && (u.ruolo === "admin"
        ? <div className="pu-info"><ShieldCheck size={22} /><div><b>Gli amministratori possono fare tutto</b><p>Vedono, creano, modificano ed eliminano in tutte le sezioni. Per scegliere i permessi uno per uno, in "Profilo e accesso" imposta il ruolo <b>Standard</b>.</p></div></div>
        : <PermessiUtente utente={u} sezioni={sezioni} utenti={utenti} esegui={esegui} />)}

      {linguetta === "extra" && (
        <div className="pu-extra">
          <Opzione icona={<MessageCircle size={20} />} titolo="Scrive su WhatsApp" spiega="Pulsanti per scrivere su WhatsApp a clienti e fornitori"
            valore={u.ruolo === "admin" || !!u.whatsapp} bloccato={u.ruolo === "admin"} onCambia={(v) => aggiorna({ whatsapp: v })} />
          <Opzione icona={<BadgeEuro size={20} />} titolo="Vede totali e importi" spiega="Totali dei documenti, imponibili, importi, tariffe e ricarichi (i prezzi dei materiali li vedono tutti)"
            valore={u.ruolo === "admin" || !!u.prezzi} bloccato={u.ruolo === "admin"} onCambia={(v) => aggiorna({ prezzi: v })} />
          <div className={`pu-opzione${u.ruolo === "admin" ? " bloccata" : ""}`}>
            <span className="pu-opzione-icona"><TrendingUp size={20} /></span>
            <div className="pu-opzione-testo">
              <b>Vede guadagno nei rapportini</b>
              <span>"Considera totale preventivo", totale effettivo e guadagno sui rapportini con riferimento preventivo</span>
            </div>
            <div className="pu-scelta3">
              {u.ruolo === "admin" ? <span className="pu-sempre">Sempre</span> : ([[null, "Da mansione"], [true, "Sì"], [false, "No"]] as const).map(([v, nome]) => (
                <button key={String(v)} type="button" className={(u.guadagno ?? null) === v ? "attiva" : ""} onClick={() => aggiorna({ guadagno: v })}
                  title={v === null ? "Sì per Titolare e Amministrativo, no per le altre mansioni" : undefined}>{nome}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      {linguetta === "profilo" && (
        <div className="pu-profilo">
          <div className="pu-riquadro">
            <div className="pu-riquadro-titolo">Dati di accesso <button type="button" className="btn grigio piccolo-btn" onClick={() => setModifica(true)}>Modifica nome o email</button></div>
            <div className="pu-dato"><span>Nome</span><b>{u.nome || "—"}</b></div>
            <div className="pu-dato"><span>Email</span><b>{u.email}</b></div>
          </div>
          <div className="pu-riquadro">
            <div className="pu-riquadro-titolo">Ruolo</div>
            <div className="pu-ruoli">
              {([["standard", "Standard", "Fa solo quello che scegli in \"Cosa può fare\""], ["admin", "Admin", "Può fare tutto, anche gestire gli utenti"]] as const).map(([r, nome, spiega]) => (
                <button key={r} type="button" disabled={io_stesso} className={u.ruolo === r ? "attiva" : ""}
                  onClick={() => u.ruolo !== r && (r === "standard" || confirm(`Rendere ${u.nome || u.email} amministratore? Potrà fare tutto, anche gestire gli utenti.`)) && aggiorna({ ruolo: r })}>
                  <b>{u.ruolo === r && <Check size={14} />} {nome}</b><span>{spiega}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="pu-riquadro pu-due">
            <label>Mansione
              <select value={u.mansione ?? ""} onChange={(e) => impostaMansione(e.target.value)}>
                <option value="">—</option>
                {MANSIONI.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <Opzione icona={<Wrench size={18} />} titolo={tecnico ? `Fa interventi: ${tecnico.nome}` : "Fa interventi (tecnico)"}
              spiega="Compare nei rapportini e in agenda, prende in carico le richieste, riceve le notifiche" valore={!!tecnico} onCambia={impostaTecnico} />
            <Opzione icona={<ShieldCheck size={18} />} titolo={u.attivo ? "Account attivo" : "Account disattivato"}
              spiega="Disattivato non può più entrare (i suoi documenti restano)" valore={u.attivo} bloccato={io_stesso} onCambia={(v) => aggiorna({ attivo: v })} />
          </div>
          <div className="pu-riquadro">
            <div className="pu-riquadro-titolo">Sicurezza</div>
            <div className="pu-azioni">
              <button type="button" className="btn grigio" onClick={() => {
                const pw = prompt(`Nuova password per ${u.email} (minimo 10 caratteri):`);
                if (pw) esegui(() => adminUtenti("password", { id: u.id, password: pw }), "Password reimpostata");
              }}><KeyRound size={15} /> Nuova password</button>
              <button type="button" className="btn grigio" onClick={() => confirm(`Reimpostare la verifica in due passaggi di ${u.email}? Al prossimo accesso dovrà configurarla di nuovo.`)
                && esegui(() => adminUtenti("reset2fa", { id: u.id }), "Verifica in due passaggi reimpostata")}><ShieldCheck size={15} /> Reimposta 2FA</button>
              {!io_stesso && <button type="button" className="btn rosso" onClick={() => confirm(`Eliminare definitivamente ${u.email}?`)
                && esegui(() => adminUtenti("elimina", { id: u.id }), "Utente eliminato").then((ok) => ok && onIndietro())}><Trash2 size={15} /> Elimina utente</button>}
            </div>
          </div>
        </div>
      )}
      {modifica && <ModificaUtente utente={u} onChiudi={() => setModifica(false)} onSalvato={(m) => { setModifica(false); esegui(async () => undefined, m); }} />}
    </div>
  );
}

function Opzione({ icona, titolo, spiega, valore, bloccato, onCambia }: {
  icona: React.ReactNode; titolo: string; spiega: string; valore: boolean; bloccato?: boolean; onCambia: (v: boolean) => void;
}) {
  return (
    <label className={`pu-opzione${bloccato ? " bloccata" : ""}`}>
      <span className="pu-opzione-icona">{icona}</span>
      <span className="pu-opzione-testo"><b>{titolo}</b><span>{spiega}</span></span>
      <span className="pu-interruttore">
        <input type="checkbox" checked={valore} disabled={bloccato} onChange={(e) => onCambia(e.target.checked)} />
        <i />
      </span>
    </label>
  );
}

function PermessiUtente({ utente, sezioni, utenti, esegui }: { utente: Profilo; sezioni: Sezione[]; utenti: Profilo[]; esegui: Esegui }) {
  const [salvati, setSalvati] = useState<Record<string, Permesso> | null>(null);
  const [permessi, setPermessi] = useState<Record<string, Permesso>>({});
  const [aperte, setAperte] = useState<Set<string>>(new Set());
  const [salvo, setSalvo] = useState(false);

  const leggi = useCallback(async (id: string) => {
    const { data } = await supabase.from("permessi").select("*").eq("utente_id", id);
    return Object.fromEntries(sezioni.map((s) => {
      const p = (data ?? []).find((x) => x.sezione === s.chiave) as Permesso | undefined;
      return [s.chiave, { ...vuoto(utente.id, s.chiave), ...(p ?? {}), utente_id: utente.id, portata: p?.portata ?? "tutti" }];
    })) as Record<string, Permesso>;
  }, [sezioni, utente.id]);
  useEffect(() => { leggi(utente.id).then((m) => { setSalvati(m); setPermessi(m); }); }, [leggi, utente.id]);

  const modificato = !!salvati && JSON.stringify(salvati) !== JSON.stringify(permessi);
  const cambia = (sezione: string, campi: Partial<Permesso>) => setPermessi((p) => {
    const r = { ...p[sezione], ...campi };
    // Senza "vede" nessun'altra azione; ogni altra azione comprende "vede"
    if (campi.vedere === false) AZIONI.forEach((a) => (r[a] = false));
    if (AZIONI.some((a) => a !== "vedere" && campi[a])) r.vedere = true;
    return { ...p, [sezione]: r };
  });
  const livelloGruppo = (chiavi: string[], livello: "nessuno" | "vede" | "tutto") => setPermessi((p) => {
    const n = { ...p };
    for (const k of chiavi) n[k] = { ...n[k], vedere: livello !== "nessuno", creare: livello === "tutto", modificare: livello === "tutto", eliminare: livello === "tutto", esportare: livello === "tutto" };
    return n;
  });

  const gruppi = useMemo(() => {
    const g: { nome: string; sezioni: Sezione[] }[] = [];
    for (const s of sezioni) {
      const nome = s.gruppo || "ALTRO";
      (g.find((x) => x.nome === nome) ?? g[g.push({ nome, sezioni: [] }) - 1]).sezioni.push(s);
    }
    return g;
  }, [sezioni]);

  // Riepilogo in parole
  const riepilogo = useMemo(() => {
    const nomi = (f: (p: Permesso) => boolean, conPortata = false) => sezioni.filter((s) => permessi[s.chiave] && f(permessi[s.chiave])).map((s) => {
      const p = permessi[s.chiave];
      const q = PORTATE[s.chiave]?.find((x) => x.valore === p.portata);
      return conPortata && q && p.portata !== "tutti" ? `${s.etichetta} (${q.nome.toLowerCase()})` : s.etichetta;
    });
    return { vede: nomi((p) => p.vedere, true), crea: nomi((p) => p.creare), modifica: nomi((p) => p.modificare), elimina: nomi((p) => p.eliminare) };
  }, [permessi, sezioni]);

  const salva = async () => {
    setSalvo(true);
    const ok = await esegui(async () => {
      await salvaPermessi(Object.values(permessi));
      await supabase.from("registro").insert({ utente_id: (await supabase.auth.getUser()).data.user?.id, azione: "permessi_modificati", dettagli: { utente: utente.email } });
    }, `Permessi di ${utente.nome || utente.email} salvati`);
    if (ok) setSalvati(permessi);
    setSalvo(false);
  };

  if (!salvati) return <p className="vuoto-linguetta">Caricamento…</p>;
  const altri = utenti.filter((x) => x.id !== utente.id && x.ruolo === "standard");
  return (
    <div className="pu-permessi">
      <div className="pu-strumenti">
        <span className="pu-strumenti-titolo">Parti da un modello:</span>
        {Object.keys(PERMESSI_TIPICI).map((m) => (
          <button key={m} type="button" className="pu-chip" onClick={() => setPermessi(daModello(utente.id, sezioni, m))} title={`Permessi tipici di "${m}" (poi li puoi cambiare)`}>{m}</button>
        ))}
        <span className="pu-sep" />
        {!!altri.length && (
          <label className="pu-copia"><Copy size={14} />
            <select value="" onChange={async (e) => {
              if (!e.target.value) return;
              const m = await leggi(e.target.value);
              setPermessi(m);
            }}>
              <option value="">Copia da…</option>
              {altri.map((x) => <option key={x.id} value={x.id}>{x.nome || x.email}</option>)}
            </select>
          </label>
        )}
        <button type="button" className="pu-chip pu-chip-grigio" onClick={() => setPermessi(Object.fromEntries(sezioni.map((s) => [s.chiave, vuoto(utente.id, s.chiave)])))}><Eraser size={13} /> Togli tutto</button>
      </div>

      <div className="pu-riepilogo">
        <div><b>Vede</b>{riepilogo.vede.length ? riepilogo.vede.join(", ") : <i>niente: non vede nessuna sezione</i>}</div>
        {!!riepilogo.crea.length && <div><b>Crea</b>{riepilogo.crea.join(", ")}</div>}
        {!!riepilogo.modifica.length && <div><b>Modifica</b>{riepilogo.modifica.join(", ")}</div>}
        {!!riepilogo.elimina.length && <div><b>Elimina</b>{riepilogo.elimina.join(", ")}</div>}
      </div>

      {gruppi.map((g) => (
        <div key={g.nome} className="pu-gruppo">
          <div className="pu-gruppo-titolo">
            <span>{g.nome}</span>
            <span className="pu-gruppo-rapido">Tutto il gruppo:
              <button type="button" onClick={() => livelloGruppo(g.sezioni.map((s) => s.chiave), "nessuno")}>Nessun accesso</button>
              <button type="button" onClick={() => livelloGruppo(g.sezioni.map((s) => s.chiave), "vede")}>Solo vedere</button>
              <button type="button" onClick={() => livelloGruppo(g.sezioni.map((s) => s.chiave), "tutto")}>Tutto</button>
            </span>
          </div>
          {g.sezioni.map((s) => {
            const p = permessi[s.chiave];
            if (!p) return null;
            const Icona = ICONE[s.chiave] ?? FileText;
            const portate = PORTATE[s.chiave];
            const aperta = aperte.has(s.chiave);
            const cambiata = JSON.stringify(p) !== JSON.stringify(salvati[s.chiave]);
            return (
              <div key={s.chiave} className={`pu-sezione${p.vedere ? " accesa" : ""}${cambiata ? " cambiata" : ""}`}>
                <label className="pu-sezione-nome">
                  <span className="pu-interruttore"><input type="checkbox" checked={p.vedere} onChange={(e) => cambia(s.chiave, { vedere: e.target.checked })} /><i /></span>
                  <span className="pu-sezione-icona" style={{ "--colore-icona": COLORI_ICONE[s.chiave] ?? "#cfd8dc" } as React.CSSProperties}><Icona size={15} /></span>
                  <b>{s.etichetta}</b>
                </label>
                <div className="pu-azioni-sezione">
                  {AZIONI_EXTRA.map(({ a, nome }) => (
                    <button key={a} type="button" className={`pu-azione${p[a] ? " si" : ""}${a === "eliminare" ? " rischio" : ""}`} aria-pressed={p[a]}
                      onClick={() => cambia(s.chiave, { [a]: !p[a] })}>{p[a] && <Check size={12} />}{nome}</button>
                  ))}
                  {portate && p.vedere && (
                    <button type="button" className={`pu-portata${p.portata !== "tutti" ? " ristretta" : ""}`} onClick={() => setAperte((x) => { const n = new Set(x); if (n.has(s.chiave)) n.delete(s.chiave); else n.add(s.chiave); return n; })}>
                      {portate.find((x) => x.valore === p.portata)?.nome ?? "Tutti"} <ChevronDown size={13} />
                    </button>
                  )}
                </div>
                {portate && p.vedere && aperta && (
                  <div className="pu-scelta-portata">
                    <span className="piccolo">Quali {s.chiave === "richieste" ? "richieste" : s.chiave === "rapporti" ? "rapportini" : "DDT"} vede:</span>
                    {portate.map((q) => (
                      <label key={q.valore} className={`pu-portata-voce${p.portata === q.valore ? " scelta" : ""}`}>
                        <input type="radio" name={`portata-${s.chiave}`} checked={p.portata === q.valore} onChange={() => cambia(s.chiave, { portata: q.valore })} />
                        <span><b>{q.nome}</b><span>{q.spiega}</span></span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}

      <div className={`pu-salva${modificato ? " visibile" : ""}`}>
        <span>Ci sono modifiche non salvate</span>
        <button type="button" className="btn grigio" disabled={salvo} onClick={() => setPermessi(salvati)}>Annulla</button>
        <button type="button" className="btn verde" disabled={salvo} onClick={salva}>{salvo ? "Salvo…" : "Salva permessi"}</button>
      </div>
    </div>
  );
}

function NuovoUtente({ sezioni, tecnici, onChiudi, onCreato }: {
  sezioni: Sezione[]; tecnici: Tecnico[]; onChiudi: () => void; onCreato: (avvisi: string[], id?: string) => void;
}) {
  const [dati, setDati] = useState({ nome: "", email: "", password: "", ruolo: "standard" });
  const [mansione, setMansione] = useState("");
  const [faInterventi, setFaInterventi] = useState(false);
  const [errore, setErrore] = useState("");
  const [inCorso, setInCorso] = useState(false);

  const invia = async (e: FormEvent) => {
    e.preventDefault();
    setInCorso(true); setErrore("");
    try {
      const creato = await adminUtenti("crea", dati) as { id?: string } | null;
      // Utente creato: i passaggi successivi vanno avanti anche se uno non riesce (gli avvisi compaiono sopra)
      const avvisi: string[] = [];
      const id = creato?.id;
      if (id && mansione) {
        const { error } = await supabase.from("profili").update({ mansione }).eq("id", id);
        if (error) avvisi.push(`la mansione non è stata salvata (${error.message})`);
        if (dati.ruolo === "standard" && PERMESSI_TIPICI[mansione]) {
          try { await salvaPermessi(Object.values(daModello(id, sezioni, mansione))); }
          catch (e2) { avvisi.push(`i permessi: ${(e2 as Error).message}`); }
        }
      }
      if (id && faInterventi) {
        const libero = tecnici.find((t) => !t.utente_id && paroleNome(t.nome) === paroleNome(dati.nome));
        const { error } = libero
          ? await supabase.from("tecnici").update({ utente_id: id }).eq("id", libero.id)
          : await supabase.from("tecnici").insert({ nome: dati.nome.trim(), utente_id: id });
        if (error) avvisi.push(`non è stato collegato come tecnico (${error.message})`);
      }
      onCreato(avvisi, id);
    } catch (err) {
      setErrore((err as Error).message);
    }
    setInCorso(false);
  };
  const campo = (k: keyof typeof dati) => ({ value: dati[k], onChange: (e: { target: { value: string } }) => setDati({ ...dati, [k]: e.target.value }) });

  return (
    <div className="velo" onMouseDown={() => !inCorso && onChiudi()}>
      <form className="finestra pu-finestra" onSubmit={invia} onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">Nuovo utente<button type="button" className="chiudi" onClick={onChiudi}>×</button></div>
        <div className="finestra-corpo pu-form">
          <label>Nome e cognome<input {...campo("nome")} required autoFocus /></label>
          <label>Email<input type="email" {...campo("email")} required /></label>
          <label>Password iniziale (minimo 10 caratteri)<input type="text" minLength={10} {...campo("password")} required /></label>
          <label>Ruolo
            <select {...campo("ruolo")}>
              <option value="standard">Standard: fa solo quello che scegli</option>
              <option value="admin">Admin: può fare tutto</option>
            </select>
          </label>
          <label>Mansione
            <select value={mansione} onChange={(e) => { setMansione(e.target.value); if (e.target.value === "Tecnico") setFaInterventi(true); }}>
              <option value="">—</option>
              {MANSIONI.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="interruttore"><input type="checkbox" checked={faInterventi} onChange={(e) => setFaInterventi(e.target.checked)} /> Fa interventi (tecnico)</label>
          {dati.ruolo === "standard" && mansione && PERMESSI_TIPICI[mansione] && <p className="piccolo">Partirà con i permessi tipici di "{mansione}": dopo li puoi cambiare in "Cosa può fare".</p>}
          <p className="piccolo">Al primo accesso l'utente dovrà attivare la verifica in due passaggi.</p>
          {errore && <p className="errore">{errore}</p>}
        </div>
        <div className="finestra-piede">
          <span style={{ flex: 1 }} />
          <button type="button" className="btn grigio" onClick={onChiudi}>Annulla</button>
          <button className="btn verde" disabled={inCorso}>{inCorso ? "Creo…" : "Crea utente"}</button>
        </div>
      </form>
    </div>
  );
}

// Modifica di nome ed email di accesso (l'email passa dalla funzione server, che aggiorna anche l'accesso)
function ModificaUtente({ utente, onChiudi, onSalvato }: { utente: Profilo; onChiudi: () => void; onSalvato: (messaggio: string) => void }) {
  const [nome, setNome] = useState(utente.nome ?? "");
  const [email, setEmail] = useState(utente.email);
  const [errore, setErrore] = useState("");
  const [inCorso, setInCorso] = useState(false);

  const salva = async (e: FormEvent) => {
    e.preventDefault();
    setErrore("");
    setInCorso(true);
    try {
      if (email.trim().toLowerCase() !== utente.email.toLowerCase()) {
        await adminUtenti("modifica", { id: utente.id, email: email.trim(), nome: nome.trim() });
      } else {
        const { error } = await supabase.from("profili").update({ nome: nome.trim() || null }).eq("id", utente.id);
        if (error) throw error;
      }
      onSalvato("Utente modificato");
    } catch (err) {
      const m = (err as Error).message;
      setErrore(/azione|sconosciut|non riconosciut|400/i.test(m) ? `Per cambiare l'email va ripubblicata la funzione "admin-utenti" su Supabase (${m})` : m);
    }
    setInCorso(false);
  };

  return (
    <div className="velo" onMouseDown={() => !inCorso && onChiudi()}>
      <form className="finestra pu-finestra" onSubmit={salva} onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">Modifica utente<button type="button" className="chiudi" onClick={onChiudi}>×</button></div>
        <div className="finestra-corpo pu-form">
          <label>Nome<input value={nome} onChange={(e) => setNome(e.target.value)} required /></label>
          <label>Email di accesso<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <p className="piccolo">Cambiando l'email, l'utente entrerà con quella nuova (password e verifica in due passaggi restano le stesse).</p>
          {errore && <p className="errore">{errore}</p>}
        </div>
        <div className="finestra-piede">
          <span style={{ flex: 1 }} />
          <button type="button" className="btn grigio" onClick={onChiudi}>Annulla</button>
          <button className="btn verde" disabled={inCorso}>{inCorso ? "Salvo…" : "Salva"}</button>
        </div>
      </form>
    </div>
  );
}
