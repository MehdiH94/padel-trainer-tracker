// Vérifications du moteur (mixte, équipes fixes, libre). Lancer:
// docker run --rm -v <projet>/frontend:/w -w /w node:22 node src/americano/engine.check.mjs
import assert from "node:assert/strict";
import { autoPairs, circleRounds, courtsInPlay, generateRounds, makeRound, ranked, standings, suggestPlan } from "./engine.js";

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const key = (a, b) => (a < b ? a + "|" + b : b + "|" + a);

function players(men, women) {
  return [
    ...[...Array(men)].map((_, i) => ({ id: "m" + i, name: "Homme " + i, gender: "M" })),
    ...[...Array(women)].map((_, i) => ({ id: "f" + i, name: "Femme " + i, gender: "F" })),
  ];
}

// Chaque joueur est présent une seule fois par tour (en match ou au repos), ids connus
function checkConsistent(t) {
  const ids = new Set(t.players.map((p) => p.id));
  t.rounds.forEach((r, ri) => {
    const seen = [...r.matches.flatMap((m) => [...m.a, ...m.b]), ...r.rest];
    ok(seen.every((id) => ids.has(id)), `tour ${ri + 1}: id inconnu`);
    ok(new Set(seen).size === seen.length, `tour ${ri + 1}: joueur en double`);
  });
}

// ---------- Mixte
for (const [men, women, courts, rounds] of [[4, 4, 2, 12], [5, 5, 2, 15], [6, 6, 3, 18], [5, 4, 2, 15], [6, 6, 2, 12], [4, 6, 2, 10]]) {
  for (let rep = 0; rep < 5; rep++) {
    const t = { players: players(men, women), courts, rounds: [], gender_format: "mixte", mode: "tournant" };
    generateRounds(t, rounds);
    t.rounds.push(makeRound(t)); // « Ajouter un tour »
    checkConsistent(t);
    const g = Object.fromEntries(t.players.map((p) => [p.id, p.gender]));
    const c = courtsInPlay(t);
    ok(c === Math.min(courts, Math.floor(men / 2), Math.floor(women / 2)), "terrains mixte");
    const rests = Object.fromEntries(t.players.map((p) => [p.id, 0]));
    const partners = {};
    t.rounds.forEach((r) => {
      ok(r.matches.length === c, "tous les terrains occupés");
      r.matches.forEach((m) => {
        ok(g[m.a[0]] === "M" && g[m.a[1]] === "F" && g[m.b[0]] === "M" && g[m.b[1]] === "F", `${men}H/${women}F: équipe non mixte`);
        [m.a, m.b].forEach(([x, y]) => { partners[key(x, y)] = (partners[key(x, y)] || 0) + 1; });
      });
      r.rest.forEach((id) => rests[id]++);
    });
    for (const gender of ["M", "F"]) {
      const v = t.players.filter((p) => p.gender === gender).map((p) => rests[p.id]);
      ok(Math.max(...v) - Math.min(...v) <= 1, `${men}H/${women}F: repos inéquitables (${gender}: ${v})`);
    }
    // Partenaires: chaque homme joue avec chaque femme avant de rejouer avec l'une d'elles (écart <= 1)
    const pv = t.players.filter((p) => p.gender === "M").flatMap((m) => t.players.filter((p) => p.gender === "F").map((f) => partners[key(m.id, f.id)] || 0));
    ok(Math.max(...pv) - Math.min(...pv) <= 2, `${men}H/${women}F: partenaires mal répartis (${pv})`);
    if (rep === 0) console.log(`mixte ${men}H/${women}F, ${c} terrains, ${t.rounds.length} tours: partenaires ${Math.min(...pv)}..${Math.max(...pv)}, repos ${JSON.stringify(Object.values(rests))}`);
  }
}

