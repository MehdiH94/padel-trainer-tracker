// Moteur de l'Americano, repris tel quel de l'application Americano Treffel de Mehdi:
// génération équilibrée des tours, proposition tours/points selon la durée, classement.
const POINT_OPTIONS = [10, 12, 16, 20, 21, 24, 28, 32, 40, 48];
const DURATION_OPTIONS = [60, 90, 120, 150, 180];
// Rythme moyen d'un match d'Americano : environ 2 points par minute, plus le temps de changer de terrain.
const SECONDS_PER_POINT = 30;
const CHANGEOVER_MIN = 2;

// ---------- Utilitaires ----------
const uid = () => Math.random().toString(36).slice(2, 10);
const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Génération des tours ----------
// Compte, pour chaque joueur, ses partenaires, adversaires et tours au repos déjà joués.
function history(t) {
  const partners = {}, opponents = {}, rests = {};
  t.players.forEach(p => { rests[p.id] = 0; });
  t.rounds.forEach(r => {
    r.rest.forEach(id => { rests[id]++; });
    r.matches.forEach(m => {
      inc(partners, pairKey(m.a[0], m.a[1]));
      inc(partners, pairKey(m.b[0], m.b[1]));
      m.a.forEach(x => m.b.forEach(y => inc(opponents, pairKey(x, y))));
    });
  });
  const last = t.rounds[t.rounds.length - 1];
  return { partners, opponents, rests, lastRest: new Set(last ? last.rest : []) };
}

// Coût d'un match : rejouer avec le même partenaire coûte beaucoup plus cher que retrouver un adversaire.
function matchCost(h, a0, a1, b0, b1) {
  const p = (x, y) => (h.partners[pairKey(x, y)] || 0) + 1;
  const o = (x, y) => (h.opponents[pairKey(x, y)] || 0) + 1;
  return 100 * (p(a0, a1) ** 2 + p(b0, b1) ** 2)
    + 10 * (o(a0, b0) ** 2 + o(a0, b1) ** 2 + o(a1, b0) ** 2 + o(a1, b1) ** 2);
}

// Améliore une disposition en échangeant deux éléments tant que le coût baisse.
// `parity`: échanges seulement entre positions de même parité (mixte: hommes aux places paires, femmes aux impaires).
function climb(arr, cost, parity = false) {
  let best = cost(arr), improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        if (parity && (j - i) % 2) continue;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        const c = cost(arr);
        if (c < best) { best = c; improved = true; }
        else [arr[i], arr[j]] = [arr[j], arr[i]];
      }
    }
  }
  return best;
}

// Entrelace deux listes: [a0, b0, a1, b1, ...]
const interleave = (a, b) => a.flatMap((x, i) => [x, b[i]]);

function bestArrangement(items, cost, tries, parity = false) {
  let best = items, bestCost = Infinity;
  for (let k = 0; k < tries; k++) {
    const arr = parity
      ? interleave(shuffle(items.filter((_, i) => i % 2 === 0)), shuffle(items.filter((_, i) => i % 2 === 1)))
      : shuffle(items.slice());
    const c = climb(arr, cost, parity);
    if (c < bestCost) { bestCost = c; best = arr; }
  }
  return best;
}

// ---------- Formats: mixte (chaque équipe = un homme + une femme) et équipes fixes
const isFixe = t => t.mode === 'fixe' && Array.isArray(t.teams) && t.teams.length >= 2;
const isMixte = t => t.gender_format === 'mixte';
const byGender = (t, g) => t.players.filter(p => p.gender === g).map(p => p.id);

function courtsInPlay(t) {
  if (isFixe(t)) return Math.min(t.courts, Math.floor(t.teams.length / 2));
  if (isMixte(t)) return Math.min(t.courts, Math.floor(byGender(t, 'M').length / 2), Math.floor(byGender(t, 'F').length / 2));
  return Math.min(t.courts, Math.floor(t.players.length / 4));
}

// Sépare ceux qui se reposent (les moins reposés d'abord, en évitant deux repos d'affilée) de ceux qui jouent.
function pickRest(ids, count, rests, lastRest) {
  const a = shuffle(ids.slice());
  a.sort((x, y) => rests[x] - rests[y] || lastRest.has(x) - lastRest.has(y));
  return [a.slice(0, count), a.slice(count)];
}

// `arr` liste les joueurs par groupes de 4 : [équipe A, équipe A, équipe B, équipe B, ...]
function toRound(arr, rest) {
  const matches = [];
  for (let i = 0; i < arr.length; i += 4) {
    matches.push({ court: i / 4 + 1, a: [arr[i], arr[i + 1]], b: [arr[i + 2], arr[i + 3]], sa: null, sb: null });
  }
  return { matches, rest };
}

