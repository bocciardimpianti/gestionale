import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { supabase } from "../../supabase";
import { useCostoOrario } from "../../costoOrario";
import { Tariffe as TariffePreventivi } from "./ImpiantiTipo";

// Tutte le tariffe e i costi orari in un posto solo:
// 1. tariffe dei rapportini (prezzo al cliente), 2. tariffe della manodopera dei preventivi,
// 3. quanto costa davvero un'ora (per Confronta preventivi e Consulente IA), 4. rimando al diritto di chiamata per distanza.

type TariffaRapportino = { nome: string; ordine: number; diritto_chiamata: number | null; tariffa_fissa: number | null; tariffa_oraria: number | null; tariffa_km: number | null };
type Dipendente = { nome: string; costo_mese: number | null; mensilita: number | null; ore_mese: number | null; tariffa: number | null };

const numero = (t: string) => Number(t.replace(/\./g, "").replace(",", "."));
const testo = (v: number | null) => (v == null ? "" : String(v).replace(".", ","));
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR" });

export default function TariffeCosti() {
  // Cambiato un prezzo in un riquadro: l'altro si rilegge (tariffe dei preventivi collegate a quelle dei rapportini)
  const [versione, setVersione] = useState(0);
  const cambiato = () => setVersione((v) => v + 1);
  return (
    <div className="pagina-tariffe">
      <div className="testata"><h1>Tariffe e costi orari</h1></div>
      <p className="piccolo">Qui c'è tutto quello che riguarda il prezzo e il costo di un'ora di lavoro. I documenti già fatti tengono i prezzi di quando li hai fatti.</p>
      <TariffeRapportini versione={versione} onCambia={cambiato} />
      <TariffePreventivi titolo="Preventivi: manodopera" versione={versione} onCambia={cambiato} />
      <CostoOrario />
      <section className="riquadro-chiamata">
        <h2>Diritto di chiamata per distanza</h2>
        <p className="piccolo">Il diritto di chiamata che cambia con i km dalla sede (fasce di distanza e accordi con i clienti) si imposta in <a href="#/admin/chiamata">Amministrazione → Diritto di chiamata</a>.</p>
      </section>
    </div>
  );
}

// Tariffe dei rapportini: scegliendo la tariffa nel rapportino si compilano diritto di chiamata, fissa, oraria e km
function TariffeRapportini({ versione, onCambia }: { versione: number; onCambia: () => void }) {
  const [tariffe, setTariffe] = useState<TariffaRapportino[]>([]);
  const [collegate, setCollegate] = useState<{ nome: string; segue_tariffa: string | null }[]>([]);
  const [errore, setErrore] = useState("");
  const carica = useCallback(() => {
    supabase.from("tariffe").select("*").order("ordine").order("nome").then(({ data, error }) => {
      if (error) setErrore(error.message);
      setTariffe((data ?? []) as TariffaRapportino[]);
    });
    supabase.from("tariffe_preventivo").select("nome, segue_tariffa").not("segue_tariffa", "is", null)
      .then(({ data, error }) => setCollegate(error ? [] : (data ?? []) as { nome: string; segue_tariffa: string | null }[]));
  }, []);
  useEffect(() => { carica(); }, [carica, versione]);
  const salva = async (nome: string, campi: Partial<TariffaRapportino>) => {
    const { error } = await supabase.from("tariffe").update(campi).eq("nome", nome);
    if (error) setErrore(error.message.includes("duplicate") ? "Esiste già una tariffa con questo nome" : error.message);
    // Rinominata: i rapportini che la usavano la seguono
    else if (campi.nome && campi.nome !== nome) await supabase.from("rapporti").update({ tariffa: campi.nome }).eq("tariffa", nome);
    carica();
    onCambia();
  };
  const campoEuro = (t: TariffaRapportino, k: keyof TariffaRapportino, etichetta: string) => (
    <label>{etichetta}<span className="tc-euro"><input inputMode="decimal" defaultValue={testo(t[k] as number | null)} key={`${t.nome}-${k}-${t[k]}`}
      onBlur={(e) => { const v = e.target.value.trim() === "" ? null : numero(e.target.value); if (v === null || !Number.isNaN(v)) { if (v !== t[k]) salva(t.nome, { [k]: v }); } }} /> €</span></label>
  );
  return (
    <section className="riquadro-chiamata">
      <h2>Rapportini: prezzo al cliente</h2>
      <p className="piccolo">Nel rapportino, linguetta <b>Tariffe</b>, scegli una di queste e i prezzi si compilano da soli (poi puoi sempre cambiarli a mano in quel rapportino).</p>
      {errore && <p className="errore">{errore}</p>}
      <div className="tc-schede">
        {tariffe.map((t) => (
          <div key={t.nome} className="tc-scheda">
            <div className="tc-testa">
              <input className="tc-nome" aria-label="Nome della tariffa" defaultValue={t.nome} key={t.nome} onBlur={(e) => { const n = e.target.value.trim(); if (n && n !== t.nome) salva(t.nome, { nome: n }); }} />
              <button className="link rosso" title="Elimina la tariffa" onClick={async () => {
                if (!confirm(`Eliminare la tariffa "${t.nome}"? I rapportini già fatti tengono i loro prezzi.`)) return;
                const { error } = await supabase.from("tariffe").delete().eq("nome", t.nome);
                if (error) setErrore(error.message);
                carica();
              }}><Trash2 size={16} /></button>
            </div>
            {collegate.some((c) => c.segue_tariffa === t.nome) && (
              <p className="tc-usata">🔗 Il prezzo all'ora vale anche nei preventivi: {collegate.filter((c) => c.segue_tariffa === t.nome).map((c) => c.nome).join(", ")}</p>
            )}
            <div className="tc-campi">
              {campoEuro(t, "tariffa_oraria", "€ all'ora")}
              {campoEuro(t, "diritto_chiamata", "Diritto di chiamata")}
              {campoEuro(t, "tariffa_fissa", "Tariffa fissa")}
              {campoEuro(t, "tariffa_km", "€ al km")}
            </div>
          </div>
        ))}
        {!tariffe.length && <p className="piccolo">Nessuna tariffa.</p>}
      </div>
      <button className="btn blu" onClick={async () => {
        const nome = prompt("Nome della tariffa (es. Standard, Festivo, Condominio):")?.trim();
        if (!nome) return;
        const ora = numero(prompt(`Prezzo all'ora di "${nome}" (€):`, "35") ?? "");
        const { error } = await supabase.from("tariffe").insert({ nome, tariffa_oraria: Number.isNaN(ora) ? null : ora, ordine: Math.max(0, ...tariffe.map((x) => x.ordine)) + 10 });
        if (error) setErrore(error.message.includes("duplicate") ? "Esiste già una tariffa con questo nome" : error.message);
        carica();
      }}><Plus size={15} /> Nuova tariffa</button>
    </section>
  );
}