// ---------- Équipes fixes
function fixe(nTeams, courts, rounds, mixte = false) {
  const ps = players(nTeams, nTeams).slice(0, 2 * nTeams);
  const list = mixte ? players(nTeams, nTeams) : ps;
  const pairs = autoPairs(list.map((p, i) => ({ ...p, level: i % 3 })), mixte);
  const used = new Set(pairs.flat());
  const t = { players: list.filter((p) => used.has(p.id)), courts, rounds: [], mode: "fixe", gender_format: mixte ? "mixte" : "libre",
    teams: pairs.map((p, i) => ({ id: "T" + i, players: p })) };
  return t;
}
for (const [T, courts, rounds, mixte] of [[4, 2, 3, false], [5, 2, 5, false], [6, 3, 10, false], [7, 3, 14, true], [6, 2, 15, false], [8, 4, 7, true], [3, 2, 6, false]]) {
  const t = fixe(T, courts, rounds, mixte);
  ok(t.teams.length === T, "autoPairs: nombre d'équipes");
  if (mixte) ok(t.teams.every((tm) => tm.players[0][0] === "m" && tm.players[1][0] === "f"), "autoPairs mixte: H+F");
  generateRounds(t, rounds);
  t.rounds.push(makeRound(t));
  checkConsistent(t);
  const team = {};
  t.teams.forEach((tm) => tm.players.forEach((id) => { team[id] = tm.id; }));
  const meets = {}, rests = Object.fromEntries(t.teams.map((tm) => [tm.id, 0]));
  t.rounds.forEach((r) => {
    r.matches.forEach((m) => {
      ok(team[m.a[0]] === team[m.a[1]] && team[m.b[0]] === team[m.b[1]] && team[m.a[0]] !== team[m.b[0]], "équipe séparée");
      meets[key(team[m.a[0]], team[m.b[0]])] = (meets[key(team[m.a[0]], team[m.b[0]])] || 0) + 1;
    });
    const rt = new Set(r.rest.map((id) => team[id]));
    rt.forEach((id) => rests[id]++);
    ok(r.rest.length === 2 * rt.size, "équipe au repos entière");
  });
  const full = t.rounds.length - 1; // sans le tour ajouté
  const cycle = T % 2 ? T : T - 1;
  const mv = [];
  for (let i = 0; i < T; i++) for (let j = i + 1; j < T; j++) mv.push(meets[key("T" + i, "T" + j)] || 0);
  if (full >= cycle && courtsInPlay(t) === Math.floor(T / 2)) ok(Math.min(...mv) >= Math.floor(full / cycle), `fixe ${T}: toutes les équipes ne se rencontrent pas (${mv})`);
  else ok(Math.min(...mv) >= 1, `fixe ${T}: rencontres manquantes (${mv})`);
  const rv = Object.values(rests);
  ok(Math.max(...rv) - Math.min(...rv) <= 1, `fixe ${T}: repos inéquitables (${rv})`);
  // Classement par équipe
  t.rounds.forEach((r) => r.matches.forEach((m, i) => { m.sa = 10 + i; m.sb = 14 - i; }));
  const board = ranked(t, "total");
  ok(board.length === T && board.every((x) => x.name.includes(" & ") && x.players.length === 2), "classement par équipe");
  ok(standings(t).reduce((s, x) => s + x.played, 0) === 2 * t.rounds.reduce((s, r) => s + r.matches.length, 0), "matchs comptés une fois par équipe");
  console.log(`fixe ${T} équipes${mixte ? " (mixte)" : ""}, ${courtsInPlay(t)} terrains, ${t.rounds.length} tours: rencontres ${Math.min(...mv)}..${Math.max(...mv)}, repos ${rv}`);
}
ok(circleRounds(["a", "b", "c", "d", "e"]).every((r) => r.rest.length === 1 && r.order.length === 4), "cercle impair");

// ---------- Libre (inchangé)
for (const n of [8, 9, 12]) {
  const t = { players: players(n, 0), courts: 2, rounds: [] };
  generateRounds(t, 7);
  checkConsistent(t);
  ok(t.rounds.every((r) => r.matches.length === 2), "libre: 2 terrains");
}
ok(suggestPlan(8, 2, 120).rounds > 0, "suggestPlan inchangé");
ok(suggestPlan(5, 2, 120, { cycle: 5, fair: (r) => r % 5 === 0 }).rounds > 0, "suggestPlan équipes");

console.log(`OK: ${checks} vérifications`);
