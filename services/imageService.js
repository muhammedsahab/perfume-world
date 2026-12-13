const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const sharp = require("sharp");

const PRODUCT_DIR = path.join(process.cwd(), "public", "uploads", "products");
const PRODUCT_URL_PREFIX = "/uploads/products/";

const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp"]);
const MIN_DIMENSION = 300;
const MAIN_SIZE = 1000;
const THUMB_SIZE = 400;

fs.mkdirSync(PRODUCT_DIR, { recursive: true });

class ImageError extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 400;
    this.expose = true; // safe to show to the admin
  }
}

/**
 * Validates the real image content (not just the file extension / mime
 * header), then stores an optimised main image and a thumbnail as WebP.
 * Returns { url, thumbUrl }.
 */
const saveProductImage = async (buffer, originalName = "image") => {
  let metadata;

  try {
    metadata = await sharp(buffer, { limitInputPixels: 50_000_000 }).metadata();
  } catch (error) {
    throw new ImageError(`"${originalName}" is not a valid image file.`);
  }

  if (!ALLOWED_FORMATS.has(metadata.format)) {
    throw new ImageError(`"${originalName}" must be a JPG, PNG or WEBP image.`);
  }

  if ((metadata.width || 0) < MIN_DIMENSION || (metadata.height || 0) < MIN_DIMENSION) {
    throw new ImageError(
      `"${originalName}" is too small. Minimum size is ${MIN_DIMENSION}x${MIN_DIMENSION} pixels.`
    );
  }

  const id = crypto.randomUUID();
  const mainName = `${id}.webp`;
  const thumbName = `${id}-thumb.webp`;

  const base = () => sharp(buffer, { limitInputPixels: 50_000_000 }).rotate();

  await base()
    .resize(MAIN_SIZE, MAIN_SIZE, { fit: "cover", position: "centre" })
    .webp({ quality: 85 })
    .toFile(path.join(PRODUCT_DIR, mainName));

  await base()
    .resize(THUMB_SIZE, THUMB_SIZE, { fit: "cover", position: "centre" })
    .webp({ quality: 80 })
    .toFile(path.join(PRODUCT_DIR, thumbName));

  return {
    url: `${PRODUCT_URL_PREFIX}${mainName}`,
    thumbUrl: `${PRODUCT_URL_PREFIX}${thumbName}`,
  };
};

/** Deletes product image files (never anything outside the products folder). */
const deleteProductImages = async (images = []) => {
  const urls = images.flatMap((image) =>
    typeof image === "string" ? [image] : [image?.url, image?.thumbUrl]
  );

  await Promise.all(
    urls
      .filter((url) => typeof url === "string" && url.startsWith(PRODUCT_URL_PREFIX))
      .map(async (url) => {
        const filePath = path.resolve(PRODUCT_DIR, path.basename(url));
        if (!filePath.startsWith(PRODUCT_DIR + path.sep)) return;

        try {
          await fs.promises.unlink(filePath);
        } catch (error) {
          if (error.code !== "ENOENT") {
            console.error("Product image deletion failed:", error.message);
          }
        }
      })
  );
};

module.exports = { saveProductImage, deleteProductImages, ImageError };