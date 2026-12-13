const multer = require("multer");
const path = require("path");

const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5 MB per image
const MAX_FILES = 8;

const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp"];
const allowedExtensions = [".jpg", ".jpeg", ".png", ".webp"];

const fileFilter = (req, file, cb) => {
  const extension = path.extname(file.originalname || "").toLowerCase();
  const valid = allowedMimeTypes.includes(file.mimetype) && allowedExtensions.includes(extension);

  if (valid) return cb(null, true);

  const error = new Error("Only JPG, PNG and WEBP images are allowed.");
  error.statusCode = 400;
  error.expose = true;
  return cb(error);
};

// Images are kept in memory so they can be validated and processed with
// sharp before anything is written to disk.
const productUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: MAX_IMAGE_SIZE, files: MAX_FILES * 2, fields: 60, fieldSize: 100 * 1024 },
}).fields([
  { name: "images", maxCount: MAX_FILES },
  { name: "replaceImages", maxCount: MAX_FILES },
]);

module.exports = { productUpload, MAX_IMAGE_SIZE, MAX_FILES };