const roundCost = h => arr => {
  let c = 0;
  for (let i = 0; i < arr.length; i += 4) c += matchCost(h, arr[i], arr[i + 1], arr[i + 2], arr[i + 3]);
  return c;
};

// Mixte: au repos à tour de rôle dans chaque genre (le genre en surnombre se repose plus), puis
// chaque match = [homme, femme] contre [homme, femme], partenaires et adversaires équilibrés.
function makeMixteRound(t) {
  const h = history(t), c = courtsInPlay(t);
  const men = byGender(t, 'M'), women = byGender(t, 'F');
  const [restM, playM] = pickRest(men, men.length - 2 * c, h.rests, h.lastRest);
  const [restF, playF] = pickRest(women, women.length - 2 * c, h.rests, h.lastRest);
  return toRound(bestArrangement(interleave(playM, playF), roundCost(h), 40, true), [...restM, ...restF]);
}

// ---------- Équipes fixes: les deux partenaires jouent toujours ensemble, les adversaires tournent
const teamOf = t => {
  const of = {};
  t.teams.forEach(tm => tm.players.forEach(id => { of[id] = tm.id; }));
  return of;
};

function teamHistory(t) {
  const of = teamOf(t), meets = {}, rests = {};
  t.teams.forEach(tm => { rests[tm.id] = 0; });
  const restTeams = r => new Set(r.rest.map(id => of[id]).filter(Boolean));
  t.rounds.forEach(r => {
    restTeams(r).forEach(id => { rests[id]++; });
    r.matches.forEach(m => inc(meets, pairKey(of[m.a[0]], of[m.b[0]])));
  });
  const last = t.rounds[t.rounds.length - 1];
  return { meets, rests, lastRest: last ? restTeams(last) : new Set() };
}

// `order` liste les équipes deux par deux: [A, B, A, B, ...]
function teamRound(t, order, restTeams) {
  const players = id => t.teams.find(tm => tm.id === id).players.slice();
  const matches = [];
  for (let i = 0; i < order.length; i += 2) {
    matches.push({ court: i / 2 + 1, a: players(order[i]), b: players(order[i + 1]), sa: null, sb: null });
  }
  return { matches, rest: restTeams.flatMap(players) };
}

function makeFixeRound(t) {
  const h = teamHistory(t), c = courtsInPlay(t);
  const [rest, play] = pickRest(t.teams.map(tm => tm.id), t.teams.length - 2 * c, h.rests, h.lastRest);
  const cost = arr => {
    let s = 0;
    for (let i = 0; i < arr.length; i += 2) s += ((h.meets[pairKey(arr[i], arr[i + 1])] || 0) + 1) ** 2;
    return s;
  };
  return teamRound(t, bestArrangement(play, cost, 30), rest);
}

// Toutes rondes (méthode du cercle): chaque équipe rencontre chacune des autres une fois; si le nombre est
// impair, une équipe différente se repose à chaque tour.
function circleRounds(ids) {
  const a = ids.length % 2 ? [...ids, null] : ids.slice();
  const n = a.length, out = [];
  for (let r = 0; r < n - 1; r++) {
    const order = [], rest = [];
    for (let i = 0; i < n / 2; i++) {
      const x = a[i], y = a[n - 1 - i];
      if (x == null || y == null) rest.push(x ?? y); else order.push(x, y);
    }
    out.push({ order, rest });
    a.splice(1, 0, a.pop()); // rotation, la première place reste fixe
  }
  return out;
}

function generateFixe(t, count) {
  const c = courtsInPlay(t), T = t.teams.length;
  if (c === Math.floor(T / 2)) {
    // Tous les terrains nécessaires: cycles complets de toutes rondes, dans un ordre différent à chaque cycle
    while (t.rounds.length < count) {
      const lastRest = teamHistory(t).lastRest;
      let cycle;
      for (let k = 0; k < 20; k++) { // évite qu'une équipe au repos en fin de cycle se repose encore au début du suivant
        cycle = shuffle(circleRounds(shuffle(t.teams.map(tm => tm.id))));
        if (!cycle[0].rest.some(id => lastRest.has(id))) break;
      }
      for (const r of cycle.slice(0, count - t.rounds.length)) t.rounds.push(teamRound(t, r.order, r.rest));
    }
  }
  while (t.rounds.length < count) t.rounds.push(makeFixeRound(t));
}

