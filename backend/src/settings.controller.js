const { Router } = require('express');
const { ImapSettings, SmtpSettings } = require('./models');
const { createSmtpTransport, decryptPassword, encryptPassword, smtpConnectionFailure } = require('./mail');

const router = Router();

function isAdmin(req, res, next) {
  if (!['ADMIN', 'SUPER_ADMIN'].includes(req.user.role)) return res.status(403).json({ message: 'Administrator access is required to manage SMTP settings.' });
  return next();
}

function publicSettings(settings) {
  return {
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    user: settings.user,
    signature: settings.signature || '',
    passwordConfigured: true,
  };
}

function revealSavedPassword(Model, key, environmentPassword, res) {
  return Model.findOne({ key }).select('+passwordCiphertext +passwordIv +passwordTag')
    .then(settings => {
      const password = settings
        ? decryptPassword(settings)
        : environmentPassword || '';
      if (!password) return res.status(404).json({ message: 'No saved password is configured.' });
      res.set('Cache-Control', 'no-store, private');
      return res.json({ password });
    });
}

router.get('/signature', async (_req, res, next) => {
  try {
    const settings = await SmtpSettings.findOne({ key: 'smtp' }).select('signature').lean();
    return res.json({ signature: settings?.signature ?? process.env.EMAIL_SIGNATURE ?? '' });
  } catch (error) {
    return next(error);
  }
});

router.get('/smtp', isAdmin, async (_req, res, next) => {
  try {
    const settings = await SmtpSettings.findOne({ key: 'smtp' });
    if (settings) return res.json(publicSettings(settings));

    const host = process.env.SMTP_HOST?.trim() || '';
    const port = Number(process.env.SMTP_PORT || 587);
    const user = process.env.SMTP_USER?.trim() || '';
    const configured = Boolean(host && user && process.env.SMTP_PASS && Number.isInteger(port) && port > 0 && port <= 65535);
    return res.json({
      host,
      port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 587,
      secure: process.env.SMTP_SECURE === undefined ? port === 465 : process.env.SMTP_SECURE.toLowerCase() === 'true',
      user,
      signature: process.env.EMAIL_SIGNATURE || '',
      passwordConfigured: false,
      environmentConfigured: configured,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/smtp/password', isAdmin, async (_req, res, next) => {
  try {
    return await revealSavedPassword(SmtpSettings, 'smtp', process.env.SMTP_PASS, res);
  } catch (error) {
    return next(error);
  }
});

router.put('/smtp', isAdmin, async (req, res, next) => {
  try {
    const { host, port, secure, user, password, signature } = req.body;
    const cleanHost = typeof host === 'string' ? host.trim() : '';
    const cleanUser = typeof user === 'string' ? user.trim() : '';
    const numericPort = Number(port);
    if (!cleanHost || cleanHost.length > 253 || /\s/.test(cleanHost) ||
      !Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535 ||
      typeof secure !== 'boolean' || !cleanUser || cleanUser.length > 320 ||
      (password !== undefined && (typeof password !== 'string' || password.length > 1024)) ||
      (signature !== undefined && (typeof signature !== 'string' || signature.length > 5000))) {
      return res.status(400).json({ message: 'Enter a valid SMTP host, port, security option, username, and password.' });
    }

    const current = await SmtpSettings.findOne({ key: 'smtp' }).select('+passwordCiphertext +passwordIv +passwordTag');
    let encryptedPassword;
    if (password) {
      encryptedPassword = encryptPassword(password);
    } else if (current) {
      encryptedPassword = {
        passwordCiphertext: current.passwordCiphertext,
        passwordIv: current.passwordIv,
        passwordTag: current.passwordTag,
      };
    } else {
      return res.status(400).json({ message: 'SMTP password is required for the initial setup.' });
    }

    const settings = await SmtpSettings.findOneAndUpdate(
      { key: 'smtp' },
      {
        $set: {
          host: cleanHost,
          port: numericPort,
          secure,
          user: cleanUser,
          ...(signature !== undefined ? { signature } : {}),
          ...encryptedPassword,
        },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
    return res.json(publicSettings(settings));
  } catch (error) {
    return next(error);
  }
});

router.post('/smtp/test', isAdmin, async (_req, res) => {
  let transporter;
  try {
    transporter = await createSmtpTransport();
    await transporter.verify();
    return res.json({ message: 'SMTP connection and authentication succeeded.' });
  } catch (error) {
    if (error.message.startsWith('SMTP is not configured.') ||
      error.message.startsWith('SMTP is not configured correctly.') ||
      error.message.startsWith('SMTP password encryption is unavailable')) {
      return res.status(503).json({ message: error.message });
    }
    console.error('SMTP connection test failed:', { code: error.code || 'UNKNOWN' });
    return res.status(503).json({ message: smtpConnectionFailure(error) });
  } finally {
    transporter?.close();
  }
});

router.get('/imap', isAdmin, async (_req, res, next) => {
  try {
    const settings = await ImapSettings.findOne({ key: 'imap' });
    if (settings) return res.json(publicSettings(settings));

    const host = process.env.IMAP_HOST?.trim() || '';
    const port = Number(process.env.IMAP_PORT || 993);
    const user = process.env.IMAP_USER?.trim() || '';
    const configured = Boolean(host && user && process.env.IMAP_PASS && Number.isInteger(port) && port > 0 && port <= 65535);
    return res.json({
      host,
      port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 993,
      secure: process.env.IMAP_SECURE === undefined ? true : process.env.IMAP_SECURE.toLowerCase() === 'true',
      user,
      passwordConfigured: false,
      environmentConfigured: configured,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/imap/password', isAdmin, async (_req, res, next) => {
  try {
    return await revealSavedPassword(ImapSettings, 'imap', process.env.IMAP_PASS, res);
  } catch (error) {
    return next(error);
  }
});

router.put('/imap', isAdmin, async (req, res, next) => {
  try {
    const { host, port, secure, user, password } = req.body;
    const cleanHost = typeof host === 'string' ? host.trim() : '';
    const cleanUser = typeof user === 'string' ? user.trim() : '';
    const numericPort = Number(port);
    if (!cleanHost || cleanHost.length > 253 || /\s/.test(cleanHost) ||
      !Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535 ||
      typeof secure !== 'boolean' || !cleanUser || cleanUser.length > 320 ||
      (password !== undefined && (typeof password !== 'string' || password.length > 1024))) {
      return res.status(400).json({ message: 'Enter a valid IMAP host, port, security option, username, and password.' });
    }

    const current = await ImapSettings.findOne({ key: 'imap' }).select('+passwordCiphertext +passwordIv +passwordTag');
    let encryptedPassword;
    if (password) {
      encryptedPassword = encryptPassword(password);
    } else if (current) {
      encryptedPassword = {
        passwordCiphertext: current.passwordCiphertext,
        passwordIv: current.passwordIv,
        passwordTag: current.passwordTag,
      };
    } else {
      return res.status(400).json({ message: 'IMAP password is required for the initial setup.' });
    }

    const settings = await ImapSettings.findOneAndUpdate(
      { key: 'imap' },
      {
        $set: {
          host: cleanHost,
          port: numericPort,
          secure,
          user: cleanUser,
          ...encryptedPassword,
        },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
    return res.json(publicSettings(settings));
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
