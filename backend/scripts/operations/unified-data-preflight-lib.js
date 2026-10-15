const safeId = (value) => String(value?._id || value || "").trim();

export const runBoundedClassifier = async ({
  name,
  readBatch,
  classify,
  batchSize = 200,
  maxReportedIds = 1000,
} = {}) => {
  if (!name || typeof readBatch !== "function" || typeof classify !== "function") {
    throw new TypeError("name, readBatch and classify are required");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
    throw new RangeError("batchSize must be between 1 and 1000");
  }
  let afterId = null;
  let scanned = 0;
  let omitted = 0;
  const counts = {};
  const records = [];
  while (true) {
    const batch = await readBatch({ afterId, limit: batchSize });
    if (!Array.isArray(batch) || batch.length > batchSize) throw new RangeError(`${name} returned an invalid batch`);
    if (!batch.length) break;
    for (const item of batch) {
      const record = item?.record || item;
      const classified = classify(item?.record ? item : { record });
      const classification = String(classified?.classification || "INVALID");
      counts[classification] = (counts[classification] || 0) + 1;
      scanned += 1;
      if (records.length < maxReportedIds) records.push({
        id: safeId(record),
        classification,
        reasonCodes: [...new Set(classified?.reasonCodes || [])].sort(),
      });
      else omitted += 1;
    }
    const next = safeId(batch.at(-1)?.record || batch.at(-1));
    if (!next || next === afterId) throw new Error(`${name} cursor did not advance`);
    afterId = next;
    if (batch.length < batchSize) break;
  }
  return { name, scanned, counts, records, omitted, databaseWrites: 0 };
};

export const runUnifiedDataPreflight = async ({ sources = [], batchSize = 200, maxReportedIds = 1000 } = {}) => {
  const reports = [];
  for (const source of sources) {
    reports.push(await runBoundedClassifier({ ...source, batchSize, maxReportedIds }));
  }
  return {
    mode: "read-only",
    databaseWrites: 0,
    summary: Object.fromEntries(reports.map((report) => [report.name, {
      scanned: report.scanned,
      counts: report.counts,
      reported: report.records.length,
      omitted: report.omitted,
    }])),
    records: Object.fromEntries(reports.map((report) => [report.name, report.records])),
  };
};
