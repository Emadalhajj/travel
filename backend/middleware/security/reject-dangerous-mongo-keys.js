const dangerousKey = (key) => key.startsWith("$") || key.includes(".");

export const findDangerousMongoKey = (value, seen = new WeakSet()) => {
  if (!value || typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);

  for (const key of Object.keys(value)) {
    if (dangerousKey(key)) return key;
    const nested = findDangerousMongoKey(value[key], seen);
    if (nested) return nested;
  }
  return null;
};

export const rejectDangerousMongoKeys = (req, res, next) => {
  for (const source of [req.body, req.query, req.params]) {
    const key = findDangerousMongoKey(source);
    if (key) {
      return res.status(400).json({
        success: false,
        message: "Invalid request structure",
      });
    }
  }
  return next();
};
