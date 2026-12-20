// Mongo connection only. No collection or business logic.

import { MongoClient } from 'mongodb';

export async function connectMongo({ uri, dbName, logger }) {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 10000,
  });
  await client.connect();
  const db = client.db(dbName);
  if (logger) logger.info(`Connected to Mongo (db: ${dbName}).`);
  return {
    client,
    db,
    close: async () => {
      await client.close();
    },
  };
}
