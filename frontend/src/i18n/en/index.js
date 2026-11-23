// Dictionnaire anglais: textes de l'interface (un fichier par groupe d'écrans) et messages d'erreur du serveur.
import coach1 from "./coach1.js";
import coach2 from "./coach2.js";
import coach3 from "./coach3.js";
import coach4 from "./coach4.js";
import errors, { patterns } from "./errors.js";
import overrides from "./overrides.js";
import player1 from "./player1.js";
import player2 from "./player2.js";
import pub from "./public.js";
import shared from "./shared.js";

export default {
  text: { ...shared, ...pub, ...player1, ...player2, ...coach1, ...coach2, ...coach3, ...coach4, ...errors, ...overrides },
  patterns: patterns ?? [],
};
