/** Only same-site relative paths are accepted as "return to" targets (no open redirects). */
const safeLocalPath = (value) => {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > 300) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  if (/^\/(login|signup|verify-otp|forgot-password|reset-otp|reset-password|logout|auth)\b/.test(value)) return null;
  if (/[\r\n]/.test(value)) return null;
  return value;
};

/** Path + query of a Referer header, if it points to this site. */
const pathFromReferer = (req) => {
  const referer = req.get("referer");
  if (!referer) return null;
  try {
    const url = new URL(referer);
    if (url.host !== req.get("host")) return null;
    return safeLocalPath(url.pathname + url.search);
  } catch (error) {
    return null;
  }
};

module.exports = { safeLocalPath, pathFromReferer };