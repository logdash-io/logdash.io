const ABOVE_READ = { $in: ['write', 'delete'] };

async function up(db) {
  await db.collection('personalApiKeys').updateMany(
    {
      createdAt: { $lt: new Date('2026-12-22T00:00:00.000Z') },
      scopes: { $elemMatch: { resource: 'clusters', action: ABOVE_READ } },
    },
    { $set: { 'scopes.$[entry].action': 'read' } },
    { arrayFilters: [{ 'entry.resource': 'clusters', 'entry.action': ABOVE_READ }] },
  );
}

async function down() {}

module.exports = { up, down };
