/* Test client/check helpers live in utils/helpers.js (multi-scope client:
   separate user/admin CSRF tokens for the two session cookies). Re-exported
   here so the existing suites' `require("./helpers")` keeps working. */
module.exports = require("../utils/helpers");
