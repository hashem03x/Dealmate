import mongoose from 'mongoose';

/** Public, privacy-safe group timeline. */
const schema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupPost', required: true },
    type: {
      type: String,
      enum: ['CREATED', 'MEMBER_JOINED', 'MEMBER_LEFT', 'STATUS_CHANGED'],
      required: true,
    },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    quantity: Number,
    status: String,
    message: { type: String, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ group: 1, createdAt: -1 });

export const GroupActivity = mongoose.models.GroupActivity || mongoose.model('GroupActivity', schema);
