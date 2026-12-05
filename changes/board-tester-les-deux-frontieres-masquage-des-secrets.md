bump: patch

### Added
- Boundary tests: mirror (XSS), HTML sanitising, secret-masking variants

### Fixed
- HTML sanitising: a stray quote, `<!-->`, `--!>` or `<-x` no longer lets a script through
- HTML sanitising: `<img/onerror=…>` loses its handler, attribute text is no longer altered
- HTML sanitising: an `<embed>` or `<frame>` no longer erases the rest of the page
