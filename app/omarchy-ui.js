// Runtime compatibility entry for the vendored package. gpui-shell resolves a
// bare `omarchy-ui` import to this file, so the app never needs network access
// to fetch the dependency at load time.
export * from "./vendor/omarchy-ui/src/index.js";
