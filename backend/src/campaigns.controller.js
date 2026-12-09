const { Router } = require('express');
const mongoose = require('mongoose');
const { Campaign, CampaignRecipient, Contact } = require('./models');
const { sendCampaignNow } = require('./campaign-sender');

const router = Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENT_COUNT = 10;

function scopedTo(user) {
  return ['ADMIN', 'SUPER_ADMIN'].includes(user.role) ? {} : { ownerId: user.sub };
}

function validateCampaign(body) {
  for (const [field, min, max] of [
    ['name', 2, 200],
    ['subject', 2, 300],
    ['senderName', 1, 200],
    ['htmlContent', 1, 80000],
  ]) {
    if (typeof body[field] !== 'string' || body[field].length < min || body[field].length > max) {
      return `${field} must be ${min === max ? 'exactly' : 'between'} ${min}${min === max ? '' : ` and ${max}`} characters.`;
    }
  }
  if (typeof body.senderEmail !== 'string' || !emailPattern.test(body.senderEmail.trim())) {
    return 'A valid senderEmail is required.';
  }
  if (body.replyTo !== undefined && (typeof body.replyTo !== 'string' || !emailPattern.test(body.replyTo.trim()))) {
    return 'replyTo must be a valid email address.';
  }
  if (body.textContent !== undefined && (typeof body.textContent !== 'string' || body.textContent.length > 80000)) {
    return 'textContent must be no longer than 80000 characters.';
  }
  if (body.attachments !== undefined) {
    if (!Array.isArray(body.attachments) || body.attachments.length > MAX_ATTACHMENT_COUNT) {
      return `attachments must contain no more than ${MAX_ATTACHMENT_COUNT} files.`;
    }
    let totalSize = 0;
    for (const attachment of body.attachments) {
      if (!attachment || typeof attachment.filename !== 'string' || !attachment.filename.trim() ||
        attachment.filename.length > 255 || /[\\/\r\n]/.test(attachment.filename) ||
        typeof attachment.contentType !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(attachment.contentType) ||
        typeof attachment.content !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.content)) {
        return 'Each attachment must have a valid filename, content type, and base64 content.';
      }
      const size = Buffer.from(attachment.content, 'base64').length;
      if (size === 0 || size > MAX_ATTACHMENT_BYTES || (attachment.size !== undefined && attachment.size !== size)) {
        return 'Attachments must be non-empty and no larger than 8 MB each.';
      }
      totalSize += size;
      if (totalSize > MAX_ATTACHMENT_BYTES) return 'Total attachments must not exceed 8 MB.';
    }
  }
  return null;
}

function campaignData(body) {
  const data = {
    name: body.name,
    subject: body.subject,
    senderName: body.senderName,
    senderEmail: body.senderEmail.trim().toLowerCase(),
    replyTo: body.replyTo?.trim().toLowerCase() || null,
    htmlContent: body.htmlContent,
    textContent: body.textContent || null,
  };
  if (body.attachments !== undefined) {
    data.attachments = body.attachments.map(attachment => ({
      filename: attachment.filename.trim(),
      contentType: attachment.contentType || 'application/octet-stream',
      content: attachment.content,
      size: attachment.size || Buffer.from(attachment.content, 'base64').length,
    }));
  }
  return data;
}

async function serializeCampaign(campaign) {
  const [recipients, value] = await Promise.all([
    CampaignRecipient.countDocuments({ campaignId: campaign._id }),
    campaign.toObject(),
  ]);
  const attachments = (value.attachments || []).map(({ filename, contentType, size }) => ({ filename, contentType, size }));
  return { ...value, attachments, id: campaign._id.toString(), _id: undefined, __v: undefined, _count: { recipients } };
}

router.get('/', async (req, res, next) => {
  try {
    const campaigns = await Campaign.find({ ...scopedTo(req.user), deletedAt: null })
      .sort({ createdAt: -1 })
      .limit(100);
    return res.json(await Promise.all(campaigns.map(serializeCampaign)));
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const validationError = validateCampaign(req.body);
    if (validationError) return res.status(400).json({ message: validationError });
    const campaign = await Campaign.create({ ...campaignData(req.body), ownerId: req.user.sub });
    return res.status(201).json(await serializeCampaign(campaign));
  } catch (error) {
    return next(error);
  }
});

