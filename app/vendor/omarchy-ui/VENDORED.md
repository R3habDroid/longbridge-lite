# Vendored omarchy-ui

Source: https://github.com/huacnlee/omarchy-ui
Commit: 8def54298bda03b8d481436e62b5885af4eed674

Only the runtime `src/` files (plus the upstream LICENSE) are kept here.
`app/omarchy-ui.js` re-exports this copy so gpui-shell's resolver does not need
to fetch a Git dependency at application load time. The package is MIT licensed.
