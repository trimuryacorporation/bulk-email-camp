const { Router } = require('express');
const { CampaignRecipient, Contact, EmailEvent } = require('./models');

const router = Router();
const transparentPixel = Buffer.from(
  'R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=',
  'base64',
);

router.get('/open/:token.gif', async (req, res) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    'Content-Type': 'image/gif',
    'Content-Length': String(transparentPixel.length),
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  try {
    if (/^[a-f0-9]{48}$/.test(req.params.token)) {
      const recipient = await CampaignRecipient.findOne({
        trackingToken: req.params.token,
        status: { $in: ['ACCEPTED', 'DELIVERED'] },
      }).select('_id campaignId openedAt');
      if (recipient && !recipient.openedAt) {
        const updated = await CampaignRecipient.findOneAndUpdate(
          { _id: recipient._id, openedAt: null },
          { $set: { openedAt: new Date() } },
          { new: true },
        );
        if (updated) {
          await EmailEvent.create({
            campaignId: recipient.campaignId,
            recipientId: recipient._id,
            type: 'OPEN',
            provider: 'PIXEL',
            providerId: req.params.token,
          });
        }
      }
    }
  } catch (error) {
    console.error('Email open event could not be recorded:', error.message);
  }
  return res.status(200).end(transparentPixel);
});

router.get('/unsubscribe/:token', (req, res) => {
  if (!/^[a-f0-9]{48}$/.test(req.params.token)) {
    return res.status(404).send('This unsubscribe link is not valid.');
  }
  res.set('Cache-Control', 'no-store, private');
  return res.type('html').send(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email preferences</title><body style="font:16px sans-serif;max-width:560px;margin:12vh auto;padding:24px;color:#17243a"><h1>Unsubscribe from these emails?</h1><p>Confirm below to stop receiving marketing emails from this sender.</p>' +
    `<form method="post" action="/api/tracking/unsubscribe/${req.params.token}"><input type="hidden" name="List-Unsubscribe" value="One-Click"><button style="padding:12px 18px;background:#2768d8;color:white;border:0;border-radius:6px" type="submit">Unsubscribe</button></form></body></html>`,
  );
});

router.post('/unsubscribe/:token', async (req, res, next) => {
  try {
    if (!/^[a-f0-9]{48}$/.test(req.params.token)) {
      return res.status(404).send('This unsubscribe link is not valid.');
    }
    if (req.body?.['List-Unsubscribe'] !== 'One-Click') {
      return res.status(400).send('The unsubscribe request could not be verified.');
    }
    const recipient = await CampaignRecipient.findOne({ trackingToken: req.params.token }).select('_id campaignId contactId');
    if (recipient) {
      const contact = await Contact.findOneAndUpdate(
        { _id: recipient.contactId, status: { $ne: 'UNSUBSCRIBED' } },
        { $set: { status: 'UNSUBSCRIBED' } },
        { new: true },
      ).select('_id');
      if (contact) {
        await CampaignRecipient.updateMany(
          { contactId: contact._id, status: 'PENDING' },
          { $set: { status: 'UNSUBSCRIBED', failureReason: 'Recipient unsubscribed.' } },
        );
        await EmailEvent.create({
          campaignId: recipient.campaignId,
          recipientId: recipient._id,
          type: 'UNSUBSCRIBED',
          provider: 'ONE_CLICK',
          providerId: req.params.token,
        });
      }
    }
    res.set('Cache-Control', 'no-store, private');
    return res.status(200).type('html').send(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>Email preferences</title><body style="font:16px sans-serif;max-width:560px;margin:12vh auto;padding:24px;color:#17243a"><h1>You are unsubscribed</h1><p>You will no longer receive marketing campaigns from this sender.</p></body></html>',
    );
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
