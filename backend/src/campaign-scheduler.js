const { Campaign } = require('./models');
const { sendCampaignNow } = require('./campaign-sender');

const intervalMs = 15 * 1000;
let interval;
let running = false;

async function dispatchDueCampaigns() {
  if (running) return;
  running = true;
  try {
    const due = await Campaign.find({
      status: 'SCHEDULED',
      scheduledAt: { $lte: new Date() },
      deletedAt: null,
    }).sort({ scheduledAt: 1 }).limit(10).select('_id').lean();

    for (const campaign of due) {
      try {
        await sendCampaignNow(campaign._id, 'SCHEDULED');
      } catch (error) {
        await Campaign.updateOne(
          { _id: campaign._id, status: 'SCHEDULED' },
          {
            $set: {
              status: 'FAILED',
              failureReason: String(error.message || 'Scheduled campaign could not be sent.').slice(0, 500),
            },
          },
        );
        console.error('Scheduled campaign could not be sent:', {
          campaignId: campaign._id.toString(),
          code: error.code || error.statusCode || 'UNKNOWN',
        });
      }
    }
  } catch (error) {
    console.error('Campaign scheduler could not check for due campaigns:', error.message);
  } finally {
    running = false;
  }
}

function startCampaignScheduler() {
  if (interval) return () => clearInterval(interval);
  interval = setInterval(() => { void dispatchDueCampaigns(); }, intervalMs);
  void dispatchDueCampaigns();
  return () => {
    clearInterval(interval);
    interval = undefined;
  };
}

module.exports = { startCampaignScheduler };
