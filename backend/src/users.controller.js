const { Router } = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { User } = require('./models');

const router = Router();
const validRoles = ['SUPER_ADMIN', 'ADMIN', 'STAFF'];

function isSuperAdmin(req, res, next) {
  if (req.user.role !== 'SUPER_ADMIN') {
    return res.status(403).json({ message: 'Super administrator access is required to manage users.' });
  }
  return next();
}

function serializeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    disabled: user.disabled,
    createdAt: user.createdAt,
  };
}

async function isLastSuperAdmin(user) {
  if (user.role !== 'SUPER_ADMIN' || user.disabled || user.deletedAt) return false;
  return (await User.countDocuments({
    role: 'SUPER_ADMIN',
    disabled: false,
    deletedAt: null,
  })) <= 1;
}

router.use(isSuperAdmin);

router.get('/', async (_req, res, next) => {
  try {
    const users = await User.find({ deletedAt: null }).sort({ createdAt: -1 }).limit(500);
    return res.json({ items: users.map(serializeUser) });
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body.password;
    const role = req.body.role;
    if (!name || name.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || password.length < 12 || password.length > 128 ||
      !validRoles.includes(role)) {
      return res.status(400).json({
        message: 'Enter a valid name, email, role, and a password between 12 and 128 characters.',
      });
    }
    const user = await User.create({
      name,
      email,
      passwordHash: await bcrypt.hash(password, 12),
      role,
    });
    return res.status(201).json({ user: serializeUser(user) });
  } catch (error) {
    return next(error);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid user ID.' });
    }
    const user = await User.findOne({ _id: req.params.id, deletedAt: null }).select('+passwordHash');
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const changes = {};
    if (req.body.name !== undefined) {
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      if (!name || name.length > 200) return res.status(400).json({ message: 'Enter a name between 1 and 200 characters.' });
      changes.name = name;
    }
    if (req.body.role !== undefined) {
      if (!validRoles.includes(req.body.role)) return res.status(400).json({ message: 'Choose a valid user role.' });
      changes.role = req.body.role;
    }
    if (req.body.disabled !== undefined) {
      if (typeof req.body.disabled !== 'boolean') return res.status(400).json({ message: 'Disabled must be true or false.' });
      if (req.params.id === req.user.sub && req.body.disabled) {
        return res.status(409).json({ message: 'You cannot disable your own account.' });
      }
      changes.disabled = req.body.disabled;
    }
    if (req.body.password !== undefined) {
      if (typeof req.body.password !== 'string' || req.body.password.length < 12 || req.body.password.length > 128) {
        return res.status(400).json({ message: 'Password must be between 12 and 128 characters.' });
      }
      changes.passwordHash = await bcrypt.hash(req.body.password, 12);
    }

    const removesSuperAdmin = user.role === 'SUPER_ADMIN' &&
      (changes.role !== undefined && changes.role !== 'SUPER_ADMIN' || changes.disabled === true);
    if (removesSuperAdmin && await isLastSuperAdmin(user)) {
      return res.status(409).json({ message: 'At least one active super administrator must remain.' });
    }
    Object.assign(user, changes);
    await user.save();
    return res.json({ user: serializeUser(user) });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid user ID.' });
    }
    if (req.params.id === req.user.sub) {
      return res.status(409).json({ message: 'You cannot delete your own account.' });
    }
    const user = await User.findOne({ _id: req.params.id, deletedAt: null });
    if (!user) return res.status(404).json({ message: 'User not found.' });
    if (await isLastSuperAdmin(user)) {
      return res.status(409).json({ message: 'At least one active super administrator must remain.' });
    }
    user.deletedAt = new Date();
    user.disabled = true;
    await user.save();
    return res.json({ message: 'User deleted.' });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
