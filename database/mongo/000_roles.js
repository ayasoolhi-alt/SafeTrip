// SafeTrip Section 19: MongoDB least-privilege roles on database "safetrip"
// Never hardcode passwords in Git. Pass MONGO_APP_* and MONGO_READER_* via environment.

const dbName = process.env.MONGO_DB || process.env.MONGO_INITDB_DATABASE || 'safetrip';
const appUser = process.env.MONGO_APP_USER || 'safetrip_app';
const appPassword = process.env.MONGO_APP_PASSWORD || '';
const readerUser = process.env.MONGO_READER_USER || 'safetrip_reader';
const readerPassword = process.env.MONGO_READER_PASSWORD || '';

if (!appPassword || !readerPassword) {
  throw new Error('MONGO_APP_PASSWORD et MONGO_READER_PASSWORD sont requis.');
}

const safetripDb = db.getSiblingDB(dbName);

function upsertMongoUser(targetDb, username, password, roles) {
  const existing = targetDb.getUser(username);
  if (existing) {
    targetDb.updateUser(username, { pwd: password, roles });
    print(`Updated MongoDB user: ${username} on ${targetDb.getName()}`);
    return;
  }

  targetDb.createUser({
    user: username,
    pwd: password,
    roles,
  });
  print(`Created MongoDB user: ${username} on ${targetDb.getName()}`);
}

upsertMongoUser(safetripDb, appUser, appPassword, [{ role: 'readWrite', db: dbName }]);
upsertMongoUser(safetripDb, readerUser, readerPassword, [{ role: 'read', db: dbName }]);
