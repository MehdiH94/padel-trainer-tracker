# Raw fttlp.com samples (championnat-de-tunisie-de-padel-2026), fetched 2026-12-18

- `oop-<date>-resultat-HAM6654U.json`: POST /tournoi/order-of-play-date/<slug>/<date>,
  `{"court":"","categorie":"","player_licence":"HAM6654U","affichage":"resultat"}`.
  15/12: won 6-0 6-0 (Tour 16 qualif, "Terminé"); 16/12: won without score
  (walkover: `winner` class, no sets, no "Terminé"); 17/12: lost 1-6 5-7.
- `oop-2026-12-15-tableau-HAM6654U.json`: same with `"affichage":"tableau"` (court/time grid;
  the player filter is ignored in this mode).
- `oop-2026-12-17-resultat-court4-U12.json`: court 4, U12 G: contains a match still flagged
  "En cours" + LIVE badge (link /score/match/11733) after the score was final.
- `livescore-match-ajax-11733.json`: GET /livescore/match-ajax/11733 (JSON, winner_team_id null).
- `score-match-11733.html`: GET /score/match/11733 (live page, polls the endpoint above).
- `tableau-588-seniors.json`: GET /tournoi/<slug>/tableau/588 (Seniors draw, `lostSet` on loser sets).