router.post('/bulk-delete', async (req, res, next) => {
  try {
    const filter = { deletedAt: null, status: { $nin: ['SENDING', 'QUEUED'] }, ...scopedTo(req.user) };
    if (Array.isArray(req.body.ids)) {
      if (!req.body.ids.length || req.body.ids.length > 500 || req.body.ids.some(id => typeof id !== 'string' || !mongoose.isValidObjectId(id))) {
        return res.status(400).json({ message: 'ids must contain 1 to 500 valid campaign ids.' });
      }
      filter._id = { $in: req.body.ids };
    } else if (typeof req.body.from === 'string' && typeof req.body.to === 'string') {
      const start = new Date(req.body.from);
      const end = new Date(req.body.to);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
        return res.status(400).json({ message: 'Provide a valid date range.' });
      }
      filter.createdAt = { $gte: start, $lt: end };
    } else {
      return res.status(400).json({ message: 'Provide campaign ids or a date range.' });
    }
    const result = await Campaign.updateMany(filter, { $set: { deletedAt: new Date() } });
    return res.json({ deleted: result.modifiedCount });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid campaign id.' });
    const campaign = await Campaign.findOne({ _id: req.params.id, deletedAt: null, ...scopedTo(req.user) });
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });
    if (['SENDING', 'QUEUED'].includes(campaign.status)) return res.status(400).json({ message: 'Campaigns that are currently sending cannot be deleted.' });
    campaign.deletedAt = new Date();
    await campaign.save();
    return res.json({ deleted: true });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id/recipients', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid campaign id.' });
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      deletedAt: null,
      ...scopedTo(req.user),
    }).select('_id');
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });
    const recipients = await CampaignRecipient.find({ campaignId: campaign._id })
      .populate('contactId', 'email name company consentGiven status')
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    return res.json(recipients.map(item => ({
      ...item,
      id: item._id.toString(),
      _id: undefined,
      __v: undefined,
      campaignId: item.campaignId.toString(),
      contact: item.contactId,
      contactId: item.contactId?._id?.toString() ?? item.contactId?.toString(),
    })));
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/recipients', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid campaign id.' });
    const contactIds = req.body.contactIds;
    if (!Array.isArray(contactIds) || contactIds.length < 1 || contactIds.length > 500 ||
      contactIds.some(id => typeof id !== 'string' || !mongoose.isValidObjectId(id))) {
      return res.status(400).json({ message: 'contactIds must contain between 1 and 500 valid identifiers.' });
    }
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      deletedAt: null,
      ...scopedTo(req.user),
    }).select('_id status');
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });
    if (campaign.status !== 'DRAFT') {
      return res.status(400).json({ message: 'Recipients can only be changed on draft campaigns.' });
    }
    const uniqueIds = [...new Set(contactIds)];
    const contacts = await Contact.find({
      _id: { $in: uniqueIds },
      deletedAt: null,
      consentGiven: true,
      status: { $ne: 'UNSUBSCRIBED' },
      ...(['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? {} : { assignedToId: req.user.sub }),
    }).select('_id');
    const eligible = new Set(contacts.map(contact => contact._id.toString()));
    const ineligible = uniqueIds.filter(id => !eligible.has(id));
    if (ineligible.length) {
      return res.status(400).json({
        message: `${ineligible.length} contact(s) are missing, not assigned to you, unsubscribed, or have no recorded consent.`,
      });
    }
    let added = 0;
    if (contacts.length) {
      try {
        added = (await CampaignRecipient.insertMany(
          contacts.map(contact => ({ campaignId: campaign._id, contactId: contact._id })),
          { ordered: false },
        )).length;
      } catch (error) {
        if (error?.name !== 'MongoBulkWriteError' && error?.code !== 11000) throw error;
        added = error.insertedDocs?.length ?? Math.max(0, contacts.length - (error.writeErrors?.length ?? 0));
      }
    }
    return res.json({ added, duplicates: contacts.length - added });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid campaign id.' });
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      deletedAt: null,
      ...scopedTo(req.user),
    });
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });
    return res.json(await serializeCampaign(campaign));
  } catch (error) {
    return next(error);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid campaign id.' });
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      deletedAt: null,
      ...scopedTo(req.user),
    }).select('_id status');
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });
    if (campaign.status !== 'DRAFT') return res.status(400).json({ message: 'Only draft campaigns can be edited.' });
    const validationError = validateCampaign(req.body);
    if (validationError) return res.status(400).json({ message: validationError });
    const updated = await Campaign.findByIdAndUpdate(
      campaign._id,
      { $set: campaignData(req.body) },
      { new: true, runValidators: true },
    );
    return res.json(await serializeCampaign(updated));
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/schedule', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid campaign id.' });
    const scheduledAt = typeof req.body.scheduledAt === 'string' ? new Date(req.body.scheduledAt) : null;
    if (!scheduledAt || Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() < Date.now() + 30000) {
      return res.status(400).json({ message: 'Choose a future send time at least 30 seconds from now.' });
    }
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      deletedAt: null,
      ...scopedTo(req.user),
    }).select('_id status');
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });
    if (campaign.status !== 'DRAFT') return res.status(400).json({ message: 'Only draft campaigns can be scheduled.' });

    const recipients = await CampaignRecipient.find({ campaignId: campaign._id }).populate(
      'contactId',
      'email consentGiven status deletedAt',
    );
    if (!recipients.length) return res.status(400).json({ message: 'Add at least one recipient before scheduling this campaign.' });
    if (recipients.length > 500 || recipients.some(recipient =>
      !recipient.contactId || recipient.contactId.deletedAt || !recipient.contactId.consentGiven ||
      recipient.contactId.status === 'UNSUBSCRIBED')) {
      return res.status(400).json({ message: 'Every recipient must still be active and have recorded consent.' });
    }

    const scheduled = await Campaign.findOneAndUpdate(
      { _id: campaign._id, status: 'DRAFT', deletedAt: null, ...scopedTo(req.user) },
      { $set: { status: 'SCHEDULED', scheduledAt, failureReason: null } },
      { new: true },
    );
    if (!scheduled) return res.status(409).json({ message: 'Campaign changed before it could be scheduled.' });
    return res.json({ campaignId: scheduled.id, status: scheduled.status, scheduledAt: scheduled.scheduledAt });
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/send', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid campaign id.' });
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      deletedAt: null,
      ...scopedTo(req.user),
    }).select('_id status');
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' });
    if (campaign.status !== 'DRAFT') return res.status(400).json({ message: 'Only draft campaigns can be sent.' });
    return res.json(await sendCampaignNow(campaign._id, 'DRAFT'));
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return next(error);
  }
});

module.exports = router;
