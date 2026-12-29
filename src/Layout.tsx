import PromemoriaCompiti from "./components/PromemoriaCompiti";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Banknote, Wallet, CalendarDays, CircleHelp, CirclePlus, ClipboardCheck, ClipboardList, Database, FileText,
  LogOut, Menu, MessageCircle, Monitor, Paperclip, PieChart, Puzzle, RefreshCw, Rocket, ScrollText,
  Search, Settings, Smartphone, Star, Type, User, UserRound, Users, Wrench, X, type LucideIcon,
  ChevronDown, MapPin, PackageSearch, PanelLeftClose, PanelLeftOpen, Plus, Snowflake, Zap,
  FileStack, FolderOpen, ArrowLeftRight, Sparkles, ListTodo, ShieldCheck, Euro,
} from "lucide-react";
import TavolozzaComandi, { type Comando } from "./components/TavolozzaComandi";
import { ARCHIVI } from "./archivi";
import { supabase } from "./supabase";
import FinestraAspetto from "./components/FinestraAspetto";
import { useAuth } from "./auth";
import UscitaBackup from "./components/UscitaBackup";
import PulsanteVoce from "./components/PulsanteVoce";
import { controllaConti, ricollegaNotifiche } from "./notifiche";
import { importaDdtInArrivo } from "./ddtAutomatici";
import { EVENTO_PROGETTI, EVENTO_VISTI, smistaProgetti } from "./progettiClienti";
import { EVENTO_BOZZA, leggiBozza } from "./bozzaPreventivo";
import { useIndietroChiude } from "./telefono";
import NuovaVersione from "./components/NuovaVersione";

// Icone delle voci di menu, come nel programma originale
export const ICONE: Record<string, LucideIcon> = {
  home: Monitor,
  start_tecnici: Star,
  clienti: User,
  fornitori: UserRound,
  tecnici: User,
  impianti: Paperclip,
  rapporti: FileText,
  agenda: CalendarDays,
  preventivi: ClipboardList,
  richieste: Smartphone,
  ddt_acquisto: ClipboardCheck,
  materiali: Wrench,
  scadenziario: Banknote,
  conti_clienti: Banknote,
  confronta_preventivi: ArrowLeftRight,
  consulente: Sparkles,
  controlli: ShieldCheck,
  bacheca: ListTodo,
  spese_aziendali: Wallet,
  preventivi_fornitori: FileStack,
  progetti_documenti: FolderOpen,
  fgas: Snowflake,
};

// Colore dell'icona di ogni voce del menu (anche le voci di Amministrazione)
export const COLORI_ICONE: Record<string, string> = {
  home: "#4fc3f7", start_tecnici: "#ffd54f",
  clienti: "#81c784", fornitori: "#ffb74d", tecnici: "#64b5f6", impianti: "#ce93d8",
  rapporti: "#4dd0e1", agenda: "#f48fb1", preventivi: "#aed581", richieste: "#ff8a65",
  ddt_acquisto: "#b39ddb", materiali: "#ffca28",
  scadenziario: "#4db6ac", conti_clienti: "#ef9a9a", confronta_preventivi: "#b39ddb", consulente: "#ffd54f", controlli: "#81c784", bacheca: "#ff8a65", spese_aziendali: "#ffb74d", fgas: "#80deea",
  preventivi_fornitori: "#ffab91", progetti_documenti: "#9fa8da",
  "admin/utenti": "#90caf9", "admin/materiali-tecnici": "#ffb300", "admin/chiamata": "#ef5350", "admin/tariffe": "#a5d6a7",
  "admin/impianti-tipo": "#fff176", "admin/registro": "#bcaaa4",
};

