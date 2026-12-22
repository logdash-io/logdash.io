async function up(db) {
  await db
    .collection('apiKeys')
    .createIndex(
      { valueHash: 1 },
      { unique: true, partialFilterExpression: { valueHash: { $exists: true } } },
    );
}

async function down(db) {
  await db.collection('apiKeys').dropIndex({ valueHash: 1 });
}

module.exports = { up, down };
