/**
 * Finds route handlers that are undefined BEFORE the server starts.
 *
 *   node scripts/checkRoutes.js
 *
 * Express crashes with "argument handler must be a function" when a route file
 * uses a controller function or middleware that the imported file does not
 * export (usually an old copy of that file). This script names the route line,
 * the file that is missing the function and the function itself.
 * It does not need MongoDB or a .env file.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const ROUTE_FILES = [
  "routes/user/authRoutes.js",
  "routes/user/userRoutes.js",
  "routes/user/addressRoutes.js",
  "routes/admin/adminRoutes.js",
];

let problems = 0;
const report = (message) => {
  problems += 1;
  console.log("  ✗ " + message);
};

for (const routeFile of ROUTE_FILES) {
  console.log(`\n${routeFile}`);
  const fullPath = path.join(ROOT, routeFile);

  if (!fs.existsSync(fullPath)) {
    report("file is missing");
    continue;
  }

  const source = fs.readFileSync(fullPath, "utf8");
  const lines = source.split("\n");
  const dir = path.dirname(fullPath);

  // 1. every require("./...") must resolve and load
  const modules = {}; // variable name -> loaded module
  const requireRegex = /const\s+(\{[^}]+\}|\w+)\s*=\s*require\("(\.[^"]+)"\)/g;
  let match;

  while ((match = requireRegex.exec(source))) {
    const [, binding, relative] = match;
    const line = source.slice(0, match.index).split("\n").length;
    let loaded;

    try {
      loaded = require(path.resolve(dir, relative));
    } catch (error) {
      const missing = /Cannot find module/.test(error.message);
      report(
        `line ${line}: ${missing ? "FILE NOT FOUND" : "failed to load"} "${relative}" - ` +
          error.message.split("\n")[0]
      );
      continue;
    }

    if (binding.startsWith("{")) {
      // const { a, b } = require(...)
      binding
        .replace(/[{}]/g, "")
        .split(",")
        .map((name) => name.trim().split(":")[0].trim())
        .filter(Boolean)
        .forEach((name) => {
          if (loaded[name] === undefined) {
            report(`line ${line}: "${relative}" does not export "${name}" (old copy of that file?)`);
          }
          modules[name] = loaded[name];
        });
    } else {
      modules[binding] = loaded;
    }
  }

  // 2. every controller.function used inside a router call must be a function
  lines.forEach((text, index) => {
    if (!/^\s*router\.(get|post|put|patch|delete|use)\(|^\s{2,}\w+(\.\w+)?,?\s*$/.test(text) && !/Controller\./.test(text)) return;

    const usage = /\b([A-Za-z_]\w*)\.([A-Za-z_]\w*)\b/g;
    let m;
    while ((m = usage.exec(text))) {
      const [, variable, member] = m;
      if (!modules[variable] || typeof modules[variable] !== "object") continue;
      if (variable === "router" || variable === "passport") continue;
      if (typeof modules[variable][member] !== "function") {
        report(`line ${index + 1}: ${variable}.${member} is not a function -> the file imported as "${variable}" has no export "${member}"`);
      }
    }
  });

  // 3. plain middleware names (isAuthenticated, guestOnly, ...) used in routes
  lines.forEach((text, index) => {
    if (!/^\s*router\./.test(text)) return;
    Object.keys(modules).forEach((name) => {
      if (new RegExp(`\\b${name}\\b`).test(text) && modules[name] === undefined) {
        report(`line ${index + 1}: "${name}" is undefined`);
      }
    });
  });
}

console.log(
  problems === 0
    ? "\n✓ Every route handler is defined. The route files are consistent with your controllers and middlewares."
    : `\n${problems} problem(s) found. Replace the files named above with the latest versions, then run this script again.`
);

process.exit(problems === 0 ? 0 : 1);