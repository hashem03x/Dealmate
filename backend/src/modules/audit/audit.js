import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';

const schema = new mongoose.Schema(
  {
    actorType: { type: String, enum: ['user', 'admin', 'system', 'integration', 'payment_provider'], required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
    from: String,
    to: String,
    metadata: mongoose.Schema.Types.Mixed,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ entityType: 1, entityId: 1, createdAt: -1 });
schema.index({ createdAt: -1 });

export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', schema);

/** Records a sensitive state transition. Never put secrets or full addresses in metadata. */
export async function audit({ actorType, actor, action, entityType, entityId, from, to, metadata }, session) {
  try {
    await AuditLog.create([{ actorType, actor, action, entityType, entityId, from, to, metadata }], { session });
  } catch (err) {
    if (session) throw err;
    logger.error({ err, action, entityType, entityId }, 'Failed to write audit log');
  }
}
