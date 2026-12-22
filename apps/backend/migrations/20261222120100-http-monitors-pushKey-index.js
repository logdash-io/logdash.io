async function up(db) {
  await db
    .collection('httpMonitors')
    .createIndex(
      { pushKey: 1 },
      { unique: true, partialFilterExpression: { pushKey: { $exists: true } } },
    );
}

async function down(db) {
  await db.collection('httpMonitors').dropIndex({ pushKey: 1 });
}

module.exports = { up, down };
