const crypto = require("crypto");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const escapeAttr = (value) => String(value).replace(/"/g, "&quot;");

const tokensMatch = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  return bufferA.length === bufferB.length && crypto.timingSafeEqual(bufferA, bufferB);
};

/**
 * Adds the token to every <form method="post"> that is rendered through
 * res.render() so that existing EJS templates stay unchanged.
 *  - normal forms     -> hidden <input name="_csrf">
 *  - multipart forms  -> ?_csrf=... appended to the action (the body is not
 *                        parsed yet when the token is verified)
 * It also adds <meta name="csrf-token"> and the fetch() wrapper script.
 */
const injectToken = (html, token) => {
  if (typeof html !== "string") return html;

  let output = html.replace(/<form\b([^>]*)>/gi, (match, attributes) => {
    if (!/method\s*=\s*["']?post/i.test(attributes)) return match;

    if (/enctype\s*=\s*["']?multipart\/form-data/i.test(attributes)) {
      if (/action\s*=\s*["'][^"']*_csrf=/i.test(attributes)) return match;
      const updated = attributes.replace(
        /action\s*=\s*(["'])([^"']*)\1/i,
        (_m, quote, url) =>
          `action=${quote}${url}${url.includes("?") ? "&" : "?"}_csrf=${encodeURIComponent(token)}${quote}`
      );
      return `<form${updated}>`;
    }

    return `${match}<input type="hidden" name="_csrf" value="${escapeAttr(token)}">`;
  });

  if (/<\/head>/i.test(output) && !output.includes('name="csrf-token"')) {
    output = output.replace(
      /<\/head>/i,
      `  <meta name="csrf-token" content="${escapeAttr(token)}">\n  <script src="/js/csrf.js"></script>\n</head>`
    );
  }

  return output;
};

const csrfProtection = (req, res, next) => {
  if (!req.session) return next(new Error("Session middleware must run before CSRF protection."));

  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }

  const token = req.session.csrfToken;
  res.locals.csrfToken = token;

  // Inject the token into every rendered page
  const originalRender = res.render.bind(res);
  res.render = (view, options, callback) => {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }

    originalRender(view, options || {}, (error, html) => {
      if (error) return callback ? callback(error) : next(error);
      const output = injectToken(html, token);
      return callback ? callback(null, output) : res.send(output);
    });
  };

  if (SAFE_METHODS.has(req.method)) return next();

  // Signing out must always work, even from a stale page whose token expired.
  if (req.path === "/logout" || req.path === "/admin/logout") return next();

  const submitted =
    req.headers["x-csrf-token"] ||
    (req.body && typeof req.body === "object" ? req.body._csrf : undefined) ||
    req.query?._csrf;

  if (tokensMatch(submitted, token)) {
    if (req.body && typeof req.body === "object") delete req.body._csrf;
    return next();
  }

  const wantsJson =
    req.xhr ||
    req.headers.accept?.includes("application/json") ||
    req.headers["content-type"]?.includes("application/json") ||
    Boolean(req.headers["x-csrf-token"]);

  if (wantsJson) {
    return res.status(403).json({
      success: false,
      message: "Your session security token is invalid or expired. Please refresh the page and try again.",
    });
  }

  // Normal form post: friendly page instead of raw text
  return res.status(403).render("errors/403", {
    message:
      "Your session security check failed — the page was probably open for too long. Please go back, refresh the page and try again.",
    homeUrl: req.path.startsWith("/admin") ? "/admin/dashboard" : "/",
    homeLabel: req.path.startsWith("/admin") ? "BACK TO DASHBOARD" : "BACK TO HOME",
  });
};

module.exports = { csrfProtection, injectToken };