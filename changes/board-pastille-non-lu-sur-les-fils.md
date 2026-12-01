bump: minor

### Added
- Pastille de commentaires non lus sur la tuile d'une carte, l'onglet « Fil » du projet et l'entrée Projets / le projet épinglé de la navigation
- Ouvrir le fil le marque lu sur cette machine (table locale `thread_read`, jamais journalisée) ; ses propres messages ne comptent pas
- `GET /api/cards` renvoie `unread` par fil (carte ou `repo:<chemin>`)
