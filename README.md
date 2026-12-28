# UtilityTech 2.4

Reference app for electricians: find a panel or feeder, see what supplies it, read its cable, protection and test records, and record faults. It shows documented data only. It is not connected to any control system.

Phases 1 and 2 of the specification are built. See [limitations](docs/limitations.md) for what is not.

## Run it locally

Needs Node 22.22 or later and MongoDB 8 (`mongod` on the PATH).

```bash
npm install
npm run setup:env        # writes .env with a random secret
npm run db               # terminal 1: MongoDB replica set on 127.0.0.1:27027
npm run seed:dev         # four test accounts, written to .dev-credentials.json
npm run load-data -- ~/Downloads/UtilityTech
npm run dev:api          # terminal 2: http://127.0.0.1:4100
npm run dev:web          # terminal 3: http://localhost:5180
```

`load-data` can be run again safely. Files already imported are skipped.

## Test it

```bash
npm run typecheck
npm test                                   # API, importer and permission tests
PW_CHANNEL=chrome npm run test:e2e         # browser tests on 127.0.0.1:5181 and 4199; dev:web can stay up
```

Tests use a temporary database and synthetic files, never your data. Without Chrome, run `npx playwright install chromium` and leave out `PW_CHANNEL`.

## Layout

| Folder | Contents |
|---|---|
| `apps/api` | Express API, Mongoose models, importers, scripts |
| `apps/web` | React app |
| `packages/shared` | Types, permissions and validation used by both |
| `tests` | API and browser tests |
| `docs` | Data rules, deployment, limitations |

## Roles

| Can | Viewer | Electrician | Engineer | Administrator |
|---|---|---|---|---|
| Read records and approved documents | yes | yes | yes | yes |
| Report faults, maintenance and wrong locations, attach fault photographs | | yes | yes | yes |
| Add or duplicate equipment, add insulation tests, approve documents and guidance, resolve import conflicts | | | yes | yes |
| Edit and verify equipment, locations, walls, the compass and circuits, including feeder numbers, and merge duplicates | | | | yes |
| Upload, commit and undo imports, manage users, read the audit trail | | | | yes |

More: [how source data is treated](docs/data.md), [deployment](docs/deployment.md), [limitations](docs/limitations.md).
