import { useEffect, useRef, useState } from "react";
import { Handshake, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import Autocompleta from "../../components/Autocompleta";
import { supabase, leggiTutto } from "../../supabase";
import { AZIENDA } from "../../stampe";
import { accordoValido, conAccordo, descriviAccordo, distanzaKm, fasciaPer, leggiFasce, leggiSede, suPausaOpenStreetMap, trovaPosizione, type Accordo, type Fascia } from "../../distanze";

// Diritto di chiamata per distanza: sede, fasce di km con il prezzo, posizione dei clienti sulla mappa.
type Cliente = { id: number; nome: string; indirizzo_fatturazione: string | null; lat: number | null; lon: number | null; geo_indirizzo: string | null; geo_precisione: string | null };

const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR" });

export default function DirittoChiamata() {
  const [sede, setSede] = useState<{ lat: number; lon: number; indirizzo: string } | null>(null);
  const [indirizzoSede, setIndirizzoSede] = useState(AZIENDA.indirizzo.replace(/\s+-\s+/, ", "));
  const [fasce, setFasce] = useState<Fascia[]>([]);
  const [clienti, setClienti] = useState<Cliente[] | null>(null);
  const [messaggio, setMessaggio] = useState("");
  const [inCorso, setInCorso] = useState("");
  const ferma = useRef(false);
  const [mancaScript, setMancaScript] = useState(false);
  // Esito della ricerca delle posizioni, mostrato accanto al pulsante
  const [esitoPosizioni, setEsitoPosizioni] = useState("");
  // Elenco dei clienti di cui si è trovata la posizione (per controllarli)
  const [vediTrovati, setVediTrovati] = useState(false);
  const [filtroTrovati, setFiltroTrovati] = useState<"tutti" | "indirizzo" | "comune">("tutti");
  const [cercaTrovati, setCercaTrovati] = useState("");
  // Accordi con i clienti (script 0087)
  const [accordi, setAccordi] = useState<Accordo[] | null>(null);
  const [mancaAccordi, setMancaAccordi] = useState(false);
  const [modulo, setModulo] = useState<{ cliente: string; modo: Accordo["modo"]; valore: string; note: string; scade_il: string } | null>(null);
  const [cercaAccordi, setCercaAccordi] = useState("");
  const caricaAccordi = async () => {
    const { data, error } = await supabase.from("accordi_chiamata").select("*");
    setMancaAccordi(!!error);
    setAccordi(error ? [] : (data ?? []) as Accordo[]);
  };

  const carica = async () => {
    const [s, f] = await Promise.all([leggiSede(), leggiFasce()]);
    const prova = await supabase.from("fasce_chiamata").select("km_fino").limit(1);
    setMancaScript(!!prova.error);
    setSede(s);
    if (s) setIndirizzoSede(s.indirizzo);
    setFasce(f);
    try {
      setClienti((await leggiTutto("clienti", "id, nome, indirizzo_fatturazione, lat, lon, geo_indirizzo, geo_precisione", true)) as unknown as Cliente[]);
    } catch {
      setClienti([]);
    }
  };
  useEffect(() => { carica(); caricaAccordi(); }, []);

  const salvaAccordo = async () => {
    if (!modulo || !clienti) return;
    const c = clienti.find((x) => x.nome.trim().toLowerCase() === modulo.cliente.trim().toLowerCase());
    if (!c) return setMessaggio("Errore: scegli il cliente dall'elenco");
    const v = Number(modulo.valore.replace(/\s|€|%/g, "").replace(",", "."));
    if (modulo.modo !== "gratis" && (Number.isNaN(v) || v < 0 || (modulo.modo === "sconto" && v > 100)))
      return setMessaggio(`Errore: scrivi ${modulo.modo === "sconto" ? "la percentuale di sconto (0-100)" : "il prezzo"}`);
    const { error } = await supabase.from("accordi_chiamata").upsert({
      cliente_id: c.id, modo: modulo.modo, importo: modulo.modo === "fisso" ? v : 0, sconto: modulo.modo === "sconto" ? v : 0,
      note: modulo.note.trim() || null, scade_il: modulo.scade_il || null, modificato_il: new Date().toISOString(),
    });
    if (error) return setMessaggio("Errore: " + (/accordi_chiamata/.test(error.message) ? "esegui su Supabase lo script 0087_accordi_chiamata.sql" : error.message));
    setMessaggio(`Accordo con ${c.nome} salvato`);
    setModulo(null);
    caricaAccordi();
  };
  const eliminaAccordo = async (a: Accordo, nome: string) => {
    if (!confirm(`Togliere l'accordo con ${nome}? Il diritto di chiamata tornerà quello per distanza.`)) return;
    const { error } = await supabase.from("accordi_chiamata").delete().eq("cliente_id", a.cliente_id);
    if (error) return setMessaggio("Errore: " + error.message);
    setMessaggio(`Accordo con ${nome} tolto`);
    caricaAccordi();
  };
  const nomeCliente = (id: number) => clienti?.find((c) => c.id === id)?.nome ?? `cliente ${id}`;
  // Prezzo normale per distanza di un cliente (se si conosce la posizione)
  const prezzoFascia = (id: number) => {
    const c = clienti?.find((x) => x.id === id);
    return sede && fasce.length && c?.lat != null ? fasciaPer(distanzaKm(sede, { lat: c.lat!, lon: c.lon! }), fasce)?.importo ?? null : null;
  };

  const salvaSede = async () => {
    setInCorso("sede"); setMessaggio("");
    try {
      const p = await trovaPosizione(indirizzoSede);
      if (!p) throw new Error("Indirizzo della sede non trovato sulla mappa: controlla via e comune");
      const { error } = await supabase.from("impostazioni").upsert({ chiave: "sede", valore: { lat: p.lat, lon: p.lon, indirizzo: indirizzoSede } });
      if (error) throw error;
      setSede({ lat: p.lat, lon: p.lon, indirizzo: indirizzoSede });
      setMessaggio(`Sede trovata${p.precisione === "comune" ? " (solo il comune: posizione approssimativa)" : ""}`);
    } catch (e) {
      setMessaggio("Errore: " + (e as Error).message);
    }
    setInCorso("");
  };

  const salvaFasce = async (nuove: Fascia[]) => {
    setFasce(nuove);
    const { error: e1 } = await supabase.from("fasce_chiamata").delete().gt("km_fino", 0);
    const { error: e2 } = nuove.length ? await supabase.from("fasce_chiamata").insert(nuove) : { error: null };
    setMessaggio(e1 || e2 ? "Errore: " + (e1 ?? e2)!.message : "Fasce salvate");
  };

  const generaFasce = () => {
    const fino = Number(prompt("Fasce ogni 10 km fino a quanti km?", "60"));
    if (!(fino > 0)) return;
    const vecchie = new Map(fasce.map((f) => [f.km_fino, f.importo]));
    const nuove: Fascia[] = [];
    for (let km = 10; km <= Math.ceil(fino / 10) * 10; km += 10) nuove.push({ km_fino: km, importo: vecchie.get(km) ?? 0 });
    salvaFasce(nuove);
  };

  // Posizione dei clienti senza posizione (o con l'indirizzo cambiato): una richiesta al secondo
  const calcolaPosizioni = async (anche_non_trovati = false) => {
    if (!clienti) return;
    const daFare = clienti.filter((c) => {
      const ind = (c.indirizzo_fatturazione ?? "").trim();
      if (!ind) return false;
      if (c.geo_indirizzo !== ind) return true;
      return anche_non_trovati && c.geo_precisione === "non trovato";
    });
    if (!daFare.length) return setMessaggio("Tutti i clienti con indirizzo hanno già la posizione");
    if (!confirm(`Cerco la posizione di ${daFare.length} clienti su OpenStreetMap (circa ${Math.ceil(daFare.length * 1.6 / 60)} minuti, uno ogni secondo e mezzo).\n\nViene inviato solo l'indirizzo, non il nome. Puoi continuare a usare il gestionale in un'altra scheda.`)) return;
    ferma.current = false;
    setEsitoPosizioni("");
    let trovati = 0, approssimati = 0, no = 0;
    let errore = "";
    for (let i = 0; i < daFare.length; i++) {
      if (ferma.current) break;
      const c = daFare[i];
      const ind = (c.indirizzo_fatturazione ?? "").trim();
      setInCorso(`Posizione ${i + 1} di ${daFare.length}: ${c.nome}`);
      suPausaOpenStreetMap((sec) => setInCorso(`OpenStreetMap chiede di rallentare: riprendo da solo tra ${sec} secondi (${i} di ${daFare.length} fatti)`));
      let p = null;
      try { p = await trovaPosizione(ind); } catch (e) { errore = (e as Error).message; break; }
      const valori = { lat: p?.lat ?? null, lon: p?.lon ?? null, geo_indirizzo: ind, geo_precisione: p?.precisione ?? "non trovato" };
      await supabase.rpc("salva_posizione_cliente", { p_id: c.id, p_lat: valori.lat, p_lon: valori.lon, p_indirizzo: ind, p_precisione: valori.geo_precisione });
      Object.assign(c, valori);
      if (!p) no++; else if (p.precisione === "comune") approssimati++; else trovati++;
      if (i % 10 === 0) setClienti([...clienti]);
    }
    suPausaOpenStreetMap(null);
    setClienti([...clienti]);
    setInCorso("");
    setEsitoPosizioni(`${errore ? `Interrotto – ${errore}. ` : ferma.current ? "Fermato. " : "Fatto: "}${trovati} trovati con la via, ${approssimati} solo con il comune, ${no} non trovati.${errore || ferma.current ? " Premi di nuovo il pulsante per continuare da dove si è fermato." : ""}`);
  };

  const conPosizione = clienti?.filter((c) => c.lat != null) ?? [];
  const nonTrovati = clienti?.filter((c) => c.geo_precisione === "non trovato" && c.geo_indirizzo === (c.indirizzo_fatturazione ?? "").trim()) ?? [];
  const senza = clienti?.filter((c) => (c.indirizzo_fatturazione ?? "").trim() && c.geo_indirizzo !== (c.indirizzo_fatturazione ?? "").trim()) ?? [];
  const perFascia = new Map<number, number>();
  if (sede && fasce.length) for (const c of conPosizione) {
    const f = fasciaPer(distanzaKm(sede, { lat: c.lat!, lon: c.lon! }), fasce);
    if (f) perFascia.set(f.km_fino, (perFascia.get(f.km_fino) ?? 0) + 1);
  }
  const ordinate = [...fasce].sort((a, b) => a.km_fino - b.km_fino);

  return (
    <div className="pagina-chiamata">
      <div className="testata"><h1>Diritto di chiamata</h1></div>
      <p className="piccolo">Nel rapportino, scelto il cliente, il <b>diritto di chiamata</b> si compila da solo: con l'<b>accordo</b> preso con quel cliente se c'è (punto 3), altrimenti in base alla distanza in linea d'aria tra la sede e il cliente. Lo puoi sempre correggere a mano.</p>
      {mancaScript && <p className="errore">Esegui su Supabase lo script 0029_diritto_chiamata_distanza.sql</p>}
      {messaggio && <p className={messaggio.startsWith("Errore") ? "errore" : "ok"}>{messaggio}</p>}

      <section className="riquadro-chiamata">
        <h2>1. Sede</h2>
        <div className="riga-sede">
          <input value={indirizzoSede} onChange={(e) => setIndirizzoSede(e.target.value)} placeholder="Via, numero, comune (provincia)" />
          <button className="btn blu" disabled={!!inCorso} onClick={salvaSede}><MapPin size={16} /> {sede ? "Aggiorna posizione" : "Trova posizione"}</button>
        </div>
        {sede && (
          <p className="piccolo">Posizione: {sede.lat.toFixed(5)}, {sede.lon.toFixed(5)} ·{" "}
            <a href={`https://www.openstreetmap.org/?mlat=${sede.lat}&mlon=${sede.lon}#map=16/${sede.lat}/${sede.lon}`} target="_blank" rel="noreferrer">controlla sulla mappa</a></p>
        )}
      </section>

      <section className="riquadro-chiamata">
        <h2>2. Fasce di distanza e prezzo</h2>
        {!sede && <p className="errore">Prima imposta la posizione della sede (punto 1): senza, le distanze non si possono calcolare.</p>}
        <table className="griglia fasce-chiamata">
          <thead><tr><th>Distanza</th><th>Diritto di chiamata</th><th>Clienti</th><th /></tr></thead>
          <tbody>
            {ordinate.map((f, i) => (
              <tr key={f.km_fino}>
                <td>da {i ? ordinate[i - 1].km_fino : 0} a {f.km_fino} km{i === ordinate.length - 1 ? " e oltre" : ""}</td>
                <td>
                  <input type="text" inputMode="decimal" defaultValue={String(f.importo).replace(".", ",")} aria-label={`Prezzo fino a ${f.km_fino} km`}
                    onBlur={(e) => {
                      const v = Number(e.target.value.replace(",", "."));
                      if (!Number.isNaN(v) && v !== f.importo) salvaFasce(fasce.map((x) => (x.km_fino === f.km_fino ? { ...x, importo: v } : x)));
                    }} /> €
                </td>
                <td>{perFascia.get(f.km_fino) ?? 0}</td>
                <td><button className="link rosso" title="Togli questa fascia" onClick={() => salvaFasce(fasce.filter((x) => x.km_fino !== f.km_fino))}><Trash2 size={15} /></button></td>
              </tr>
            ))}
            {!ordinate.length && <tr><td colSpan={4} className="piccolo">Nessuna fascia: crea le fasce ogni 10 km.</td></tr>}
          </tbody>
        </table>
        <div className="riga-sede">
          <button className="btn blu" onClick={generaFasce}><Plus size={16} /> {ordinate.length ? "Rifai le fasce ogni 10 km" : "Crea le fasce ogni 10 km"}</button>
          <button className="btn grigio" onClick={() => {
            const km = Number(prompt("Nuova fascia: fino a quanti km?", ""));
            if (km > 0 && !fasce.some((f) => f.km_fino === km)) salvaFasce([...fasce, { km_fino: Math.round(km), importo: 0 }]);
          }}>Aggiungi una fascia</button>
        </div>
        {ordinate.length > 0 && <p className="piccolo">Esempio: un cliente a 14 km paga {euro(fasciaPer(14, fasce)?.importo ?? 0)}. Oltre l'ultima fascia vale il prezzo dell'ultima.</p>}
      </section>

      <section className="riquadro-chiamata">
        <h2>3. Accordi con i clienti</h2>
        <p className="piccolo">Per i clienti con cui hai preso accordi (contratti di manutenzione, clienti fissi…) il diritto di chiamata non segue la distanza:
          puoi dare un <b>prezzo fisso</b>, uno <b>sconto in %</b> sul prezzo della fascia, oppure farlo <b>gratis</b>. Con la scadenza, dopo quella data torna il prezzo normale.</p>
        {mancaAccordi && <p className="errore">Esegui su Supabase lo script 0087_accordi_chiamata.sql</p>}
        {!modulo && <div className="riga-sede">
          <button className="btn blu" disabled={mancaAccordi || !clienti} onClick={() => setModulo({ cliente: "", modo: "fisso", valore: "", note: "", scade_il: "" })}><Handshake size={16} /> Nuovo accordo</button>
          {!!accordi?.length && <input value={cercaAccordi} onChange={(e) => setCercaAccordi(e.target.value)} placeholder="Cerca cliente…" />}
        </div>}
        {modulo && (
          <div className="accordo-modulo">
            <label className="accordo-cliente">Cliente
              <Autocompleta id="accordo-cliente" valore={modulo.cliente} opzioni={(clienti ?? []).map((c) => c.nome)} placeholder="Scegli il cliente…" onCambia={(t) => setModulo({ ...modulo, cliente: t })} />
            </label>
            <div className="accordo-modi">
              {([["fisso", "Prezzo fisso"], ["sconto", "Sconto %"], ["gratis", "Gratis"]] as const).map(([m, nome]) => (
                <button key={m} type="button" className={modulo.modo === m ? "attiva" : ""} onClick={() => setModulo({ ...modulo, modo: m })}>{nome}</button>
              ))}
            </div>
            {modulo.modo !== "gratis" && (
              <label>{modulo.modo === "fisso" ? "Prezzo (€)" : "Sconto (%)"}
                <input inputMode="decimal" value={modulo.valore} placeholder={modulo.modo === "fisso" ? "es. 20" : "es. 50"} onChange={(e) => setModulo({ ...modulo, valore: e.target.value })} />
              </label>
            )}
            <label className="accordo-note">Note sull'accordo
              <input value={modulo.note} placeholder="es. contratto di manutenzione 2026" onChange={(e) => setModulo({ ...modulo, note: e.target.value })} />
            </label>
            <label>Scade il (facoltativo)
              <input type="date" value={modulo.scade_il} onChange={(e) => setModulo({ ...modulo, scade_il: e.target.value })} />
            </label>
            <div className="accordo-pulsanti">
              <button className="btn grigio" onClick={() => setModulo(null)}>Annulla</button>
              <button className="btn blu" onClick={salvaAccordo}>Salva accordo</button>
            </div>
          </div>
        )}
        {!!accordi?.length && (() => {
          const t = cercaAccordi.trim().toLowerCase();
          const elenco = accordi.map((a) => ({ a, nome: nomeCliente(a.cliente_id) }))
            .filter((x) => !t || x.nome.toLowerCase().includes(t)).sort((x, y) => x.nome.localeCompare(y.nome));
          return (
            <table className="griglia accordi-chiamata">
              <thead><tr><th>Cliente</th><th>Accordo</th><th>Diritto di chiamata</th><th>Note</th><th>Scade</th><th /></tr></thead>
              <tbody>
                {elenco.map(({ a, nome }) => {
                  const valido = accordoValido(a);
                  const normale = prezzoFascia(a.cliente_id);
                  const finale = conAccordo(a, normale);
                  return (
                    <tr key={a.cliente_id} className={valido ? "" : "scaduto"}>
                      <td><b>{nome}</b></td>
                      <td>{descriviAccordo(a)}</td>
                      <td className="destra">{finale == null ? "—" : euro(finale)}{normale != null && finale !== normale && <span className="piccolo"> (invece di {euro(normale)})</span>}</td>
                      <td>{a.note}</td>
                      <td>{a.scade_il ? <>{a.scade_il.split("-").reverse().join("/")}{!valido && <span className="approssimato"> scaduto</span>}</> : "—"}</td>
                      <td><span className="azioni-accordo">
                        <button className="link" title="Modifica" onClick={() => setModulo({ cliente: nome, modo: a.modo, valore: a.modo === "fisso" ? String(a.importo).replace(".", ",") : a.modo === "sconto" ? String(a.sconto).replace(".", ",") : "", note: a.note ?? "", scade_il: a.scade_il ?? "" })}><Pencil size={15} /></button>
                        <button className="link rosso" title="Togli l'accordo" onClick={() => eliminaAccordo(a, nome)}><Trash2 size={15} /></button>
                      </span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          );
        })()}
        {accordi && !accordi.length && !mancaAccordi && <p className="piccolo">Nessun accordo: tutti i clienti pagano il diritto di chiamata per distanza.</p>}
      </section>

      <section className="riquadro-chiamata">
        <h2>4. Posizione dei clienti</h2>
        {!clienti ? <p className="piccolo">Caricamento…</p> : (
          <>
            <p>
              <b>{conPosizione.length}</b> clienti con la posizione · <b>{senza.length}</b> da cercare · <b>{nonTrovati.length}</b> con indirizzo non trovato
            </p>
            <p className="piccolo">Le posizioni si cercano su OpenStreetMap inviando solo l'indirizzo (non il nome). Nel rapportino un cliente senza posizione viene cercato al momento, quindi questo passaggio serve solo a fare tutto subito.</p>
            {inCorso && inCorso !== "sede" ? (
              <div className="riga-sede"><span>{inCorso}</span><button className="btn grigio" onClick={() => { ferma.current = true; }}>Ferma</button></div>
            ) : (
              <div className="riga-sede">
                <button className="btn blu" disabled={!senza.length} onClick={() => calcolaPosizioni()}><MapPin size={16} /> Cerca le posizioni mancanti ({senza.length})</button>
                {nonTrovati.length > 0 && <button className="btn grigio" onClick={() => calcolaPosizioni(true)}>Riprova anche i non trovati</button>}
              </div>
            )}
            {esitoPosizioni && <p className={esitoPosizioni.startsWith("Interrotto") ? "errore" : "ok"}>{esitoPosizioni}</p>}
            {conPosizione.length > 0 && (
              <button className="btn grigio" onClick={() => setVediTrovati(!vediTrovati)}>
                {vediTrovati ? "Nascondi l'elenco" : `Vedi i clienti con la posizione (${conPosizione.length})`}
              </button>
            )}
            {vediTrovati && (() => {
              const t = cercaTrovati.trim().toLowerCase();
              const elenco = conPosizione
                .filter((c) => filtroTrovati === "tutti" || c.geo_precisione === filtroTrovati)
                .filter((c) => !t || `${c.nome} ${c.indirizzo_fatturazione ?? ""}`.toLowerCase().includes(t))
                .map((c) => ({ c, km: sede ? distanzaKm(sede, { lat: c.lat!, lon: c.lon! }) : null }))
                .sort((a, b) => (a.km ?? 0) - (b.km ?? 0) || a.c.nome.localeCompare(b.c.nome));
              const conVia = conPosizione.filter((c) => c.geo_precisione === "indirizzo").length;
              return (
                <div className="elenco-trovati">
                  <div className="riga-sede">
                    <select value={filtroTrovati} onChange={(e) => setFiltroTrovati(e.target.value as typeof filtroTrovati)}>
                      <option value="tutti">Tutti ({conPosizione.length})</option>
                      <option value="indirizzo">Trovati con la via ({conVia})</option>
                      <option value="comune">Solo il comune, posizione approssimativa ({conPosizione.length - conVia})</option>
                    </select>
                    <input value={cercaTrovati} onChange={(e) => setCercaTrovati(e.target.value)} placeholder="Cerca cliente o indirizzo…" />
                  </div>
                  <table className="griglia">
                    <thead><tr><th>Cliente</th><th>Indirizzo</th><th>Trovato con</th><th>Distanza</th><th>Diritto</th><th /></tr></thead>
                    <tbody>
                      {elenco.slice(0, 500).map(({ c, km }) => (
                        <tr key={c.id}>
                          <td>{c.nome}</td>
                          <td>{c.indirizzo_fatturazione}</td>
                          <td>{c.geo_precisione === "comune" ? <span className="approssimato">solo comune</span> : "via"}</td>
                          <td className="destra">{km === null ? "—" : `${km.toLocaleString("it-IT", { maximumFractionDigits: 1 })} km`}</td>
                          <td className="destra">{(() => {
                            const normale = km === null || !fasce.length ? null : fasciaPer(km, fasce)?.importo ?? 0;
                            const a = accordi?.find((x) => x.cliente_id === c.id);
                            if (!accordoValido(a)) return normale == null ? "—" : euro(normale);
                            const f = conAccordo(a!, normale);
                            return <span title={`Accordo: ${descriviAccordo(a!)}`}>🤝 {f == null ? "—" : euro(f)}</span>;
                          })()}</td>
                          <td><a href={`https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lon}#map=17/${c.lat}/${c.lon}`} target="_blank" rel="noreferrer" title="Controlla il punto sulla mappa"><MapPin size={15} /></a></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {elenco.length > 500 && <p className="piccolo">Mostrati i primi 500 su {elenco.length}: usa la ricerca per trovare gli altri.</p>}
                  {!elenco.length && <p className="piccolo">Nessun cliente con questi filtri.</p>}
                </div>
              );
            })()}
            {nonTrovati.length > 0 && (
              <details>
                <summary>Indirizzi non trovati ({nonTrovati.length}): correggili nella scheda del cliente</summary>
                <ul className="non-trovati">{nonTrovati.slice(0, 300).map((c) => <li key={c.id}><b>{c.nome}</b> – {c.indirizzo_fatturazione}</li>)}</ul>
              </details>
            )}
          </>
        )}
      </section>
    </div>
  );
}