function makeRound(t) {
  if (isFixe(t)) return makeFixeRound(t);
  if (isMixte(t)) return makeMixteRound(t);
  const h = history(t);
  const ids = shuffle(t.players.map(p => p.id));
  const restCount = ids.length - 4 * courtsInPlay(t);
  // Au repos : ceux qui se sont le moins reposés, en évitant deux repos d'affilée.
  ids.sort((x, y) => h.rests[x] - h.rests[y] || h.lastRest.has(x) - h.lastRest.has(y));
  const rest = ids.slice(0, restCount);
  return toRound(bestArrangement(ids.slice(restCount), roundCost(h), 40), rest);
}

// Réoptimise chaque tour en tenant compte de tous les autres, pour équilibrer aussi les adversaires.
function polish(t, passes = 8, parity = false) {
  for (let k = 0; k < passes; k++) {
    let changed = false;
    t.rounds.forEach((r, i) => {
      const cost = roundCost(history({ players: t.players, rounds: t.rounds.filter((_, j) => j !== i) }));
      const current = r.matches.flatMap(m => [...m.a, ...m.b]);
      const candidate = bestArrangement(current, cost, 10, parity);
      if (cost(candidate) < cost(current)) {
        t.rounds[i] = toRound(candidate, r.rest);
        changed = true;
      }
    });
    if (!changed) return;
  }
}

// Planning cyclique pour n multiple de 4 : un tour de base, décalé de +1 à chaque tour (le joueur n-1 reste fixe).
// Bien choisi, il donne en n-1 tours chaque partenaire une fois et chaque adversaire deux fois.
function cyclicRounds(n) {
  const develop = base => [...Array(n - 1)].map((_, r) => base.map(x => (x === n - 1 ? x : (x + r) % (n - 1))));
  const sumSq = o => Object.values(o).reduce((s, v) => s + v * v, 0);
  const cost = base => {
    const p = {}, o = {};
    develop(base).forEach(arr => {
      for (let i = 0; i < arr.length; i += 4) {
        inc(p, pairKey(arr[i], arr[i + 1]));
        inc(p, pairKey(arr[i + 2], arr[i + 3]));
        for (const x of [arr[i], arr[i + 1]]) for (const y of [arr[i + 2], arr[i + 3]]) inc(o, pairKey(x, y));
      }
    });
    return 100 * sumSq(p) + 10 * sumSq(o);
  };
  return develop(bestArrangement([...Array(n).keys()], cost, Math.max(5, Math.round(240 / n))));
}

function generateRounds(t, count) {
  if (isFixe(t)) return generateFixe(t, count);
  const mixte = isMixte(t);
  const n = t.players.length;
  if (!mixte && n % 4 === 0 && courtsInPlay(t) === n / 4 && t.rounds.length === 0) {
    // Au-delà de n-1 tours, on enchaîne un nouveau cycle complet avec d'autres associations.
    while (t.rounds.length < count) {
      const ids = shuffle(t.players.map(p => p.id));
      for (const arr of shuffle(cyclicRounds(n)).slice(0, count - t.rounds.length)) {
        t.rounds.push(toRound(arr.map(i => ids[i]), []));
      }
    }
  }
  while (t.rounds.length < count) t.rounds.push(makeRound(t));
  polish(t, 8, mixte);
}

const roundMinutes = pts => pts * SECONDS_PER_POINT / 60 + CHANGEOVER_MIN;

// Meilleur couple (tours, points) qui tient dans la durée voulue. On privilégie :
// remplir la durée, un planning équitable (cycles complets de partenaires, ou repos égaux),
// plus de tours plutôt que des matchs plus longs, et des matchs entre 16 et 32 points.
// `n`: joueurs (ou équipes en équipes fixes), `opts.cycle`: tours d'un cycle complet, `opts.fair(tours)`: planning équitable.
function suggestPlan(n, courts, minutes, opts = {}) {
  const rest = n - 4 * courts;
  const cycle = opts.cycle ?? n - 1;   // tours pour jouer une fois avec chaque partenaire
  const isFair = opts.fair ?? (rounds => (rest === 0 ? rounds % cycle === 0 : (rest * rounds) % n === 0));
  let best = null;
  for (let rounds = 1; rounds <= 40; rounds++) {
    for (const pts of POINT_OPTIONS) {
      const total = rounds * roundMinutes(pts);
      if (total > minutes) continue;
      const fair = isFair(rounds);
      const score = 100 * total / minutes
        + (fair ? 10 : 0)
        + rounds / 2
        - (rounds > cycle && rounds % cycle ? 8 : 0)
        - 1.5 * Math.max(0, 16 - pts, pts - 32);
      if (!best || score > best.score) best = { rounds, pts, total, fair, score };
    }
  }
  return best || { rounds: 1, pts: POINT_OPTIONS[0], total: roundMinutes(POINT_OPTIONS[0]), fair: false };
}

