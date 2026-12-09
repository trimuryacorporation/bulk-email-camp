const dns = require('node:dns');
const mongoose = require('mongoose');

async function connectDatabase() {
  const uri = (process.env.MONGODB_URI || process.env.MONGO_URI || process.env.MONGO_URL || '').trim();
  if (!uri) {
    throw new Error('MongoDB connection string is missing. Set MONGODB_URI, MONGO_URI, or MONGO_URL in backend/.env.');
  }
  const dnsServers = process.env.MONGO_DNS_SERVERS
    ?.split(',')
    .map(server => server.trim())
    .filter(Boolean);
  if (dnsServers?.length) dns.setServers(dnsServers);

  await mongoose.connect(uri, {
    dbName: process.env.MONGODB_DB_NAME || 'bulkemai',
    serverSelectionTimeoutMS: 10000,
  });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  console.log(`Connected to MongoDB database "${mongoose.connection.name}".`);
}

module.exports = { connectDatabase };
