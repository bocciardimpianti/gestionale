import ElencoProgetti from "./pages/ElencoProgetti";
import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import Login from "./pages/Login";
import DueFattori from "./pages/DueFattori";
import CambioPassword from "./pages/CambioPassword";
import Utenti from "./pages/admin/Utenti";
import Registro from "./pages/admin/Registro";
import DirittoChiamata from "./pages/admin/DirittoChiamata";
import TariffeCosti from "./pages/admin/TariffeCosti";
import MaterialiTecnici from "./pages/admin/MaterialiTecnici";
import ImpiantiTipo from "./pages/admin/ImpiantiTipo";
import PreventivoGuidato from "./pages/PreventivoGuidato";
import PreventivoImpaginato from "./pages/PreventivoImpaginato";
import Dashboard from "./pages/Dashboard";
import Layout from "./Layout";
import PaginaArchivio from "./pages/PaginaArchivio";
import { ARCHIVI } from "./archivi";
import Agenda from "./pages/Agenda";
import ContiClienti from "./pages/ContiClienti";
import ConfrontaPreventivi from "./pages/ConfrontaPreventivi";
import Consulente from "./pages/Consulente";
import Controlli from "./pages/Controlli";
import Bacheca from "./pages/Bacheca";
import { seguiTastiera } from "./telefono";
import "./styles.css";
import CercaOvunque from "./pages/CercaOvunque";
import { controllaAggiornamenti } from "./aggiornamento";
import { applicaAspetto } from "./aspetto";

applicaAspetto();
seguiTastiera();
controllaAggiornamenti();

function App() {
  const { stato, esci } = useAuth();

  switch (stato) {
    case "caricamento":
      return <div className="schermo-accesso">Caricamento…</div>;
    case "anonimo":
      return <Login />;
    case "mfa_attivazione":
      return <DueFattori attivazione />;
    case "mfa_verifica":
      return <DueFattori attivazione={false} />;
    case "cambio_password":
      return <CambioPassword />;
    case "disattivato":
      return (
        <div className="schermo-accesso">
          <div className="riquadro">
            <p>Il tuo account è disattivato. Contatta l'amministratore.</p>
            <button onClick={esci}>Esci</button>
          </div>
        </div>
      );
  }

  return (
    <HashRouter>
      <Struttura />
    </HashRouter>
  );
}

function Struttura() {
  const { profilo, puo } = useAuth();
  const admin = profilo?.ruolo === "admin";

  return (
    <Layout>
      <Routes>
        <Route path="/" element={puo("home", "vedere") ? <Dashboard /> : <Benvenuto />} />
        <Route path="/s/:chiave" element={<PaginaSezione />} />
        <Route path="/cerca" element={<CercaOvunque />} />
        {admin && <Route path="/admin/utenti" element={<Utenti />} />}
        {admin && <Route path="/admin/registro" element={<Registro />} />}
        {admin && <Route path="/admin/chiamata" element={<DirittoChiamata />} />}
        {admin && <Route path="/admin/tariffe" element={<TariffeCosti />} />}
        {admin && <Route path="/admin/materiali-tecnici" element={<MaterialiTecnici />} />}
        {admin && <Route path="/admin/impianti-tipo" element={<ImpiantiTipo />} />}
        {puo("preventivi", "creare") && <Route path="/preventivo-guidato" element={<PreventivoGuidato />} />}
        {puo("preventivi", "creare") && <Route path="/preventivo-impaginato" element={<PreventivoImpaginato />} />}
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Layout>
  );
}

function Benvenuto() {
  const { profilo } = useAuth();
  return (
    <>
      <h2>Benvenuto, {profilo?.nome || profilo?.email}</h2>
      <p>Seleziona una sezione dal menu.</p>
    </>
  );
}

// Segnaposto: ogni sezione verrà ricostruita fedelmente dalle schermate del programma originale
function PaginaSezione() {
  const { chiave = "" } = useParams();
  const { sezioni, puo } = useAuth();
  const sezione = sezioni.find((s) => s.chiave === chiave);
  if (!sezione || !puo(chiave, "vedere")) return <p className="errore">Non hai accesso a questa sezione.</p>;
  if (ARCHIVI[chiave]) return <PaginaArchivio key={chiave} cfg={ARCHIVI[chiave]} />;
  if (chiave === "agenda") return <Agenda />;
  if (chiave === "conti_clienti") return <ContiClienti />;
  if (chiave === "confronta_preventivi") return <ConfrontaPreventivi />;
  if (chiave === "consulente") return <Consulente />;
  if (chiave === "controlli") return <Controlli />;
  if (chiave === "bacheca") return <Bacheca />;
  if (chiave === "preventivi_fornitori") return <ElencoProgetti key={chiave} preventivi />;
  if (chiave === "progetti_documenti") return <ElencoProgetti key={chiave} preventivi={false} />;
  return (
    <>
      <h2>{sezione.etichetta}</h2>
      <p className="piccolo">Sezione in preparazione: verrà ricreata dalle schermate del programma originale.</p>
    </>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>,
);
