bump: minor

### Changed
- Un `Host` inconnu est refusé par défaut (DNS rebinding) ; le nom tailnet de la machine, lu au démarrage, reste accepté ; `COLLIE_BOARD_ANY_HOST=1` désactive le refus
- `COLLIE_BOARD_TRUSTED_USER` réglé : une requête non loopback sans `Tailscale-User-Login` est refusée
- Le texte tapé dans un terminal perd ses caractères de contrôle, quelle que soit sa longueur ou le programme

### Fixed
- La route qui fixe la gate d'un dépôt répond 403 à un pane d'agent
- `react-router` monté à 7.18.7 (vulnérabilités corrigées en 7.18.2)
