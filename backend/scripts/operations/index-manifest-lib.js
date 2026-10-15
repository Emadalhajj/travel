import { isDeepStrictEqual } from "node:util";

export const IMPORTANT_INDEX_OPTIONS = Object.freeze([
  "name",
  "unique",
  "sparse",
  "partialFilterExpression",
  "expireAfterSeconds",
  "collation",
  "hidden",
]);

const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));

export const normalizeIndexOptions = (index = {}) => Object.fromEntries(
  IMPORTANT_INDEX_OPTIONS
    .filter((key) => index[key] !== undefined)
    .map((key) => [key, clone(index[key])]),
);

const comparableOptions = (index = {}, { includeName = false } = {}) => {
  const normalized = normalizeIndexOptions(index);
  if (!includeName) delete normalized.name;
  return normalized;
};

const keyIdentity = (key = {}) => JSON.stringify(Object.entries(key));

export const buildExpectedIndexManifest = (models = []) => models.flatMap((model) =>
  model.schema.indexes().map(([key, options]) => ({
    model: model.modelName,
    collection: model.collection.name,
    key: clone(key),
    options: normalizeIndexOptions(options),
  })),
);

export const compareIndexManifest = ({ expected = [], actualByCollection = {} } = {}) => {
  const matched = [];
  const missing = [];
  const conflicting = [];
  const unexpected = [];
  const expectedCollections = new Set(expected.map(({ collection }) => collection));

  for (const collection of expectedCollections) {
    const collectionExpected = expected.filter((item) => item.collection === collection);
    const actual = (actualByCollection[collection] || [])
      .filter(({ name }) => name !== "_id_")
      .map((item) => ({ ...item, __used: false }));

    for (const item of collectionExpected) {
      const sameKey = actual.filter(({ key }) => keyIdentity(key) === keyIdentity(item.key));
      const exact = sameKey.find((candidate) =>
        !candidate.__used &&
        isDeepStrictEqual(
          comparableOptions(candidate, { includeName: item.options.name !== undefined }),
          comparableOptions(item.options, { includeName: item.options.name !== undefined }),
        ));
      if (exact) {
        exact.__used = true;
        matched.push(item);
      } else if (sameKey.length) {
        conflicting.push({
          ...item,
          actual: sameKey.map((candidate) => ({
            name: candidate.name,
            options: normalizeIndexOptions(candidate),
          })),
        });
      } else {
        missing.push(item);
      }
    }
    actual.filter(({ __used }) => !__used).forEach((item) => unexpected.push({
      collection,
      key: clone(item.key),
      options: normalizeIndexOptions(item),
    }));
  }

  return {
    ok: missing.length === 0 && conflicting.length === 0 && unexpected.length === 0,
    expected: expected.length,
    matched: matched.length,
    missing,
    conflicting,
    unexpected,
  };
};
