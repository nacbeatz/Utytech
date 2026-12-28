# Deployment

`docker-compose.yml` runs MongoDB, the API and nginx with HTTPS. **It has not been run yet**: Docker was not available when it was written. Try it on a test server first.

1. Create the MongoDB key file. It must belong to the container's user:

   ```bash
   openssl rand -base64 756 > mongo.key && chmod 400 mongo.key && sudo chown 999:999 mongo.key
   ```

2. Create `.env.production` (git-ignored) with `APP_ORIGIN` (https), `JWT_SECRET` (`openssl rand -base64 48`), `MONGO_ROOT_PASSWORD`, `MONGO_KEYFILE`, `TLS_DIR` (folder with `fullchain.pem` and `privkey.pem`) and `MONGODB_URI`, for example `mongodb://utilitytech:<password>@mongo:27017/utilitytech?replicaSet=rs0`. Give file and folder values as absolute paths.
3. Start the database: `docker compose --env-file .env.production up -d mongo`.
4. Open `docker compose --env-file .env.production exec mongo mongosh -u root`. Start the replica set, then create the account the API uses:

   ```js
   rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "mongo:27017" }] })
   db.getSiblingDB("utilitytech").createUser({ user: "utilitytech", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "utilitytech" }] })
   ```

5. Start the rest: `docker compose --env-file .env.production up -d --build`.
6. Create the first administrator: `docker compose --env-file .env.production exec api node dist/create-admin.js`.
7. Sign in and import `UT-E Panels.pdf` first, then the workbook.

The API refuses to start with a missing or short secret, or without https. Do not run `seed:dev` in production.

## Backups

Back up the database and the uploads together, every day, to another machine. Test a restore before relying on it.

```bash
docker compose --env-file .env.production exec -T mongo sh -c 'mongodump -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive --gzip' > utilitytech.archive.gz
```

Copy the `uploads` volume at the same time.
