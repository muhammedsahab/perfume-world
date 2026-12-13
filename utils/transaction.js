
const mongoose = require("mongoose");

const isTransactionUnsupported = (error) => {
  if (!error) return false;
  const targets = [error, error.originalError, error.cause].filter(Boolean);
  return targets.some(
    (err) =>
      err.code === 20 ||
      err.codeName === "IllegalOperation" ||
      /Transaction numbers are only allowed|replica set|does not support transactions|does not support retryable writes/i.test(
        err.message || ""
      )
  );
};

const runInTransaction = async (work) => {
  const session = await mongoose.startSession();

  try {
    let result;

    await session.withTransaction(async () => {
      result = await work(session);
    });

    return result;
  } catch (error) {
    if (isTransactionUnsupported(error)) {
      return work(null);
    }

    throw error;
  } finally {
    await session.endSession();
  }
};

module.exports = { runInTransaction };
