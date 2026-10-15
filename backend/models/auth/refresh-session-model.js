import mongoose from "mongoose";

const refreshSessionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  sessionId: { type: String, required: true, unique: true, immutable: true },
  familyId: { type: String, required: true, index: true, immutable: true },
  expiresAt: { type: Date, required: true },
  lastUsedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null, index: true },
  revokeReason: { type: String, default: null, maxlength: 80 },
  device: {
    userAgent: { type: String, default: "", maxlength: 200 },
  },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

refreshSessionSchema.index({ userId: 1, revokedAt: 1, expiresAt: 1 });
refreshSessionSchema.index({ familyId: 1, revokedAt: 1 });
refreshSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("RefreshSession", refreshSessionSchema);
