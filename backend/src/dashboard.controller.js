const { Router } = require('express');
const { Campaign, Contact, CampaignRecipient, EmailEvent } = require('./models');

const router = Router();

router.get('/stats', async (req, res, next) => {
  try {
    const contactScope = ['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? {} : { assignedToId: req.user.sub };
    const campaignScope = ['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? {} : { ownerId: req.user.sub };
    const [contacts, activeContacts, campaigns, ownedCampaigns] = await Promise.all([
      Contact.countDocuments({ ...contactScope, deletedAt: null }),
      Contact.countDocuments({ ...contactScope, deletedAt: null, status: { $ne: 'UNSUBSCRIBED' } }),
      Campaign.countDocuments({ ...campaignScope, deletedAt: null }),
      Campaign.find({ ...campaignScope, deletedAt: null }).select('_id').lean(),
    ]);
    const campaignIds = ownedCampaigns.map(campaign => campaign._id);
    const recipientStats = await CampaignRecipient.aggregate([
      { $match: { campaignId: { $in: campaignIds } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const recipientTotals = Object.fromEntries(recipientStats.map(item => [item._id, item.count]));
    const events = await EmailEvent.aggregate([
      { $match: { campaignId: { $in: campaignIds } } },
      { $group: { _id: '$type', count: { $sum: 1 } } },
    ]);
    const eventTotals = Object.fromEntries(events.map(item => [item._id, item.count]));
    return res.json({
      contacts,
      activeContacts,
      campaigns,
      sent: eventTotals.SENT ?? recipientTotals.ACCEPTED ?? 0,
      delivered: eventTotals.DELIVERED ?? recipientTotals.DELIVERED ?? 0,
      failed: eventTotals.FAILED ?? recipientTotals.FAILED ?? 0,
      bounced: (eventTotals.HARD_BOUNCED ?? recipientTotals.HARD_BOUNCED ?? 0) +
        (eventTotals.SOFT_BOUNCED ?? recipientTotals.SOFT_BOUNCED ?? 0),
      opens: eventTotals.OPEN ?? 0,
      clicks: eventTotals.CLICK ?? 0,
      replies: eventTotals.REPLY ?? 0,
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
