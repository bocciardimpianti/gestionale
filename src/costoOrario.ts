import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { usePreferenza } from "./preferenze";

// Costo di un'ora di lavoro (quanto costa all'azienda): unico per tutti, salvato nelle impostazioni ("costo_orario").
// Finché non è impostato lì si usa quello scritto prima in Confronta preventivi (preferenza dell'utente).
let ricordato: number | null | undefined;
const ascoltatori = new Set<(v: number | null) => void>();

export function useCostoOrario(): [{ euro: number | null }, (v: { euro: number | null }) => void] {
  const [vecchio, setVecchio] = usePreferenza<{ euro: number | null }>("confronto_costo_orario", { euro: null });
  const [valore, setValore] = useState<number | null | undefined>(ricordato);
  useEffect(() => {
    ascoltatori.add(setValore);
    if (ricordato === undefined) {
      supabase.from("impostazioni").select("valore").eq("chiave", "costo_orario").maybeSingle().then(({ data }) => {
        const v = (data?.valore as { euro?: number | null } | null)?.euro;
        ricordato = typeof v === "number" ? v : null;
        ascoltatori.forEach((f) => f(ricordato!));
      });
    }
    return () => { ascoltatori.delete(setValore); };
  }, []);
  const euro = valore ?? vecchio.euro ?? null;
  const imposta = (v: { euro: number | null }) => {
    ricordato = v.euro;
    ascoltatori.forEach((f) => f(v.euro));
    setVecchio(v);
    // Solo gli amministratori possono scriverlo per tutti; per gli altri resta nella loro preferenza
    supabase.from("impostazioni").upsert({ chiave: "costo_orario", valore: { euro: v.euro } }).then(() => {});
  };
  return [{ euro }, imposta];
}
