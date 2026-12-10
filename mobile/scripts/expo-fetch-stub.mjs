// Headless stub: expo/fetch re-exports the global fetch in node.
export const fetch = (...args) => globalThis.fetch(...args);
