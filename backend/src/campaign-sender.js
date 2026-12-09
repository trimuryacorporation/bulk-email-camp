const crypto = require('node:crypto');
const { Campaign, CampaignRecipient, Contact, EmailEvent, SmtpSettings } = require('./models');
const { createSmtpTransport, smtpConnectionFailure } = require('./mail');

function htmlToText(html) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (match, code) => {
      const point = Number(code);
      return point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : match;
    })
    .replace(/&#x([0-9a-f]+);/gi, (match, code) => {
      const point = parseInt(code, 16);
      return point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : match;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function serviceError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function trackingUrl(trackingToken, action) {
  const apiUrl = process.env.PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  return apiUrl ? `${apiUrl}/tracking/${action}/${trackingToken}${action === 'open' ? '.gif' : ''}` : null;
}

function appendTracking(html, trackingToken) {
  const openUrl = trackingUrl(trackingToken, 'open');
  const unsubscribeUrl = trackingUrl(trackingToken, 'unsubscribe');
  const footer = unsubscribeUrl
    ? `<p style="font-size:12px;color:#666">If you no longer want these emails, <a href="${unsubscribeUrl}">unsubscribe here</a>.</p>`
    : '';
  const pixel = openUrl
    ? `<img src="${openUrl}" width="1" height="1" alt="" style="display:none!important" />`
    : '';
  const additions = `${footer}${pixel}`;
  if (!additions) return html;
  return /<\/body\s*>/i.test(html)
    ? html.replace(/<\/body\s*>/i, `${additions}</body>`)
    : `${html}${additions}`;
}

function appendSignatureHtml(html, signature) {
  if (!signature || /class=["'][^"']*\btrimurya-email-signature\b/i.test(html)) return html;
  const safeSignature = signature
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '<br>');
  const signatureBlock = `<div class="trimurya-email-signature" style="margin-top:24px;padding-top:12px;border-top:1px solid #dddddd;color:#444444;font-family:Arial,sans-serif;font-size:13px;line-height:1.5"><br>--<br>${safeSignature}</div>`;
  return /<\/body\s*>/i.test(html)
    ? html.replace(/<\/body\s*>/i, `${signatureBlock}</body>`)
    : `${html}${signatureBlock}`;
}

async function sendCampaignNow(campaignId, expectedStatus = 'DRAFT') {
  const campaign = await Campaign.findOne({ _id: campaignId, status: expectedStatus, deletedAt: null })
    .select('+attachments.content');
  if (!campaign) throw serviceError('Campaign is no longer available to send.', 409);

  const recipients = await CampaignRecipient.find({ campaignId: campaign._id, status: 'PENDING' })
    .select('+trackingToken')
    .populate('contactId', 'email consentGiven status deletedAt');
  if (recipients.length === 0) throw serviceError('Add at least one recipient before sending this campaign.');
  if (recipients.length > 500 || recipients.some(recipient =>
    !recipient.contactId || recipient.contactId.deletedAt || !recipient.contactId.consentGiven ||
    recipient.contactId.status === 'UNSUBSCRIBED')) {
    throw serviceError('Every recipient must still be active and have recorded consent.');
  }
  const smtpSettings = await SmtpSettings.findOne({ key: 'smtp' }).select('signature').lean();
  const signature = smtpSettings?.signature ?? process.env.EMAIL_SIGNATURE ?? '';

  let transporter;
  try {
    transporter = await createSmtpTransport();
    await transporter.verify();
  } catch (error) {
    transporter?.close();
    if (error.message.startsWith('SMTP is not configured.') ||
      error.message.startsWith('SMTP is not configured correctly.') ||
      error.message.startsWith('SMTP password encryption is unavailable')) {
      throw serviceError(error.message, 503);
    }
    console.error('SMTP connection verification failed:', { code: error.code || 'UNKNOWN' });
    throw serviceError(smtpConnectionFailure(error), 503);
  }

  let claimed;
  try {
    claimed = await Campaign.findOneAndUpdate(
      { _id: campaign._id, status: expectedStatus, deletedAt: null },
      { $set: { status: 'SENDING', failureReason: null, scheduledAt: null } },
      { new: true },
    );
  } catch (error) {
    transporter.close();
    throw error;
  }
  if (!claimed) {
    transporter.close();
    throw serviceError('This campaign is already being sent or is no longer available.', 409);
  }

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  try {
    for (const recipient of recipients) {
      if (!recipient.trackingToken) {
        recipient.trackingToken = crypto.randomBytes(24).toString('hex');
        await recipient.save();
      }

      const stillEligible = await Contact.exists({
        _id: recipient.contactId._id,
        deletedAt: null,
        consentGiven: true,
        status: { $ne: 'UNSUBSCRIBED' },
      });
      if (!stillEligible) {
        await CampaignRecipient.updateOne(
          { _id: recipient._id, status: 'PENDING' },
          { $set: { status: 'UNSUBSCRIBED', failureReason: 'Contact is no longer eligible to receive email.' } },
        );
        await EmailEvent.create({
          campaignId: campaign._id,
          recipientId: recipient._id,
          type: 'SUPPRESSED',
          provider: 'SMTP',
        });
        skipped += 1;
        continue;
      }

      try {
        const unsubscribeUrl = trackingUrl(recipient.trackingToken, 'unsubscribe');
        const plainText = campaign.textContent || htmlToText(campaign.htmlContent);
        const textWithSignature = signature && !plainText.trimEnd().endsWith(signature.trim())
          ? `${plainText}\n\n--\n${signature}`
          : plainText;
        const info = await transporter.sendMail({
          from: { name: campaign.senderName, address: campaign.senderEmail },
          to: recipient.contactId.email,
          replyTo: campaign.replyTo || undefined,
          subject: campaign.subject,
          html: appendTracking(appendSignatureHtml(campaign.htmlContent, signature), recipient.trackingToken),
          text: unsubscribeUrl ? `${textWithSignature}\n\nUnsubscribe: ${unsubscribeUrl}` : textWithSignature,
          headers: unsubscribeUrl ? {
            'List-Unsubscribe': `<${unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          } : undefined,
          attachments: (campaign.attachments || []).map(attachment => ({
            filename: attachment.filename,
            contentType: attachment.contentType,
            content: Buffer.from(attachment.content, 'base64'),
          })),
        });
        if (!info.accepted?.some(address => address.toLowerCase() === recipient.contactId.email.toLowerCase())) {
          throw new Error('SMTP server did not accept this recipient.');
        }

        await CampaignRecipient.updateOne(
          { _id: recipient._id, status: 'PENDING' },
          {
            $set: {
              status: 'ACCEPTED',
              providerId: info.messageId || null,
              failureReason: null,
              sentAt: new Date(),
            },
          },
        );
        await EmailEvent.create({
          campaignId: campaign._id,
          recipientId: recipient._id,
          type: 'SENT',
          provider: 'SMTP',
          providerId: info.messageId || null,
        });
        await Contact.updateOne(
          {
            _id: recipient.contactId._id,
            deletedAt: null,
            consentGiven: true,
            status: { $ne: 'UNSUBSCRIBED' },
          },
          { $set: { status: 'EMAIL_SENT' } },
        );
        sent += 1;
      } catch (error) {
        const failureReason = String(error.message || 'SMTP delivery failed.').slice(0, 500);
        await CampaignRecipient.updateOne(
          { _id: recipient._id, status: 'PENDING' },
          { $set: { status: 'FAILED', failureReason } },
        );
        await EmailEvent.create({
          campaignId: campaign._id,
          recipientId: recipient._id,
          type: 'FAILED',
          provider: 'SMTP',
        });
        failed += 1;
      }
    }

    const status = failed === 0 ? 'COMPLETED' : 'FAILED';
    await Campaign.updateOne(
      { _id: campaign._id, status: 'SENDING' },
      {
        $set: {
          status,
          failureReason: failed ? `${failed} recipient(s) could not be sent.` : null,
        },
      },
    );
    return { campaignId: campaign._id.toString(), status, sent, failed, skipped };
  } catch (error) {
    await Campaign.updateOne(
      { _id: campaign._id, status: 'SENDING' },
      { $set: { status: 'FAILED', failureReason: String(error.message || 'Campaign sending failed.').slice(0, 500) } },
    );
    throw error;
  } finally {
    transporter.close();
  }
}

module.exports = { appendSignatureHtml, sendCampaignNow };
