(function () {
  "use strict";

  const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

  function getCsrfToken() {
    return (
      document
        .querySelector('meta[name="csrf-token"]')
        ?.getAttribute("content") || ""
    );
  }

  window.getCsrfToken = getCsrfToken;

  const originalFetch = window.fetch.bind(window);

  window.fetch = function (input, init = {}) {
    const requestMethod =
      init.method ||
      (input instanceof Request ? input.method : "GET");

    const method = requestMethod.toUpperCase();

    if (SAFE_METHODS.has(method)) {
      return originalFetch(input, init);
    }

    let url;

    try {
      url = new URL(
        input instanceof Request ? input.url : input,
        window.location.href
      );
    } catch (error) {
      return originalFetch(input, init);
    }

    if (url.origin !== window.location.origin) {
      return originalFetch(input, init);
    }

    const headers = new Headers(
      input instanceof Request ? input.headers : undefined
    );

    new Headers(init.headers || {}).forEach((value, key) => {
      headers.set(key, value);
    });

    const token = getCsrfToken();

    if (token) {
      headers.set("X-CSRF-Token", token);
    }

    return originalFetch(input, {
      ...init,
      headers,
      credentials: init.credentials || "same-origin",
    });
  };
})();