// Quanto costa davvero un'ora: un valore unico per tutti, più quello di ogni dipendente dal Pronostico del Consulente IA
function CostoOrario() {
  const [costo, setCosto] = useCostoOrario();
  const [dipendenti, setDipendenti] = useState<Dipendente[]>([]);
  useEffect(() => {
    supabase.from("budget_voci").select("nome, costo_mese, mensilita, ore_mese, tariffa").eq("anno", 0).eq("tipo", "dipendente").order("ordine")
      .then(({ data }) => setDipendenti((data ?? []) as Dipendente[]));
  }, []);
  const n = (v: unknown) => Number(v) || 0;
  return (
    <section className="riquadro-chiamata">
      <h2>Quanto ti costa un'ora</h2>
      <p className="piccolo">Il costo vero di un'ora di lavoro (stipendio, contributi, furgone…), non il prezzo al cliente. Lo usano <b>Confronta preventivi</b> e il <b>Consulente IA</b> per dirti quanto guadagni.</p>
      <label className="tc-costo">Costo di un'ora
        <span className="tc-euro"><input type="number" inputMode="decimal" min={0} step="0.5" value={costo.euro ?? ""} placeholder="es. 25"
          onChange={(e) => setCosto({ euro: e.target.value === "" ? null : Number(e.target.value) })} /> € / ora</span>
      </label>
      {dipendenti.length > 0 && (
        <>
          <p className="piccolo">Dal <b>Pronostico</b> del Consulente IA, per ogni dipendente:</p>
          <table className="griglia tabella-voci">
            <thead><tr><th>Dipendente</th><th className="destra">Ti costa all'ora</th><th className="destra">Lo vendi a</th><th className="destra">Margine</th></tr></thead>
            <tbody>
              {dipendenti.map((d, i) => {
                const mese = n(d.costo_mese) * (n(d.mensilita) || 12) / 12;
                const ora = n(d.ore_mese) ? mese / n(d.ore_mese) : 0;
                return (
                  <tr key={i}>
                    <td>{d.nome || "Dipendente"}</td>
                    <td className="destra">{ora ? euro(ora) : "—"}</td>
                    <td className="destra">{d.tariffa ? euro(n(d.tariffa)) : "—"}</td>
                    <td className={`destra ${n(d.tariffa) - ora < 0 ? "rosso" : ""}`}>{ora && d.tariffa ? euro(n(d.tariffa) - ora) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
