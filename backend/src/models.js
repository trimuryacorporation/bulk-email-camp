const mongoose = require('mongoose');
const crypto = require('node:crypto');

const { Schema } = mongoose;

const jsonOptions = {
  virtuals: true,
  transform(_doc, value) {
    value.id = value._id.toString();
    delete value._id;
    delete value.__v;
    return value;
  },
};

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  avatarDataUrl: { type: String, default: null, maxlength: 1400000 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['SUPER_ADMIN', 'ADMIN', 'STAFF'], default: 'STAFF', index: true },
  disabled: { type: Boolean, default: false, index: true },
  deletedAt: { type: Date, default: null },
}, { timestamps: true, toJSON: jsonOptions });

const smtpSettingsSchema = new Schema({
  key: { type: String, required: true, unique: true, default: 'smtp' },
  host: { type: String, required: true, trim: true, maxlength: 253 },
  port: { type: Number, required: true, min: 1, max: 65535 },
  secure: { type: Boolean, required: true },
  user: { type: String, required: true, trim: true, maxlength: 320 },
  signature: { type: String, default: '', maxlength: 5000 },
  passwordCiphertext: { type: String, required: true, select: false },
  passwordIv: { type: String, required: true, select: false },
  passwordTag: { type: String, required: true, select: false },
}, { timestamps: true, toJSON: jsonOptions });

const imapSettingsSchema = new Schema({
  key: { type: String, required: true, unique: true, default: 'imap' },
  host: { type: String, required: true, trim: true, maxlength: 253 },
  port: { type: Number, required: true, min: 1, max: 65535 },
  secure: { type: Boolean, required: true },
  user: { type: String, required: true, trim: true, maxlength: 320 },
  passwordCiphertext: { type: String, required: true, select: false },
  passwordIv: { type: String, required: true, select: false },
  passwordTag: { type: String, required: true, select: false },
}, { timestamps: true, toJSON: jsonOptions });

const contactSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, trim: true, maxlength: 200 },
  company: { type: String, trim: true, maxlength: 200 },
  designation: { type: String, trim: true, maxlength: 200 },
  phone: { type: String, trim: true, maxlength: 40 },
  industry: { type: String, trim: true, maxlength: 200 },
  country: { type: String, trim: true, maxlength: 100 },
  city: { type: String, trim: true, maxlength: 100 },
  source: { type: String, trim: true, maxlength: 100 },
  consentGiven: { type: Boolean, default: false },
  consentSource: { type: String, trim: true, maxlength: 200, default: null },
  consentAt: { type: Date, default: null },
  status: {
    type: String,
    enum: ['NEW_LEAD', 'CONTACTED', 'EMAIL_SENT', 'REPLIED', 'INTERESTED', 'NOT_INTERESTED', 'FOLLOW_UP_REQUIRED', 'CONVERTED', 'UNSUBSCRIBED'],
    default: 'NEW_LEAD',
    index: true,
  },
  notes: { type: String, maxlength: 4000 },
  assignedToId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  deletedAt: { type: Date, default: null },
}, { timestamps: true, toJSON: jsonOptions });
contactSchema.index({ status: 1, createdAt: -1 });

const campaignAttachmentSchema = new Schema({
  filename: { type: String, required: true, trim: true, maxlength: 255 },
  contentType: { type: String, required: true, maxlength: 200 },
  content: { type: String, required: true, select: false },
  size: { type: Number, required: true, min: 1, max: 8 * 1024 * 1024 },
}, { _id: false });

const campaignSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 200 },
  subject: { type: String, required: true, trim: true, maxlength: 300 },
  senderName: { type: String, required: true, trim: true, maxlength: 200 },
  senderEmail: { type: String, required: true, lowercase: true, trim: true },
  replyTo: { type: String, lowercase: true, trim: true, default: null },
  htmlContent: { type: String, required: true, maxlength: 80000 },
  textContent: { type: String, maxlength: 80000, default: null },
  attachments: { type: [campaignAttachmentSchema], default: [] },
  failureReason: { type: String, maxlength: 500, default: null },
  status: {
    type: String,
    enum: ['DRAFT', 'SCHEDULED', 'QUEUED', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED'],
    default: 'DRAFT',
    index: true,
  },
  scheduledAt: { type: Date, default: null },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  deletedAt: { type: Date, default: null },
}, { timestamps: true, toJSON: jsonOptions });
campaignSchema.index({ status: 1, scheduledAt: 1 });

const recipientSchema = new Schema({
  campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true },
  contactId: { type: Schema.Types.ObjectId, ref: 'Contact', required: true },
  status: {
    type: String,
    enum: ['PENDING', 'ACCEPTED', 'DELIVERED', 'HARD_BOUNCED', 'SOFT_BOUNCED', 'FAILED', 'UNSUBSCRIBED'],
    default: 'PENDING',
  },
  providerId: { type: String, default: null },
  failureReason: { type: String, maxlength: 500, default: null },
  sentAt: { type: Date, default: null },
  trackingToken: { type: String, default: () => crypto.randomBytes(24).toString('hex'), select: false },
  openedAt: { type: Date, default: null },
  inboxDeletedAt: { type: Date, default: null },
}, { timestamps: true, toJSON: jsonOptions });
recipientSchema.index({ campaignId: 1, contactId: 1 }, { unique: true });
recipientSchema.index({ campaignId: 1, status: 1 });
recipientSchema.index({ trackingToken: 1 }, { unique: true, sparse: true });
recipientSchema.index({ openedAt: -1 });

const emailEventSchema = new Schema({
  campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true, index: true },
  recipientId: { type: Schema.Types.ObjectId, ref: 'CampaignRecipient', default: null },
  type: { type: String, required: true, index: true },
  provider: { type: String, default: null },
  providerId: { type: String, default: null },
  occurredAt: { type: Date, default: Date.now, index: true },
}, { timestamps: true, toJSON: jsonOptions });
emailEventSchema.index(
  { provider: 1, providerId: 1 },
  { unique: true, partialFilterExpression: { providerId: { $type: 'string' } } },
);
emailEventSchema.index({ campaignId: 1, type: 1, occurredAt: -1 });

function model(name, schema, collection) {
  return mongoose.models[name] || mongoose.model(name, schema, collection);
}

module.exports = {
  User: model('User', userSchema, 'user'),
  SmtpSettings: model('SmtpSettings', smtpSettingsSchema, 'smtp-settings'),
  ImapSettings: model('ImapSettings', imapSettingsSchema, 'imap-settings'),
  Contact: model('Contact', contactSchema, 'contacts'),
  Campaign: model('Campaign', campaignSchema, 'campaigns'),
  CampaignRecipient: model('CampaignRecipient', recipientSchema, 'campaignrecipients'),
  EmailEvent: model('EmailEvent', emailEventSchema, 'emailevents'),
};
