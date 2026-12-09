const { Router } = require('express');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { User } = require('./models');

const router = Router();
const jwtSecret = process.env.JWT_SECRET?.trim();
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error(
    'JWT_SECRET is missing or too short. Set it in backend/.env to a random secret of at least 32 characters.',
  );
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function signToken(payload) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 900 }));
  const data = `${header}.${body}`;
  const signature = crypto.createHmac('sha256', jwtSecret).update(data).digest('base64url');
  return `${data}.${signature}`;
}

async function authenticate(req, res, next) {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ message: 'Authentication required.' });
  let claims;
  try {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) throw new Error('Malformed token');
    const data = `${header}.${payload}`;
    const expected = crypto.createHmac('sha256', jwtSecret).update(data).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) throw new Error('Invalid signature');
    const decodedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    const user = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (decodedHeader.alg !== 'HS256' || typeof user.exp !== 'number' || user.exp <= Date.now() / 1000 ||
      typeof user.sub !== 'string' || !['SUPER_ADMIN', 'ADMIN', 'STAFF'].includes(user.role)) {
      throw new Error('Invalid claims');
    }
    claims = user;
  } catch {
    return res.status(401).json({ message: 'Invalid or expired access token.' });
  }

  try {
    const user = await User.findOne({ _id: claims.sub, disabled: false, deletedAt: null });
    if (!user) return res.status(401).json({ message: 'User account is unavailable.' });
    req.user = { sub: user.id, role: user.role, email: user.email };
    return next();
  } catch (error) {
    return next(error);
  }
}

router.post('/login', async (req, res, next) => {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body.password;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ message: 'A valid email and password of at least 8 characters are required.' });
    }
    const user = await User.findOne({ email, disabled: false, deletedAt: null }).select('+passwordHash');
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }
    return res.json({
      accessToken: signToken({ sub: user.id, role: user.role, email: user.email }),
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    const user = await User.findOne({ _id: req.user.sub, disabled: false, deletedAt: null });
    if (!user) return res.status(401).json({ message: 'User account is unavailable.' });
    return res.json({ id: user.id, name: user.name, email: user.email, role: user.role, avatarDataUrl: user.avatarDataUrl });
  } catch (error) {
    return next(error);
  }
});

router.put('/me', authenticate, async (req, res, next) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const { avatarDataUrl } = req.body;
    if (!name || name.length > 200) {
      return res.status(400).json({ message: 'Enter a name between 1 and 200 characters.' });
    }
    if (avatarDataUrl !== undefined && avatarDataUrl !== null &&
      (typeof avatarDataUrl !== 'string' ||
        !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatarDataUrl) ||
        Buffer.byteLength(avatarDataUrl, 'utf8') > 1024 * 1024)) {
      return res.status(400).json({ message: 'Choose a PNG, JPEG, or WebP profile image under 1 MB.' });
    }
    const user = await User.findOneAndUpdate(
      { _id: req.user.sub, disabled: false, deletedAt: null },
      { $set: { name, ...(avatarDataUrl !== undefined ? { avatarDataUrl } : {}) } },
      { new: true, runValidators: true },
    );
    if (!user) return res.status(401).json({ message: 'User account is unavailable.' });
    return res.json({ id: user.id, name: user.name, email: user.email, role: user.role, avatarDataUrl: user.avatarDataUrl });
  } catch (error) {
    return next(error);
  }
});

module.exports = { router, authenticate };
