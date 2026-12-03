bump: patch

### Added
- Appel en direct : état « Réfléchit… » (plein écran et réduit) tant que la réponse manque, et la voix le dit vers 8 s puis au plus toutes les 20 s

### Fixed
- La ligne `[vocal]` porte la commande de réponse : un agent qui n'a pas lu le skill répond quand même à la voix
- Un tour fini sans réponse vocale est résumé à voix haute depuis la vue de l'agent
- Une relance (« et alors ? ») pendant l'attente n'est plus renvoyée comme une nouvelle question
