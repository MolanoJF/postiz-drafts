// Supported WebViews implement these ES2015 and DOM APIs natively.
// Skip twitter-text's legacy polyfills so they cannot patch the Obsidian host.
export const nativeBrowserPolyfills = {
  name: "native-browser-polyfills",
  setup(build) {
    build.onResolve({ filter: /^core-js\/modules\/(?:es6\.[a-z.-]+|web\.dom\.iterable)$/ },
      args => ({ path: args.path, namespace: "native-polyfill" }));
    build.onLoad({ filter: /.*/, namespace: "native-polyfill" }, () => ({ contents: "" }));
  }
};
