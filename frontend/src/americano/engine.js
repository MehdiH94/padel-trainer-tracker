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
function climb(arr, cost) {
  let best = cost(arr), improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        [arr[i], arr[j]] = [arr[j], arr[i]];
        const c = cost(arr);
        if (c < best) { best = c; improved = true; }
        else [arr[i], arr[j]] = [arr[j], arr[i]];
      }
    }
  }
  return best;
}

function bestArrangement(items, cost, tries) {
  let best = items, bestCost = Infinity;
  for (let k = 0; k < tries; k++) {
    const arr = shuffle(items.slice());
    const c = climb(arr, cost);
    if (c < bestCost) { bestCost = c; best = arr; }
  }
  return best;
}

function courtsInPlay(t) {
  return Math.min(t.courts, Math.floor(t.players.length / 4));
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

function makeRound(t) {
  const h = history(t);
  const ids = shuffle(t.players.map(p => p.id));
  const restCount = ids.length - 4 * courtsInPlay(t);
  // Au repos : ceux qui se sont le moins reposés, en évitant deux repos d'affilée.
  ids.sort((x, y) => h.rests[x] - h.rests[y] || h.lastRest.has(x) - h.lastRest.has(y));
  const rest = ids.slice(0, restCount);
  return toRound(bestArrangement(ids.slice(restCount), roundCost(h), 40), rest);
}

// Réoptimise chaque tour en tenant compte de tous les autres, pour équilibrer aussi les adversaires.
function polish(t, passes = 8) {
  for (let k = 0; k < passes; k++) {
    let changed = false;
    t.rounds.forEach((r, i) => {
      const cost = roundCost(history({ players: t.players, rounds: t.rounds.filter((_, j) => j !== i) }));
      const current = r.matches.flatMap(m => [...m.a, ...m.b]);
      const candidate = bestArrangement(current, cost, 10);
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
  const n = t.players.length;
  if (n % 4 === 0 && courtsInPlay(t) === n / 4 && t.rounds.length === 0) {
    // Au-delà de n-1 tours, on enchaîne un nouveau cycle complet avec d'autres associations.
    while (t.rounds.length < count) {
      const ids = shuffle(t.players.map(p => p.id));
      for (const arr of shuffle(cyclicRounds(n)).slice(0, count - t.rounds.length)) {
        t.rounds.push(toRound(arr.map(i => ids[i]), []));
      }
    }
  }
  while (t.rounds.length < count) t.rounds.push(makeRound(t));
  polish(t);
}

const roundMinutes = pts => pts * SECONDS_PER_POINT / 60 + CHANGEOVER_MIN;

// Meilleur couple (tours, points) qui tient dans la durée voulue. On privilégie :
// remplir la durée, un planning équitable (cycles complets de partenaires, ou repos égaux),
// plus de tours plutôt que des matchs plus longs, et des matchs entre 16 et 32 points.
function suggestPlan(n, courts, minutes) {
  const rest = n - 4 * courts;
  const cycle = n - 1;   // tours pour jouer une fois avec chaque partenaire
  let best = null;
  for (let rounds = 1; rounds <= 40; rounds++) {
    for (const pts of POINT_OPTIONS) {
      const total = rounds * roundMinutes(pts);
      if (total > minutes) continue;
      const fair = rest === 0 ? rounds % cycle === 0 : (rest * rounds) % n === 0;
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
function standings(t) {
  const s = {};
  t.players.forEach(p => {
    s[p.id] = { id: p.id, name: p.name, played: 0, won: 0, drawn: 0, lost: 0, pf: 0, pa: 0, form: [] };
  });
  const side = (team, f, a) => team.forEach(id => {
    const x = s[id];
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
  standings, ranked, streak, MEDALS, progress,
};
