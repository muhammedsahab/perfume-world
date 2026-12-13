const { noStore } = require("./cache");

/**
 * For login / signup / forgot-password / OTP pages.
 * A signed-in customer is sent to the home page instead of seeing these pages
 * again (e.g. after pressing the Back button). The page itself is never cached.
 * The user is loaded by the storefront middleware (res.locals.currentUser).
 */
const guestOnly = (req, res, next) => {
  noStore(req, res, () => {
    if (res.locals.currentUser) {
      return res.redirect("/");
    }
    return next();
  });
};

module.exports = { guestOnly };