const crypto = require('node:crypto');
const nodemailer = require('nodemailer');
const { SmtpSettings } = require('./models');

function encryptionKey() {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) throw new Error('SMTP password encryption is unavailable because JWT_SECRET is not configured.');
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptPassword(password) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return {
    passwordCiphertext: ciphertext.toString('base64'),
    passwordIv: iv.toString('base64'),
    passwordTag: cipher.getAuthTag().toString('base64'),
  };
}

function decryptPassword(settings) {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    Buffer.from(settings.passwordIv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(settings.passwordTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(settings.passwordCiphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

async function getSmtpConfig() {
  const settings = await SmtpSettings.findOne({ key: 'smtp' }).select(
    '+passwordCiphertext +passwordIv +passwordTag',
  );
  if (settings) {
    return {
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      user: settings.user,
      pass: decryptPassword(settings),
    };
  }

  const { SMTP_HOST, SMTP_USER, SMTP_PASS } = process.env;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE?.toLowerCase();
  if (!SMTP_HOST?.trim() || !SMTP_USER?.trim() || !SMTP_PASS || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP is not configured. Configure SMTP in Settings or set SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS in backend/.env.');
  }
  if (secure !== undefined && secure !== 'true' && secure !== 'false') {
    throw new Error('SMTP is not configured correctly. SMTP_SECURE must be true or false.');
  }
  return {
    host: SMTP_HOST.trim(),
    port,
    secure: secure === undefined ? port === 465 : secure === 'true',
    user: SMTP_USER.trim(),
    pass: SMTP_PASS,
  };
}

async function createSmtpTransport() {
  const config = await getSmtpConfig();
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
  });
}

function smtpConnectionFailure(error) {
  const code = error?.code;
  if (code === 'EAUTH') {
    return 'SMTP authentication failed. Check the username and password, and confirm SMTP/app-password access is enabled with your provider.';
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'SMTP host could not be found. Check the SMTP hostname and DNS settings.';
  }
  if (code === 'ECONNREFUSED') {
    return 'The SMTP server refused the connection. Check the hostname, port, and provider firewall settings.';
  }
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') {
    return 'The SMTP connection timed out. Check the hostname, port, TLS option, and outbound network access.';
  }
  if (code === 'ETLS' || /tls|ssl|handshake|certificate/i.test(error?.message || '')) {
    return 'The SMTP TLS connection failed. Check the port and secure TLS option (587 usually off; 465 usually on).';
  }
  if (code === 'ESOCKET') {
    return 'The SMTP server could not be reached over its socket. Check the host, port, DNS, and outbound firewall access.';
  }
  if (code === 'ESMTP' || error?.responseCode) {
    return 'The SMTP server rejected the connection. Check the account permissions and SMTP settings with your mail provider.';
  }
  return 'Could not connect to the SMTP server. Check the hostname, port, TLS option, credentials, and network access.';
}

module.exports = { createSmtpTransport, decryptPassword, encryptPassword, smtpConnectionFailure };
