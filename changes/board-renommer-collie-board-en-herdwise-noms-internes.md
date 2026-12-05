bump: major

### Changed
- Collie Board is now Herdwise: app, docs, plugin id `herdr.herdwise`, systemd unit `herdwise`, skill and MCP server `herdwise`
- Settings are `HERDWISE_*`; `COLLIE_BOARD_*` still read, with a deprecation warning
- Agents send `x-herdwise-pane`; `x-collie-pane` still accepted
- The update migrates an existing install: config, `.env` and data move to the new names, links left at the old paths
