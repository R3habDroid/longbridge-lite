# CTrade data integration (trial fork)

This branch keeps the Longbridge Lite shell, GPUI host and view code, replaces
the external data boundary with ctrade, and carries the 国信财富（海南）brand
into the visible application and README.

## What changed

- **Login**: the Longbridge OAuth device flow is replaced by a window login
  form (KCBP/ATP, customer id, trading password). The form posts to
  `POST /api/v1/auth/login` on cli-server and keeps the returned session token
  in the shell's localStorage.
- **Account**: `/v1/asset/account`, `/v1/asset/stock`, `/v1/asset/exchange_rates`
  read cli-server balances and positions and present the CNY account directly.
- **Orders**: `/v1/trade/order/today` and `/history` read cli-server orders.
  Submit maps to preview + submit; cancel maps to the canonical cancel endpoint.
  Replace is not supported by the canonical API and reports an error.
- **Watchlist**: `/v1/watchlist/groups` maps to the ctrade CLI's
  `~/.ctrade/watchlist.json`; adding/removing writes that file.
- **Quotes and charts**: the WebSocket quote stream is replaced by a polling
  stream over szmd `/quotes`, `/kline`, `/ticks` and `/intraday`. The existing
  view callbacks and chart queries keep their original shapes.
- **Offline app assets**: `omarchy-ui` is vendored under
  `app/vendor/omarchy-ui` (upstream commit `8def542`) and exposed through
  `app/omarchy-ui.js`. The manifest no longer declares a Git dependency, so
  startup does not clone or fetch from GitHub.
- **Windows host**: release builds use the Windows GUI subsystem, so the
  desktop client does not open a console window.
- **Intraday granularity**: `/intraday` returns the finest current-day series
  szmd has: tick history when the feed delivers executions, otherwise an L1
  snapshot fallback at the configured interval. The client merges minute
  `/kline` history before the first fine point and refreshes every 30 seconds.
  An older szmd without the endpoint (or one with no data yet) falls back to
  the one-minute chart. The test UMS does not push executions, so it exercises
  the L1 fallback rather than ticks.
- **Order pushes**: the Longbridge trade WebSocket is replaced by polling the
  canonical order list.
- **Order ticket**: the price field now starts empty and shows the last price
  and daily limits as a hint. Validation rejects prices outside those limits
  before review, and the HTTP adapter repeats the guard before preview. This
  avoids typing onto a prefilled value and sending an above-limit price to the
  broker.
- **Watchlist add**: symbol resolution checks the exact requested market first
  (falling back to search only with the same market), rejects unknown symbols
  before writing the file, and deduplicates entries. Exact quote lookup also
  covers indices and funds that the search table omits.
- **Branding**: the title-bar mark/label, login card, footer, window title and
  README use 国信财富（海南）. The upstream Longbridge logo assets remain in the
  tree for the unused upstream modules and tests; the Longbridge website menu
  item was removed.

The Longbridge auth/http/quote-stream modules are left in the tree but are no
longer imported by `main.js`.

## Host and paths

The fork now builds its host against **gpui-shell 0.8.1** (the app manifest's
`shell-version` is the minimum 0.8.0). That version exposes
`${homeDir}` in the manifest and `os.homedir()` to the script, so the ctrade
directory is resolved per user: `~/.ctrade` on Linux/macOS and
`%USERPROFILE%\.ctrade` on Windows. The manifest grants that directory and the
plugin directory only, and the network allowlist remains the cli-server host
plus loopback.

The server address is read from that `.ctrade/server` file; without it the
fallback is `http://172.20.2.4:8866`. The host's own storage now comes from
gpui-shell's platform data directory (`set_bundle_id`), not the hardcoded
XDG/HOME path the old host used, which also fixes Windows app-data lookup.

For a source run:

```sh
GUOSEN_WEALTH_APP_DIR=/path/to/client-lite/app \
  /path/to/guosen-wealth.app/bin/guosen-wealth
```

On WSL the Linux host needs `libxkbcommon-x11-0` and `libxcb-xkb1`.

## Known differences / limits

- szmd has current-day minute bars only; the default chart mode is Intraday,
  and 5D/1D remain selectable but show only the available current-day slice
  instead of fabricated history.
- Positions are shown for positive quantities only; Hong Kong / non-A-share
  rows already excluded by cli-server are not displayed.
- Portfolio amounts are CNY. The account, cash, buying power, P/L and
  allocation are shown in CNY directly; the old CNY-to-USD display conversion
  was removed.
- Order replace has no canonical counterpart yet.
- The original Longbridge-specific tests still target the unused upstream
  modules; the new boundary has no equivalent test suite yet.
- The binary, installers, CI artifact names and plugin id
  (`com.guosenwealth.desktop`) are now guosen-wealth / 国信财富（海南）; the
  GitHub repository itself remains `R3habDroid/longbridge-lite`.
- The v0.7.0 Windows x86_64 package was built and smoke-checked by GitHub
  Actions (`--check-resources` and installer parsing). The Windows UI itself
  still needs an interactive pass on a real Windows desktop.