// Iniziali per l'avatar (es. "Michael Gronchi" → "MG")
const iniziali = (nome: string) => nome.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export function Logo() {
  return (
    <span className="logo">
      GESTION<span className="arancio">ALE</span>
    </span>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { profilo, sezioni, puo, esci } = useAuth();
  const naviga = useNavigate();
  const inHome = useLocation().pathname === "/";
  const admin = profilo?.ruolo === "admin";
  // Gruppi del menu chiusi e menu ridotto a icone (PC): ricordati su questo dispositivo
  const [chiusi, setChiusiStato] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem("menu-gruppi-chiusi") ?? "{}"); } catch { return {}; }
  });
  const setChiusi = (v: Record<string, boolean>) => {
    setChiusiStato(v);
    try { localStorage.setItem("menu-gruppi-chiusi", JSON.stringify(v)); } catch { /* non salvato */ }
  };
  const [stretto, setStrettoStato] = useState(() => { try { return localStorage.getItem("menu-stretto") === "1"; } catch { return false; } });
  const setStretto = (v: boolean) => {
    setStrettoStato(v);
    try { localStorage.setItem("menu-stretto", v ? "1" : "0"); } catch { /* non salvato */ }
  };
  // "Vai a…" (Ctrl+K)
  const [tavolozza, setTavolozza] = useState(false);
  useEffect(() => {
    const tasto = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setTavolozza((v) => !v); }
    };
    window.addEventListener("keydown", tasto);
    return () => window.removeEventListener("keydown", tasto);
  }, []);
  // Richieste di intervento ancora aperte: contatore accanto alla voce del menu
  const [richiesteAperte, setRichiesteAperte] = useState(0);
  const percorsoAttuale = useLocation().pathname;
  // Preventivo guidato lasciato aperto: un pulsante per riprenderlo da qualsiasi sezione
  const [bozza, setBozza] = useState(() => leggiBozza());
  useEffect(() => {
    setBozza(leggiBozza());
    const agg = () => setBozza(leggiBozza());
    window.addEventListener(EVENTO_BOZZA, agg);
    return () => window.removeEventListener(EVENTO_BOZZA, agg);
  }, [percorsoAttuale]);
  // Colore della sezione aperta (lo stesso della sua icona nel menu): colora la barra in alto della pagina
  const chiaveSezione = percorsoAttuale === "/" ? "home" : percorsoAttuale.startsWith("/s/") ? percorsoAttuale.slice(3).split("/")[0]
    : percorsoAttuale.startsWith("/admin/") ? percorsoAttuale.slice(1) : ["/preventivo-guidato", "/preventivo-impaginato"].includes(percorsoAttuale) ? "preventivi" : "";
  const coloreSezione = COLORI_ICONE[chiaveSezione];
  const vedeRichieste = puo("richieste", "vedere");
  // Conti Clienti: quanti clienti hanno superato la soglia di avviso (numero rosso nel menu)
  const [contiOltre, setContiOltre] = useState(0);
  const vedeConti = puo("conti_clienti", "vedere");
  // F-gas: impianti dal 20° giorno senza documento depositato (numero rosso nel menu)
  const [fgasScadenza, setFgasScadenza] = useState(0);
  const vedeFgas = puo("fgas", "vedere");
  useEffect(() => {
    if (!vedeFgas) return;
    let attivo = true;
    const conta = () => supabase.rpc("fgas_in_scadenza").then(({ data, error }) => { if (attivo && !error) setFgasScadenza(Number(data ?? 0)); });
    conta();
    const ogni = setInterval(conta, 10 * 60 * 1000);
    window.addEventListener("conti-aggiornati", conta);
    return () => { attivo = false; clearInterval(ogni); window.removeEventListener("conti-aggiornati", conta); };
  }, [vedeFgas]);
  // All'apertura (amministratore): controllo di conti e F-gas da notificare
  useEffect(() => { if (admin) controllaConti(); }, [admin]); // eslint-disable-line react-hooks/exhaustive-deps
  // DDT arrivati dalla cartella Google Drive: con il gestionale aperto da un amministratore si importano da soli
  // (all'apertura e poi ogni 3 minuti). Quelli dubbi restano in DDT di Acquisto → DDT in arrivo.
  useEffect(() => {
    if (!admin) return;
    let fermo = false;
    const giro = async () => {
      if (fermo || document.hidden) return;
      try {
        const e = await importaDdtInArrivo();
        if (e.importati || e.daControllare) window.dispatchEvent(new CustomEvent("ddt-in-arrivo", { detail: e }));
      } catch { /* si riprova al prossimo giro */ }
      // File della cartella Drive "Progetti clienti": smistati per cliente e argomento
      try { await smistaProgetti(); } catch { /* si riprova al prossimo giro */ }
    };
    const t = window.setTimeout(giro, 8000);
    const i = window.setInterval(giro, 3 * 60 * 1000);
    return () => { fermo = true; window.clearTimeout(t); window.clearInterval(i); };
  }, [admin]);
  useEffect(() => {
    if (!vedeConti) return;
    let attivo = true;
    const conta = () => supabase.rpc("conti_clienti").then(({ data, error }) => {
      if (attivo && !error) setContiOltre(((data ?? []) as { oltre: boolean }[]).filter((c) => c.oltre).length);
    });
    conta();
    const ogni = setInterval(conta, 10 * 60 * 1000);
    window.addEventListener("conti-aggiornati", conta);
    return () => { attivo = false; clearInterval(ogni); window.removeEventListener("conti-aggiornati", conta); };
  }, [vedeConti]);
  useEffect(() => {
    if (!vedeRichieste) return;
    let attivo = true;
    const conta = () => supabase.from("richieste").select("id", { count: "exact", head: true })
      .is("eliminato_il", null).not("stato", "in", "(Completata,Annullata)")
      .then(({ count }) => { if (attivo) setRichiesteAperte(count ?? 0); });
    conta();
    const t = setInterval(conta, 120_000);
    return () => { attivo = false; clearInterval(t); };
  }, [vedeRichieste, percorsoAttuale]);
  // Preventivi dei fornitori non ancora visti da me (script 0078): numerino nel menu e avviso in alto
  const [preventiviNuovi, setPreventiviNuovi] = useState(0);
  const vedePreventiviFornitori = puo("preventivi_fornitori", "vedere");
  useEffect(() => {
    if (!vedePreventiviFornitori) return;
    let attivo = true;
    const conta = () => supabase.rpc("preventivi_fornitori_nuovi").then(({ data, error }) => { if (attivo && !error) setPreventiviNuovi(Number(data ?? 0)); });
    conta();
    const t = setInterval(conta, 3 * 60 * 1000);
    window.addEventListener(EVENTO_VISTI, conta);
    window.addEventListener(EVENTO_PROGETTI, conta);
    return () => { attivo = false; clearInterval(t); window.removeEventListener(EVENTO_VISTI, conta); window.removeEventListener(EVENTO_PROGETTI, conta); };
  }, [vedePreventiviFornitori]);
  // Sul cellulare il menu laterale si apre e chiude con il pulsante ☰
  const [menuAperto, setMenuAperto] = useState(false);
  useIndietroChiude(menuAperto, () => setMenuAperto(false));
  // All'uscita l'admin che usa un PC (mouse) può salvare il backup completo
  const [finestraBackup, setFinestraBackup] = useState<"" | "uscita" | "backup">("");
  const [aspetto, setAspetto] = useState(false);
  const daPc = typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;
  const richiediUscita = () => (admin && daPc ? setFinestraBackup("uscita") : esci());
  // Notifiche: il dispositivo resta collegato all'utente entrato; toccando una notifica si apre la richiesta
  useEffect(() => { if (profilo?.id) ricollegaNotifiche(); }, [profilo?.id]);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const apri = (e: MessageEvent) => {
      if (e.data?.tipo !== "apri" || typeof e.data.url !== "string") return;
      const hash = e.data.url.split("#")[1];
      if (hash) location.hash = hash;
    };
    navigator.serviceWorker.addEventListener("message", apri);
    return () => navigator.serviceWorker.removeEventListener("message", apri);
  }, []);

  // Raggruppa le sezioni visibili mantenendo l'ordine
  const gruppi: { nome: string; voci: typeof sezioni }[] = [];
  for (const s of sezioni.filter((s) => puo(s.chiave, "vedere"))) {
    const g = gruppi.find((g) => g.nome === s.gruppo);
    if (g) g.voci.push(s);
    else gruppi.push({ nome: s.gruppo, voci: [s] });
  }
  if (admin) {
    gruppi.push({
      nome: "AMMINISTRAZIONE",
      voci: [
        { chiave: "admin/utenti", etichetta: "Utenti, permessi e tecnici", gruppo: "", ordine: 0 },
        { chiave: "admin/materiali-tecnici", etichetta: "Materiali per tecnico", gruppo: "", ordine: 0 },
        { chiave: "admin/tariffe", etichetta: "Tariffe e costi orari", gruppo: "", ordine: 0 },
        { chiave: "admin/chiamata", etichetta: "Diritto di chiamata", gruppo: "", ordine: 0 },
        { chiave: "admin/impianti-tipo", etichetta: "Impianti tipo (preventivi)", gruppo: "", ordine: 0 },
        { chiave: "admin/registro", etichetta: "Registro attività", gruppo: "", ordine: 0 },
      ],
    });
  }
  const iconaAdmin: Record<string, LucideIcon> = { "admin/utenti": Users, "admin/registro": ScrollText, "admin/chiamata": MapPin, "admin/tariffe": Euro, "admin/materiali-tecnici": PackageSearch, "admin/impianti-tipo": Zap };
  const percorso = (chiave: string) => (chiave === "home" ? "/" : chiave.startsWith("admin/") ? `/${chiave}` : `/s/${chiave}`);

  // Voci di "Vai a…": tutte le sezioni del menu, i "Nuovo…" permessi e alcune azioni
  const comandi: Comando[] = [
    ...gruppi.flatMap((g) => g.voci.map((s) => ({
      id: `vai:${s.chiave}`, titolo: s.etichetta, gruppo: "Vai a", Icona: ICONE[s.chiave] ?? iconaAdmin[s.chiave] ?? FileText,
      parole: g.nome, esegui: () => naviga(percorso(s.chiave)),
    }))),
    ...Object.values(ARCHIVI).filter((c) => c.titoloNuovo && puo(c.sezione, "creare") && sezioni.some((s) => s.chiave === c.sezione)).map((c) => ({
      id: `nuovo:${c.sezione}`, titolo: c.titoloNuovo!, gruppo: "Crea", Icona: Plus, parole: `nuovo crea aggiungi ${c.titolo}`,
      esegui: () => naviga(`/s/${c.sezione}?nuovo=1`),
    })),
    ...(puo("preventivi", "creare") ? [{ id: "guidato", titolo: "Nuovo preventivo guidato", gruppo: "Crea", Icona: Zap, parole: "preventivo elettrico idraulico foglio ambienti", esegui: () => naviga("/preventivo-guidato") }] : []),
    { id: "cerca", titolo: "Cerca ovunque", gruppo: "Azioni", Icona: Search, parole: "trova ricerca", esegui: () => naviga("/cerca") },
    { id: "aspetto", titolo: "Aspetto e dimensioni", gruppo: "Azioni", Icona: Type, parole: "grandezza testo zoom", esegui: () => setAspetto(true) },
    ...(admin ? [{ id: "backup", titolo: "Backup completo", gruppo: "Azioni", Icona: Database, parole: "salva copia", esegui: () => setFinestraBackup("backup") }] : []),
    { id: "esci", titolo: "Esci / Cambia utente", gruppo: "Azioni", Icona: LogOut, parole: "logout", esegui: richiediUscita },
  ];

  const scorciatoia = (chiave: string, Icona: LucideIcon, titolo: string) =>
    puo(chiave, "vedere") && (
      <NavLink to={percorso(chiave)} title={titolo} className="scorciatoia"><Icona size={20} strokeWidth={1.5} /><span className="etichetta-telefono">{titolo}</span></NavLink>
    );

  return (
    <div className="app">
      <NuovaVersione />
      <header className="barra-alta">
        <button className="apri-menu" title="Menu" onClick={() => setMenuAperto(!menuAperto)}>
          {menuAperto ? <X size={24} /> : <Menu size={24} />}
          <span>Menu</span>
        </button>
        <Logo />
        {import.meta.env.VITE_PROVA && <span className="etichetta-prova">PROVA</span>}
        <div className="icone-alte">
          {preventiviNuovi > 0 && (
            <button className="avviso-nuovi" data-n={`📥 ${preventiviNuovi}`} title="Preventivi dei fornitori arrivati e non ancora visti" onClick={() => naviga("/s/preventivi_fornitori")}>
              <span className="avviso-pallino" />📥 {preventiviNuovi} {preventiviNuovi === 1 ? "preventivo nuovo" : "preventivi nuovi"}
            </button>
          )}
          {puo("bacheca", "vedere") && <PromemoriaCompiti io={profilo?.id ?? ""} />}
          <button className="cerca-alto" title="Cerca ovunque (impianti, clienti, rapportini…)" onClick={() => naviga("/cerca")}>
            <Search size={20} strokeWidth={1.8} /><span>Cerca</span>
          </button>
          <button className="utente-alto" title="Esci per cambiare utente" onClick={richiediUscita}>
            <span>{profilo?.nome || profilo?.email}</span>
            <LogOut size={20} strokeWidth={1.5} />
            <span>Esci</span>
          </button>
          <button title="Nuovo" onClick={() => naviga("/")}><CirclePlus size={26} strokeWidth={1.3} /></button>
          <button title="Aggiorna" onClick={() => location.reload()}><RefreshCw size={24} strokeWidth={1.3} /></button>
          <button title="Aiuto"><CircleHelp size={26} strokeWidth={1.3} /></button>
          <button title="Messaggi"><MessageCircle size={26} strokeWidth={1.3} /></button>
        </div>
      </header>

      {menuAperto && <div className="velo-menu" onClick={() => setMenuAperto(false)} />}
      <aside className={`laterale${menuAperto ? " aperto" : ""}${stretto ? " stretto" : ""}`} onClick={(e) => {
        // Scelta una voce, il menu del cellulare si chiude
        if ((e.target as HTMLElement).closest("a, .chiude-menu")) setMenuAperto(false);
      }}>
        <div className="azienda">
          <span className="marchio" aria-hidden>B</span>
          <span className="nome-azienda">Bocciardi Impianti</span>
          <button type="button" className="riduci-menu" title={stretto ? "Allarga il menu" : "Riduci il menu a icone"} onClick={() => setStretto(!stretto)}>
            {stretto ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>
        <div className="azioni-menu">
          <button type="button" className="vai-a chiude-menu" title="Vai a una sezione o un'azione (Ctrl+K)" onClick={() => setTavolozza(true)}>
            <Search size={16} /><span className="testo-voce">Vai a…</span><kbd>Ctrl K</kbd>
          </button>
          {puo("rapporti", "creare") && (
            <button type="button" className="nuovo-rapido chiude-menu" title="Nuovo rapportino di intervento" onClick={() => naviga("/s/rapporti?nuovo=1")}>
              <Plus size={17} strokeWidth={2.4} /><span className="testo-voce">Nuovo rapportino</span>
            </button>
          )}
        </div>
        <nav>
          {gruppi.map((g) => (
            <div key={g.nome} className="gruppo-menu">
              <button className="gruppo" onClick={() => setChiusi({ ...chiusi, [g.nome]: !chiusi[g.nome] })} title={g.nome}>
                <span>{g.nome}</span>
                <ChevronDown size={14} className={chiusi[g.nome] ? "freccia chiusa" : "freccia"} />
              </button>
              {(!chiusi[g.nome] || stretto) &&
                g.voci.map((s) => {
                  const Icona = ICONE[s.chiave] ?? iconaAdmin[s.chiave] ?? FileText;
                  const contatore = s.chiave === "richieste" ? richiesteAperte : s.chiave === "conti_clienti" ? contiOltre : s.chiave === "fgas" ? fgasScadenza : s.chiave === "preventivi_fornitori" ? preventiviNuovi : 0;
                  return (
                    <NavLink key={s.chiave} to={percorso(s.chiave)} end className="voce" title={s.etichetta}>
                      <span className="icona-voce" style={{ "--colore-icona": COLORI_ICONE[s.chiave] ?? "#cfd8dc" } as React.CSSProperties}>
                        <Icona size={16} strokeWidth={2} />
                      </span>
                      <span className="testo-voce">{s.etichetta}</span>
                      {contatore > 0 && <span className="contatore" title={s.chiave === "preventivi_fornitori" ? `${contatore} preventivi non ancora visti` : s.chiave === "conti_clienti" ? `${contatore} clienti oltre la soglia del conto` : s.chiave === "fgas" ? `${contatore} documenti F-gas da depositare entro pochi giorni (o scaduti)` : `${contatore} richieste aperte`}>{contatore > 99 ? "99+" : contatore}</span>}
                    </NavLink>
                  );
                })}
            </div>
          ))}
        </nav>
        <div className="utente">
          <div className="scheda-utente">
            <span className="avatar" aria-hidden>{iniziali(profilo?.nome || profilo?.email || "")}</span>
            <span className="testo-voce">
              <b>{profilo?.nome || profilo?.email}</b>
              <span className="ruolo">{admin ? "Amministratore" : profilo?.mansione || "Utente"}</span>
            </span>
          </div>
          <div className="comandi-utente">
            {admin && <button type="button" className="chiude-menu" title="Backup completo" onClick={() => setFinestraBackup("backup")}><Database size={16} /><span className="testo-voce">Backup</span></button>}
            <button type="button" className="chiude-menu" title="Aspetto e dimensioni" onClick={() => setAspetto(true)}><Type size={16} /><span className="testo-voce">Aspetto</span></button>
            <button type="button" className="esci-menu" title="Esci / Cambia utente" onClick={richiediUscita}><LogOut size={16} /><span className="testo-voce">Esci</span></button>
          </div>
        </div>
      </aside>
      {tavolozza && <TavolozzaComandi comandi={comandi} onChiudi={() => setTavolozza(false)} cercaOvunque={(t) => naviga(`/cerca?q=${encodeURIComponent(t)}`)} />}

      {bozza && percorsoAttuale !== "/preventivo-guidato" && (
        <button type="button" className="bozza-aperta" onClick={() => naviga(bozza.id ? `/preventivo-guidato?id=${bozza.id}` : "/preventivo-guidato")}
          title="Preventivo guidato lasciato aperto: torna a lavorarci">
          📝 Preventivo aperto: <b>{bozza.oggetto || "senza oggetto"}</b>{bozza.modificato ? " (non salvato)" : ""} — Riprendi
        </button>
      )}
      <main className={`centro${coloreSezione ? " con-colore" : ""}`} style={coloreSezione ? { "--colore-sezione": coloreSezione } as React.CSSProperties : undefined}>{children}</main>

      <footer className="barra-bassa">
        <div className="gruppo-icone">
          {admin && <Link to="/admin/utenti" title="Impostazioni"><Settings size={20} strokeWidth={1.5} /></Link>}
          <span title="Statistiche"><PieChart size={20} strokeWidth={1.5} /></span>
          <span title="Novità"><Rocket size={20} strokeWidth={1.5} /></span>
          <span title="Moduli"><Puzzle size={20} strokeWidth={1.5} /></span>
          <button title="Esci" onClick={richiediUscita}><LogOut size={20} strokeWidth={1.5} /></button>
        </div>
        <div className="gruppo-icone">
          {scorciatoia("clienti", User, "Clienti")}
          {scorciatoia("rapporti", FileText, "Rapporti")}
          {scorciatoia("preventivi", ClipboardList, "Preventivi")}
          {scorciatoia("materiali", Wrench, "Materiali")}
        </div>
      </footer>
      {/* Microfono mobile dei comandi vocali solo nella Home; le ricerche hanno il loro microfono fisso */}
      {inHome && <PulsanteVoce />}
      {aspetto && <FinestraAspetto onChiudi={() => setAspetto(false)} />}
      {finestraBackup && (
        <UscitaBackup
          soloBackup={finestraBackup === "backup"}
          onEsci={() => { setFinestraBackup(""); esci(); }}
          onAnnulla={() => setFinestraBackup("")}
        />
      )}
    </div>
  );
}
