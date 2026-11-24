// Réserver sans compte (/reserver): l'écran Réserver des joueurs, avec les données publiques. Choisir un créneau,
// rejoindre un groupe ou demander une place: on propose alors de se connecter ou de créer un compte, puis on revient
// sur Réserver avec les mêmes choix (filtres gardés dans « book-filters », setNext("/#/book")).
import { useState } from "react";
import { setNext } from "./api.js";
import { GoogleProfile } from "./GoogleSignIn.jsx";
import { Book, GuestCtx } from "./PlayerBook.jsx";
import { AccountAsk, Shell } from "./Public.jsx";

const VISITOR = { can_book: true, wallets: [], favorites: { coach_ids: [], clubs: [] }, pref_kinds: ["individuel", "duo", "groupe"], email_verified: true };

export default function GuestBook() {
  const [ask, setAsk] = useState(false);
  const [google, setGoogle] = useState(null);
  if (google) return <GoogleProfile data={google} onCancel={() => setGoogle(null)} />;
  const need = () => { setNext("/#/book"); setAsk(true); };
  return (
    <Shell>
      <GuestCtx.Provider value={need}>
        <div className="guest-book"><Book me={VISITOR} reload={() => {}} go={() => {}} /></div>
      </GuestCtx.Provider>
      {ask && <AccountAsk onClose={() => setAsk(false)} onGoogle={setGoogle} />}
    </Shell>
  );
}
