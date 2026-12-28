# Deployment

Two ways: [Render with MongoDB Atlas](#render-and-mongodb-atlas), or [your own server](#your-own-server).

## Render and MongoDB Atlas

One service delivers the pages and the API. Uploaded files are kept in the database, so the service needs no disk. `render.yaml` holds the settings; no secret is in it.

1. **Atlas:** create a project and a cluster in Frankfurt (AWS, eu-central-1).
2. Under *Database Access*, add a user with a generated password and the role *Read and write to* the database `utilitytech` only.
3. Under *Network Access*, add your own IP address for now. Do not add `0.0.0.0/0`.
4. Under *Connect > Drivers*, copy the address. Put the password in it and `/utilitytech` before the `?`: `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/utilitytech?retryWrites=true&w=majority`
5. **Your data:** put that address on this computer in `.env.online` (git-ignored) as `ONLINE_MONGODB_URI=...` and run `npm run move-online`. It copies the records and files to the empty database and changes nothing here. Of the accounts only your administrator goes along, under a new username.
6. **Render:** choose *New > Blueprint* and the GitHub repository. Render asks for `MONGODB_URI`: paste the same address there.
7. In the Render service, open *Connect > Outbound* and add those address ranges to *Network Access* in Atlas. The service cannot start before that; then choose *Manual Deploy*.
8. Sign in at the `https://....onrender.com` address and add the other people under *Administration*.

After the first sign-in, look in the change log at the address recorded with it. If everyone shows the same address, the login limit per address counts all visitors together; the limit per account works in any case. Raise `TRUST_PROXY_HOPS` only when Render's proxies are known, because a value that is too high lets a visitor invent an address.

**Forgotten administrator password:** run `npm run reset-password` on a computer that Atlas lets in. It asks for the database address and the new password, hidden, and stores neither.

With an own domain, set `APP_ORIGIN` to it, for example `https://utilitytech.example.com`. Every push to `main` on GitHub is deployed.

The free Render plan sleeps when nobody uses the app, and the next visitor waits while it starts. The free Atlas cluster has no backups: make them yourself, `mongodump --uri "..." --archive=utilitytech.archive.gz --gzip` holds the records and the files.

After the move there are two copies. Work in the online one only: changes made on this computer do not follow.

## Your own server

`docker-compose.yml` runs MongoDB, the API and nginx with HTTPS. **It has not been run yet.** Try it on a test server first.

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