// ---------- Classement ----------
const firstName = n => String(n).split(' ')[0];
const playerName = (t, id) => (t.players.find(p => p.id === id) || { name: '?' }).name;
const teamName = (t, tm) => tm.players.map(id => playerName(t, id)).join(' & ');

// Une ligne par joueur, ou par équipe en équipes fixes (`players`: ses joueurs, `short`: prénoms pour le podium).
function standings(t) {
  const s = {};
  const row = (id, name, short, players) => ({ id, name, short, players, played: 0, won: 0, drawn: 0, lost: 0, pf: 0, pa: 0, form: [] });
  const fixe = isFixe(t);
  const of = fixe ? teamOf(t) : null;
  if (fixe) t.teams.forEach(tm => { s[tm.id] = row(tm.id, teamName(t, tm), tm.players.map(id => firstName(playerName(t, id))).join(' & '), tm.players); });
  else t.players.forEach(p => { s[p.id] = row(p.id, p.name, firstName(p.name), [p.id]); });
  const side = (team, f, a) => [...new Set(team.map(id => (fixe ? of[id] : id)))].forEach(id => {
    const x = s[id];
    if (!x) return;
    x.played++; x.pf += f; x.pa += a;
    if (f > a) x.won++; else if (f < a) x.lost++; else x.drawn++;
    x.form.push(f > a ? 'W' : f < a ? 'L' : 'D');
  });
  t.rounds.forEach(r => r.matches.forEach(m => {
    if (m.sa == null) return;
    side(m.a, m.sa, m.sb);
    side(m.b, m.sb, m.sa);
  }));
  return Object.values(s).map(x => ({ ...x, diff: x.pf - x.pa, avg: x.played ? x.pf / x.played : 0 }));
}

// Trie (points, puis victoires, puis différence) et attribue le même rang aux ex æquo.
function ranked(t, mode) {
  const main = mode === 'avg' ? x => x.avg : x => x.pf;
  const list = standings(t).sort((a, b) =>
    main(b) - main(a) || b.won - a.won || b.diff - a.diff || a.name.localeCompare(b.name));
  return list.map((x, i) => {
    const prev = list[i - 1];
    const tied = prev && main(prev) === main(x) && prev.won === x.won && prev.diff === x.diff;
    x.rank = tied ? list[i - 1].rank : i + 1;
    return x;
  });
}

// Équipes proposées automatiquement à partir de [{id, gender, level}] (level: plus haut = plus fort, ou null).
// Mixte: un homme + une femme. Avec des niveaux: le plus fort avec le moins fort, pour des équipes équilibrées.
// Sans niveau: dans l'ordre de la liste. Ceux qui restent (nombre impair, genre en surnombre) sont laissés de côté.
function autoPairs(list, mixte = false) {
  const leveled = a => (a.some(p => p.level != null) ? a.slice().sort((x, y) => (y.level ?? -1) - (x.level ?? -1)) : null);
  if (mixte) {
    const men = list.filter(p => p.gender === 'M'), women = list.filter(p => p.gender === 'F');
    const k = Math.min(men.length, women.length);
    const m = leveled(men), w = leveled(women);
    if (m || w) {
      const ms = (m || men).slice(0, k), ws = (w || women).slice(0, k);
      return ms.map((p, i) => [p.id, ws[k - 1 - i].id]);
    }
    return men.slice(0, k).map((p, i) => [p.id, women[i].id]);
  }
  const s = leveled(list), k = Math.floor(list.length / 2);
  if (s) return [...Array(k)].map((_, i) => [s[i].id, s[s.length - 1 - i].id]);
  return [...Array(k)].map((_, i) => [list[2 * i].id, list[2 * i + 1].id]);
}

// Série en cours : +n victoires d'affilée, -n défaites d'affilée.
function streak(form) {
  const last = form[form.length - 1];
  if (!last || last === 'D') return 0;
  let n = 0;
  for (let i = form.length - 1; i >= 0 && form[i] === last; i--) n++;
  return last === 'W' ? n : -n;
}

const MEDALS = ['🥇', '🥈', '🥉'];

function progress(t) {
  const all = t.rounds.flatMap(r => r.matches);
  return { done: all.filter(m => m.sa != null).length, total: all.length };
}

export {
  POINT_OPTIONS, DURATION_OPTIONS, uid, courtsInPlay, makeRound, generateRounds, roundMinutes, suggestPlan,
  standings, ranked, streak, MEDALS, progress, isFixe, isMixte, autoPairs, teamName, teamOf, circleRounds,
};
