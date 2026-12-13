const mongoose = require("mongoose");
const { Review, Product } = require("../models");

const getReviewSummary = async (productId, limit = 6) => {
  const id = new mongoose.Types.ObjectId(productId);

  const [reviews, stats] = await Promise.all([
    Review.find({ product: id, isHidden: false })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate("user", "name")
      .lean(),
    Review.aggregate([
      { $match: { product: id, isHidden: false } },
      { $group: { _id: "$rating", count: { $sum: 1 } } },
    ]),
  ]);

  const total = stats.reduce((sum, s) => sum + s.count, 0);
  const sum = stats.reduce((acc, s) => acc + s._id * s.count, 0);
  const breakdown = [5, 4, 3, 2, 1].map((star) => {
    const count = stats.find((s) => s._id === star)?.count || 0;
    return { star, count, percent: total ? Math.round((count / total) * 100) : 0 };
  });

  return { reviews, total, average: total ? Math.round((sum / total) * 10) / 10 : 0, breakdown };
};

/** Recalculates the product's stored average / count from visible reviews. */
const refreshProductRating = async (productId) => {
  const [stats] = await Review.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(String(productId)), isHidden: false } },
    { $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } },
  ]);

  await Product.updateOne(
    { _id: productId },
    { $set: { ratingAverage: stats ? Math.round(stats.average * 10) / 10 : 0, ratingCount: stats ? stats.count : 0 } }
  );
};

/** Creates or updates the customer's review and refreshes the product's rating. */
const saveReview = async ({ productId, userId, rating, comment }) => {
  await Review.findOneAndUpdate(
    { product: productId, user: userId },
    { $set: { rating, comment, isHidden: false } },
    { upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );

  const [stats] = await Review.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(productId), isHidden: false } },
    { $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } },
  ]);

  await Product.updateOne(
    { _id: productId },
    { $set: { ratingAverage: stats ? Math.round(stats.average * 10) / 10 : 0, ratingCount: stats ? stats.count : 0 } }
  );
};

module.exports = { getReviewSummary, saveReview, refreshProductRating };