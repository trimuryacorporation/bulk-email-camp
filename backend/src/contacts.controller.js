const { Router } = require('express');
const mongoose = require('mongoose');
const { Contact } = require('./models');
const {
  googleSheetsConfig,
  parseExcelRecipients,
  parseGoogleSheetRecipients,
} = require('./recipient-import');

const router = Router();
const statuses = new Set([
  'NEW_LEAD', 'CONTACTED', 'EMAIL_SENT', 'REPLIED', 'INTERESTED',
  'NOT_INTERESTED', 'FOLLOW_UP_REQUIRED', 'CONVERTED', 'UNSUBSCRIBED',
]);
const optionalContactFields = {
  name: 200,
  company: 200,
  designation: 200,
  phone: 40,
  industry: 200,
  country: 100,
  city: 100,
  source: 100,
};

function scopedTo(user) {
  return ['ADMIN', 'SUPER_ADMIN'].includes(user.role) ? {} : { assignedToId: user.sub };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateOptionalFields(body, fields) {
  for (const [field, maxLength] of Object.entries(fields)) {
    if (body[field] !== undefined &&
      (typeof body[field] !== 'string' || body[field].length > maxLength)) {
      return `${field} must be a string no longer than ${maxLength} characters.`;
    }
  }
  return null;
}

async function matchEligibleRecipients(req, res, parsed) {
  const contacts = await Contact.find({
    ...scopedTo(req.user),
    email: { $in: parsed.emails },
    consentGiven: true,
    status: { $ne: 'UNSUBSCRIBED' },
    deletedAt: null,
  }).select('_id').lean();
  return res.json({
    contactIds: contacts.map(contact => contact._id.toString()),
    matched: contacts.length,
    unmatched: parsed.emails.length - contacts.length,
    invalidOrDuplicate: parsed.invalid,
  });
}

function respondToRecipientImportError(res, error) {
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600
    ? error.status
    : 400;
  return res.status(status).json({ message: error.message || 'Recipient import failed.' });
}

router.get('/', async (req, res, next) => {
  try {
    const page = Number(req.query.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 10000) {
      return res.status(400).json({ message: 'page must be a positive integer no greater than 10000.' });
    }
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const where = {
      ...scopedTo(req.user),
      deletedAt: null,
      ...(search ? {
        $or: ['email', 'name', 'company'].map(field => ({ [field]: { $regex: escapeRegex(search), $options: 'i' } })),
      } : {}),
    };
    const [items, total] = await Promise.all([
      Contact.find(where).sort({ createdAt: -1 }).skip((page - 1) * 25).limit(25).lean(),
      Contact.countDocuments(where),
    ]);
    return res.json({
      items: items.map(item => ({ ...item, id: item._id.toString(), _id: undefined, __v: undefined })),
      total,
      page,
      pageSize: 25,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/recipient-import/google-sheet/config', (_req, res) => {
  try {
    return res.json(googleSheetsConfig());
  } catch (error) {
    return res.status(503).json({ message: error.message });
  }
});

router.post('/recipient-import/excel', async (req, res, next) => {
  let parsed;
  try {
    parsed = await parseExcelRecipients(req.body);
  } catch (error) {
    return respondToRecipientImportError(res, error);
  }
  try {
    return await matchEligibleRecipients(req, res, parsed);
  } catch (error) {
    return next(error);
  }
});

router.post('/recipient-import/google-sheet', async (req, res, next) => {
  let parsed;
  try {
    parsed = await parseGoogleSheetRecipients(req.body.sheetUrl);
  } catch (error) {
    return respondToRecipientImportError(res, error);
  }
  try {
    return await matchEligibleRecipients(req, res, parsed);
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const body = req.body;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: 'A valid email address is required.' });
    }
    const fieldError = validateOptionalFields(body, optionalContactFields);
    if (fieldError) return res.status(400).json({ message: fieldError });
    if (typeof body.consentGiven !== 'boolean') {
      return res.status(400).json({ message: 'consentGiven must be explicitly true or false.' });
    }
    if (body.consentGiven && (typeof body.consentSource !== 'string' || !body.consentSource.trim() || body.consentSource.length > 200)) {
      return res.status(400).json({ message: 'A valid consentSource is required when consent is recorded.' });
    }
    const existing = await Contact.findOne({ email });
    if (existing && !existing.deletedAt) {
      return res.status(409).json({ message: 'A contact with this email already exists.' });
    }
    if (existing && req.user.role === 'STAFF' && existing.assignedToId?.toString() !== req.user.sub) {
      return res.status(403).json({ message: 'You cannot restore or reassign a contact outside your access scope.' });
    }
    const data = Object.fromEntries(
      Object.keys(optionalContactFields)
        .filter(key => body[key] !== undefined)
        .map(key => [key, body[key].trim()]),
    );
    Object.assign(data, {
      email,
      consentGiven: body.consentGiven,
      consentSource: body.consentGiven ? body.consentSource.trim() : null,
      consentAt: body.consentGiven ? new Date() : null,
      deletedAt: null,
    });
    if (req.user.role === 'STAFF') data.assignedToId = req.user.sub;
    if (existing) {
      Object.assign(existing, data);
      await existing.save();
      return res.json(existing);
    }
    const contact = await Contact.create(data);
    return res.status(201).json(contact);
  } catch (error) {
    return next(error);
  }
});

router.post('/import', async (req, res, next) => {
  try {
    const rows = req.body.rows;
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 500) {
      return res.status(400).json({ message: 'Import must contain between 1 and 500 contact rows.' });
    }
    const valid = [];
    const errors = [];
    const seen = new Set();
    rows.forEach((row, index) => {
      const email = typeof row?.email === 'string' ? row.email.trim().toLowerCase() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.push({ row: index + 1, email: email || undefined, reason: 'Invalid email address.' });
      } else if (seen.has(email)) {
        errors.push({ row: index + 1, email, reason: 'Duplicate email in uploaded file.' });
      } else if (row.consentGiven === true && (typeof row.consentSource !== 'string' || !row.consentSource.trim())) {
        errors.push({ row: index + 1, email, reason: 'A consent source is required when consent is recorded.' });
      } else {
        const fieldError = validateOptionalFields(row, optionalContactFields);
        if (fieldError) errors.push({ row: index + 1, email, reason: fieldError });
        else {
          seen.add(email);
          valid.push({ row, index, email });
        }
      }
    });
    const existing = await Contact.find({ email: { $in: valid.map(item => item.email) } }).select('email').lean();
    const existingEmails = new Set(existing.map(contact => contact.email));
    const insert = valid.filter(item => {
      if (existingEmails.has(item.email)) {
        errors.push({ row: item.index + 1, email: item.email, reason: 'Contact already exists.' });
        return false;
      }
      return true;
    });
    let imported = 0;
    const documents = insert.map(({ row, email }) => ({
      ...Object.fromEntries(
        Object.keys(optionalContactFields)
          .filter(key => row[key] !== undefined)
          .map(key => [key, row[key].trim()]),
      ),
      email,
      source: row.source?.trim() || 'CSV import',
      consentGiven: row.consentGiven === true,
      consentSource: row.consentGiven === true ? row.consentSource.trim() : null,
      consentAt: row.consentGiven === true ? new Date() : null,
      ...(req.user.role === 'STAFF' ? { assignedToId: req.user.sub } : {}),
    }));
    try {
      if (documents.length) imported = (await Contact.insertMany(documents, { ordered: false })).length;
    } catch (error) {
      if (error?.name !== 'MongoBulkWriteError' && error?.code !== 11000) throw error;
      imported = error.insertedDocs?.length ?? Math.max(0, documents.length - (error.writeErrors?.length ?? 0));
      for (const writeError of error.writeErrors ?? []) {
        const row = insert[writeError.index];
        errors.push({
          row: (row?.index ?? writeError.index) + 1,
          email: row?.email,
          reason: 'Contact already exists.',
        });
      }
    }
    return res.json({ imported, rejected: errors.length, errors });
  } catch (error) {
    return next(error);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid contact id.' });
    const body = req.body;
    const fields = { ...optionalContactFields, notes: 4000 };
    const fieldError = validateOptionalFields(body, fields);
    if (fieldError) return res.status(400).json({ message: fieldError });
    if (body.status !== undefined && !statuses.has(body.status)) {
      return res.status(400).json({ message: 'Invalid contact status.' });
    }
    const data = Object.fromEntries(
      Object.entries(body).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]),
    );
    const contact = await Contact.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null, ...scopedTo(req.user) },
      { $set: data },
      { new: true, runValidators: true },
    );
    if (!contact) return res.status(404).json({ message: 'Contact not found.' });
    return res.json(contact);
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid contact id.' });
    const contact = await Contact.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null, ...scopedTo(req.user) },
      { $set: { deletedAt: new Date() } },
      { new: true },
    );
    if (!contact) return res.status(404).json({ message: 'Contact not found.' });
    return res.json({ deleted: true });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
