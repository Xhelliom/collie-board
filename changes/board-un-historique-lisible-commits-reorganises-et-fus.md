bump: minor

### Changed
- Lot: each card enters the lot branch as one readable commit (conventional title + why/what)
- A lot PR of several cards merges by rebase; a single card squashes under a human message
- Rebase merge disallowed on the repo: falls back to squash, noted on the card, no failure
