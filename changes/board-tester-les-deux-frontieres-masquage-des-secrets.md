bump: patch

### Added
- Tests des frontières : miroir (XSS), nettoyage HTML, variantes du masquage des secrets

### Fixed
- Nettoyage HTML : un guillemet isolé, `<!-->`, `--!>` ou `<-x` ne laissent plus passer un script
- Nettoyage HTML : `<img/onerror=…>` perd son gestionnaire, le texte d'un attribut n'est plus altéré
- Nettoyage HTML : un `<embed>` ou `<frame>` n'efface plus le reste de la page
