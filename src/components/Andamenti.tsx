import { useEffect, useMemo, useRef } from "react";

// Andamenti mese per mese e previsione dei prossimi 12 mesi, calcolati nel gestionale (senza IA):
// base = lo stesso mese dell'ultimo anno, corretto con la crescita del lavoro e gli aumenti di prezzo impostati.

export type Mese = { fatturato: number; acquisti: number; spese: number; ore: number; interventi: number };
export type Parametri = { crescita: number | null; prezzi: number; fornitori: number; fisse: number };
export const PARAMETRI_BASE: Parametri = { crescita: null, prezzi: 0, fornitori: 3, fisse: 2 };
// Modifiche dello scenario composto con le domande pronte (si sommano alla previsione)
export type Modifiche = { tariffa: number; taglio: number; sconto: number; extraFatturato: number };
export const NESSUNA_MODIFICA: Modifiche = { tariffa: 0, taglio: 0, sconto: 0, extraFatturato: 0 };
export const haModifiche = (m: Modifiche) => !!(m.tariffa || m.taglio || m.sconto || m.extraFatturato);

const NOMI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
const etichetta = (m: string) => `${NOMI[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const sposta = (m: string, k: number) => { const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const somma = (l: Mese[], k: keyof Mese) => l.reduce((t, x) => t + x[k], 0);
const vuoto: Mese = { fatturato: 0, acquisti: 0, spese: 0, ore: 0, interventi: 0 };

export function calcolaPrevisione(storico: Record<string, Mese>, p: Parametri, mod: Modifiche = NESSUNA_MODIFICA) {
  const oggi = new Date();
  const questo = `${oggi.getFullYear()}-${String(oggi.getMonth() + 1).padStart(2, "0")}`;
  const ultimo = sposta(questo, -1); // ultimo mese finito
  const mesiDa = (fine: string, quanti: number) => Array.from({ length: quanti }, (_, i) => sposta(fine, i - quanti + 1));
  const ultimi = mesiDa(ultimo, 12), precedenti = mesiDa(sposta(ultimo, -12), 12);
  const val = (m: string) => storico[m] ?? vuoto;
  const a = ultimi.map(val), b = precedenti.map(val);
  const fa = somma(a, "fatturato"), fb = somma(b, "fatturato");
  const tendenza = fb > 0 ? Math.max(-25, Math.min(25, Math.round((fa / fb - 1) * 100))) : 0;
  const crescita = p.crescita ?? tendenza;
  const futuri = Array.from({ length: 12 }, (_, i) => sposta(ultimo, i + 1));
  const previsti = futuri.map((m) => {
    const base = val(sposta(m, -12));
    const vol = 1 + crescita / 100;
    return {
      mese: m,
      fatturato: Math.round(base.fatturato * vol * (1 + p.prezzi / 100) + base.ore * vol * mod.tariffa + mod.extraFatturato / 12),
      acquisti: Math.round(base.acquisti * vol * (1 + p.fornitori / 100) * (1 - mod.sconto / 100)),
      spese: Math.max(0, Math.round(base.spese * (1 + p.fisse / 100) - mod.taglio / 12)),
    };
  });
  const tot = (l: { fatturato: number; acquisti: number; spese: number }[]) => {
    const f = l.reduce((t, x) => t + x.fatturato, 0), ac = l.reduce((t, x) => t + x.acquisti, 0), sp = l.reduce((t, x) => t + x.spese, 0);
    return { fatturato: f, acquisti: ac, spese: sp, resta: f - ac - sp };
  };
  return {
    ultimo, tendenza, crescita, ultimi, previsti,
    passato: mesiDa(ultimo, 24).map((m) => ({ mese: m, ...val(m) })),
    totaleUltimi: tot(a), totalePrecedenti: tot(b), totalePrevisto: tot(previsti),
    oreUltimi: somma(a, "ore"), orePrecedenti: somma(b, "ore"),
    datiPrecedenti: fb > 0,
  };
}

// Per i costi (inverso) salire è male: rosso; scendere è bene: verde
function Variazione({ ora, prima, inverso }: { ora: number; prima: number; inverso?: boolean }) {
  if (!prima) return null;
  const v = Math.round((ora / prima - 1) * 100);
  const bene = inverso ? v < 0 : v > 0;
  return <span className={`cns-var ${v === 0 ? "" : bene ? "su" : "giu"}`}>{v > 0 ? "▲" : v < 0 ? "▼" : "="} {Math.abs(v)}%</span>;
}

export default function Andamenti({ storico, parametri, onParametri, modifiche = NESSUNA_MODIFICA }: {
  storico: Record<string, Mese>; parametri: Parametri; onParametri: (p: Parametri) => void; modifiche?: Modifiche;
}) {
  // Sul telefono il grafico scorre: si parte dalla parte con la previsione
  const scorri = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = scorri.current; if (el) el.scrollLeft = el.scrollWidth; }, []);
  const pr = useMemo(() => calcolaPrevisione(storico, parametri, modifiche), [storico, parametri, modifiche]);
  const senza = useMemo(() => calcolaPrevisione(storico, parametri), [storico, parametri]);
  const conScenario = haModifiche(modifiche);
  const ts = senza.totalePrevisto;
  const barre = [...pr.passato.map((x) => ({ ...x, previsto: false })), ...pr.previsti.map((x) => ({ ...x, ore: 0, interventi: 0, previsto: true }))];
  const max = Math.max(1, ...barre.map((x) => Math.max(x.fatturato, x.acquisti + x.spese)));
  const W = 900, H = 260, sx = 40, basso = 28, alto = 12, passo = (W - sx) / barre.length, larg = Math.max(4, passo - 4);
  const y = (v: number) => H - basso - (v / max) * (H - basso - alto);
  const tacche = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  const linea = barre.map((x, i) => `${i ? "L" : "M"}${sx + i * passo + passo / 2},${y(x.acquisti + x.spese)}`).join(" ");
  const tu = pr.totaleUltimi, tp = pr.totalePrecedenti, tf = pr.totalePrevisto;
  const campo = (k: keyof Parametri, et: string, aiuto: string) => (
    <label className="cns-param" title={aiuto}>
      <span>{et}</span>
      <span className="cns-param-in">
        <input type="number" step={1} value={parametri[k] ?? ""} placeholder={k === "crescita" ? String(pr.tendenza) : ""}
          onChange={(e) => onParametri({ ...parametri, [k]: e.target.value === "" ? (k === "crescita" ? null : 0) : Number(e.target.value) })} />%
      </span>
      <small>{aiuto}</small>
    </label>
  );

  return (
    <div className="cns-andamenti">
      <div className="cns-tessere">
        <div className="cns-tessera"><span>Fatturato ultimi 12 mesi</span><b>{euro(tu.fatturato)}</b><Variazione ora={tu.fatturato} prima={tp.fatturato} /><small>prima: {euro(tp.fatturato)}</small></div>
        <div className="cns-tessera"><span>Acquisti + spese ultimi 12 mesi</span><b>{euro(tu.acquisti + tu.spese)}</b><Variazione ora={tu.acquisti + tu.spese} prima={tp.acquisti + tp.spese} inverso /><small>prima: {euro(tp.acquisti + tp.spese)}</small></div>
        <div className="cns-tessera"><span>Resta (fatturato − costi)</span><b className={tu.resta < 0 ? "rosso" : ""}>{euro(tu.resta)}</b><Variazione ora={tu.resta} prima={tp.resta} /><small>prima: {euro(tp.resta)}</small></div>
        <div className="cns-tessera prev"><span>Previsione prossimi 12 mesi{conScenario ? " (con lo scenario)" : ""}</span><b>{euro(tf.fatturato)}</b><Variazione ora={tf.fatturato} prima={tu.fatturato} /><small>resta {euro(tf.resta)} ({tf.resta >= tu.resta ? "+" : ""}{euro(tf.resta - tu.resta)})</small></div>
      </div>

      <div className="cns-grafico">
        <div className="cns-legenda">
          <span><i className="q fatt" /> Fatturato</span><span><i className="q prev" /> Previsione</span><span><i className="l" /> Acquisti + spese</span>
        </div>
        <div className="cns-scorri" ref={scorri}><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Fatturato e costi mese per mese, con la previsione dei prossimi 12 mesi">
          {tacche.map((t, i) => (
            <g key={i}><line x1={sx} x2={W} y1={y(t)} y2={y(t)} className="griglia" />
              <text x={sx - 6} y={y(t) + 4} textAnchor="end" className="asse">{t >= 1000 ? `${Math.round(t / 1000)}k` : Math.round(t)}</text></g>
          ))}
          <line x1={sx + 24 * passo} x2={sx + 24 * passo} y1={alto} y2={H - basso} className="oggi" />
          <text x={sx + 24 * passo + 4} y={alto + 10} className="asse">previsione →</text>
          {barre.map((x, i) => (
            <g key={x.mese}>
              <rect x={sx + i * passo + 2} y={y(x.fatturato)} width={larg} height={Math.max(0, H - basso - y(x.fatturato))} rx={3} className={x.previsto ? "prev" : "fatt"}>
                <title>{`${etichetta(x.mese)}${x.previsto ? " (previsione)" : ""}\nFatturato: ${euro(x.fatturato)}\nAcquisti: ${euro(x.acquisti)}\nSpese: ${euro(x.spese)}\nResta: ${euro(x.fatturato - x.acquisti - x.spese)}`}</title>
              </rect>
              {i % 3 === 0 && <text x={sx + i * passo + passo / 2} y={H - 8} textAnchor="middle" className="asse">{etichetta(x.mese)}</text>}
            </g>
          ))}
          <path d={linea} className="costi" />
        </svg></div>
        <p className="piccolo">Tocca o passa sopra una barra per i numeri del mese.</p>
      </div>

      <h3 className="cns-sotto">Imposta la previsione del prossimo anno</h3>
      <div className="cns-parametri">
        {campo("crescita", "Crescita del lavoro", `Vuoto = la tendenza dell'ultimo anno (${pr.tendenza > 0 ? "+" : ""}${pr.tendenza}%)`)}
        {campo("prezzi", "Aumento dei tuoi prezzi", "Tariffe e listino ai clienti")}
        {campo("fornitori", "Aumento prezzi fornitori", "Quanto rincarano i materiali")}
        {campo("fisse", "Aumento spese fisse", "Affitti, mezzi, bollette, assicurazioni…")}
      </div>
      {!pr.datiPrecedenti && <p className="piccolo">Ci sono pochi dati dell'anno prima: la tendenza è messa a 0%. Imposta tu la crescita che ti aspetti.</p>}

      <div className="cns-scorri">
        <table className="cns-tabella">
          <thead><tr><th></th><th>12 mesi prima</th><th>Ultimi 12 mesi</th><th>Previsione</th>{conScenario && <th className="scen">Con lo scenario</th>}</tr></thead>
          <tbody>
            {([["Fatturato", "fatturato"], ["Acquisti dai fornitori", "acquisti"], ["Spese aziendali", "spese"], ["Resta", "resta"]] as const).map(([et, k]) => (
              <tr key={k} className={k === "resta" ? "tot" : ""}><td>{et}</td><td>{euro(tp[k])}</td><td>{euro(tu[k])}</td><td>{euro(ts[k])}</td>{conScenario && <td className="scen">{euro(tf[k])} <Variazione ora={tf[k]} prima={ts[k]} inverso={k === "acquisti" || k === "spese"} /></td>}</tr>
            ))}
            <tr><td>Ore lavorate</td><td>{Math.round(pr.orePrecedenti).toLocaleString("it-IT")}</td><td>{Math.round(pr.oreUltimi).toLocaleString("it-IT")}</td><td>—</td>{conScenario && <td className="scen">—</td>}</tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
