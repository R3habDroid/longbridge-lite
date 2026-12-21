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
  read cli-server balances, positions and a fixed CNY→USD display rate.
- **Orders**: `/v1/trade/order/today` and `/history` read cli-server orders.
  Submit maps to preview + submit; cancel maps to the canonical cancel endpoint.
  Replace is not supported by the canonical API and reports an error.
- **Watchlist**: `/v1/watchlist/groups` maps to the ctrade CLI's
  `~/.ctrade/watchlist.json`; adding/removing writes that file.
- **Quotes and charts**: the WebSocket quote stream is replaced by a polling
  stream over szmd `/quotes`, `/kline` and `/ticks`. The existing view callbacks
  and chart queries keep their original shapes.
- **Order pushes**: the Longbridge trade WebSocket is replaced by polling the
  canonical order list.
- **Branding**: the title-bar mark/label, login card, footer, window title and
  README use 国信财富（海南）. The upstream Longbridge logo assets remain in the
  tree for the unused upstream modules and tests; the Longbridge website menu
  item was removed.

The Longbridge auth/http/quote-stream modules are left in the tree but are no
longer imported by `main.js`.

## Host and paths

The official Longbridge Lite **v0.6.0** GPUI host was used for the first trial.
That host does not support `${homeDir}` in the manifest or `os.homedir()`, so
this trial manifest grants the test account's directory directly:

```text
/home/claude/.ctrade
```

The server address is read from `~/.ctrade/server`; without that file the
fallback is `http://172.20.2.4:8866`. The manifest also allows only that
host plus loopback. A host rebuilt from the fork's current Cargo.lock
(gpui-kit 0.7.x) can switch the manifest/code to `${homeDir}`/`os.homedir()`
for portability.

For the first trial, the official host release was started with the fork's app
directory:

```sh
LONGBRIDGE_LITE_APP_DIR=/path/to/client-lite/app \
  /path/to/longbridge-lite.app/bin/longbridge-lite
```

On WSL the official host needed `libxkbcommon-x11-0` and `libxcb-xkb1`.

## Known differences / limits

- szmd has current-day minute bars only; the default chart mode is Intraday,
  and 5D/1D remain selectable but show only the available current-day slice
  instead of fabricated history.
- Positions are shown for positive quantities only; Hong Kong / non-A-share
  rows already excluded by cli-server are not displayed.
- The CNY-to-USD conversion is display-only (fixed 0.139).
- Order replace has no canonical counterpart yet.
- The original Longbridge-specific tests still target the unused upstream
  modules; the new boundary has no equivalent test suite yet.
- Host-level naming (binary name, installer, CI, plugin id
  `com.longbridge.desktop-lite`) and upstream GitHub attribution are still
  inherited; a host rebuild/packaging pass is needed before this is a fully
  renamed distribution. The app icon and Linux desktop entry sources have
  already been switched to 国信财富（海南）.
