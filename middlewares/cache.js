/**
 * Prevents the browser from storing a page. Used for login / signup / OTP pages
 * and for pages that only make sense for a signed-in user, so the Back and
 * Forward buttons always ask the server again (and are redirected correctly)
 * instead of showing a stale copy.
 */
const noStore = (req, res, next) => {
  res.set({
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    Pragma: "no-cache",
    Expires: "0",
  });
  next();
};

module.exports = { noStore };