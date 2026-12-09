const { Router } = require('express');
const mongoose = require('mongoose');
const { Campaign, CampaignRecipient } = require('./models');

const router = Router();

router.get('/sent', async (req, res, next) => {
  try {
    const pageValue = Number(req.query.page || 1);
    if (!Number.isInteger(pageValue) || pageValue < 1 || pageValue > 10000) {
      return res.status(400).json({ message: 'page must be a positive integer.' });
    }

    const campaignFilter = {
      deletedAt: null,
      ...(['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? {} : { ownerId: req.user.sub }),
    };
    const campaigns = await Campaign.find(campaignFilter).select('_id').lean();
    const campaignIds = campaigns.map(campaign => campaign._id);
    const recipientFilter = {
      campaignId: { $in: campaignIds },
      status: { $in: ['ACCEPTED', 'DELIVERED'] },
      sentAt: { $ne: null },
      inboxDeletedAt: null,
    };
    const [total, recipients] = await Promise.all([
      CampaignRecipient.countDocuments(recipientFilter),
      CampaignRecipient.find(recipientFilter)
        .sort({ sentAt: -1, _id: -1 })
        .skip((pageValue - 1) * 100)
        .limit(100)
        .populate('campaignId', 'name subject senderName senderEmail')
        .populate('contactId', 'email name'),
    ]);

    return res.json({
      items: recipients.filter(item => item.campaignId && item.contactId).map(item => ({
        id: item.id,
        campaignId: item.campaignId.id,
        campaignName: item.campaignId.name,
        subject: item.campaignId.subject,
        senderName: item.campaignId.senderName,
        senderEmail: item.campaignId.senderEmail,
        recipientName: item.contactId.name || '',
        recipientEmail: item.contactId.email,
        status: item.status,
        sentAt: item.sentAt,
        openedAt: item.openedAt,
      })),
      total,
      page: pageValue,
      pageSize: 100,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/opens', async (req, res, next) => {
  try {
    const after = typeof req.query.after === 'string' ? new Date(req.query.after) : null;
    if (!after || Number.isNaN(after.getTime())) {
      return res.status(400).json({ message: 'after must be a valid ISO date.' });
    }
    const campaigns = await Campaign.find({
      deletedAt: null,
      ...(['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? {} : { ownerId: req.user.sub }),
    }).select('_id').lean();
    const recipients = await CampaignRecipient.find({
      campaignId: { $in: campaigns.map(campaign => campaign._id) },
      openedAt: { $gt: after },
      inboxDeletedAt: null,
    })
      .sort({ openedAt: -1 })
      .limit(100)
      .populate('campaignId', 'name subject')
      .populate('contactId', 'email name');
    return res.json({
      items: recipients.filter(item => item.campaignId && item.contactId).map(item => ({
        id: item.id,
        campaignName: item.campaignId.name,
        subject: item.campaignId.subject,
        recipientName: item.contactId.name || '',
        recipientEmail: item.contactId.email,
        openedAt: item.openedAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/sent/bulk-delete', async (req, res, next) => {
  try {
    const campaigns = await Campaign.find({ deletedAt: null, ...(['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? {} : { ownerId: req.user.sub }) }).select('_id').lean();
    const filter = {
      campaignId: { $in: campaigns.map(campaign => campaign._id) },
      status: { $in: ['ACCEPTED', 'DELIVERED'] },
      sentAt: { $ne: null },
      inboxDeletedAt: null,
    };
    if (Array.isArray(req.body.ids)) {
      if (!req.body.ids.length || req.body.ids.length > 500 || req.body.ids.some(id => typeof id !== 'string' || !mongoose.isValidObjectId(id))) {
        return res.status(400).json({ message: 'ids must contain 1 to 500 valid inbox item ids.' });
      }
      filter._id = { $in: req.body.ids };
    } else if (typeof req.body.from === 'string' && typeof req.body.to === 'string') {
      const start = new Date(req.body.from);
      const end = new Date(req.body.to);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
        return res.status(400).json({ message: 'Provide a valid date range.' });
      }
      filter.sentAt = { $gte: start, $lt: end };
    } else {
      return res.status(400).json({ message: 'Provide inbox item ids or a date range.' });
    }
    const result = await CampaignRecipient.updateMany(filter, { $set: { inboxDeletedAt: new Date() } });
    return res.json({ deleted: result.modifiedCount });
  } catch (error) {
    return next(error);
  }
});

router.delete('/sent/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid inbox item id.' });
    const campaigns = await Campaign.find({
      deletedAt: null,
      ...(['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? {} : { ownerId: req.user.sub }),
    }).select('_id').lean();
    const result = await CampaignRecipient.updateOne({
      _id: req.params.id,
      campaignId: { $in: campaigns.map(campaign => campaign._id) },
      status: { $in: ['ACCEPTED', 'DELIVERED'] },
      sentAt: { $ne: null },
      inboxDeletedAt: null,
    }, { $set: { inboxDeletedAt: new Date() } });
    if (!result.modifiedCount) return res.status(404).json({ message: 'Inbox item not found.' });
    return res.json({ deleted: true });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
