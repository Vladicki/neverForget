# neverForget — local dev storage stack

One `docker compose` file runs the three backends the app needs:

| Service | Role | Local port | Volume target |
|---------|------|-----------|---------------|
| **Postgres 16** | app metadata | `5433` | ~20 GB |
| **Qdrant** | embeddings + pointer/hash/metadata | `6333` REST / `6334` gRPC | ~20 GB |
| **Garage S3** | media blobs (video/img/screenshots) | `3900` S3 / `3903` admin | ~30 GB |

> Postgres is on **5433** (not 5432) to avoid clashing with the cloudflared
> tunnel already using 5432 on this machine.

Volumes are Docker-managed named volumes; they grow up to those targets on your
disk. No fixed preallocation — the numbers are guidance/quota intent.

## Start / stop

```sh
cd ~/Projects/neverForget/dockerfile
docker compose up -d        # start
docker compose ps           # status
docker compose logs -f      # tail logs
docker compose down         # stop (keeps data)
docker compose down -v      # stop + WIPE all data volumes
```

Credentials live in `.env` (dev defaults). Change before any non-local use.

---

## Postgres

```
Host: localhost   Port: 5433
DB:   app         User: postgres   Pass: devpassword
```

DSN:
```
postgres://postgres:devpassword@localhost:5433/app
```

psql:
```sh
PGPASSWORD=devpassword psql -h localhost -p 5433 -U postgres -d app
# or inside the container:
docker exec -it nf-postgres psql -U postgres -d app
```

**DBeaver:** New Connection → PostgreSQL → host `localhost`, port `5433`,
db `app`, user `postgres`, pass `devpassword`.

---

## Qdrant

```
REST: http://localhost:6333
gRPC: localhost:6334
API key: devkey   (header:  api-key: devkey)
```

```sh
# list collections
curl -H "api-key: devkey" http://localhost:6333/collections

# create a collection (768-dim, cosine — matches Gemini embeddings)
curl -X PUT http://localhost:6333/collections/media \
  -H "api-key: devkey" -H "Content-Type: application/json" \
  -d '{"vectors":{"size":768,"distance":"Cosine"}}'
```

Python client:
```python
from qdrant_client import QdrantClient
client = QdrantClient(url="http://localhost:6333", api_key="devkey")
```

Web dashboard: http://localhost:6333/dashboard  (enter `devkey` when asked).

---

## Garage S3

```
Endpoint: http://localhost:3900
Region:   garage
Bucket:   neverforget-media   (created)
```

A key + bucket are pre-created on first `docker compose up` in this repo run.
If you recreate volumes (`down -v`), recreate them:

```sh
docker exec nf-garage /garage layout assign -z dc1 -c 30G \
  $(docker exec nf-garage /garage node id -q | cut -d@ -f1)
docker exec nf-garage /garage layout apply --version 1

docker exec nf-garage /garage key create neverforget-app
docker exec nf-garage /garage bucket create neverforget-media
docker exec nf-garage /garage bucket allow --read --write --owner \
  neverforget-media --key neverforget-app
```

### Current dev S3 credentials
```
Access Key: GK323040bddd2c0af079b9916c
Secret Key: aa1070f03dbb474f8e037cbf7bd4c8697b6e4eb16e40d5516ec8286d1a3e8c69
```
(New keys are printed by `garage key create`; the secret is shown once.)

### Use with awscli
```sh
aws --endpoint-url http://localhost:3900 --region garage \
  s3 ls s3://neverforget-media
aws --endpoint-url http://localhost:3900 --region garage \
  s3 cp ./clip.mp4 s3://neverforget-media/sha256/<hash>
```

Configure via env:
```sh
export AWS_ACCESS_KEY_ID=GK323040bddd2c0af079b9916c
export AWS_SECRET_ACCESS_KEY=aa1070f03dbb474f8e037cbf7bd4c8697b6e4eb16e40d5516ec8286d1a3e8c69
export AWS_DEFAULT_REGION=garage
```

Python (boto3):
```python
import boto3
s3 = boto3.client("s3",
    endpoint_url="http://localhost:3900",
    aws_access_key_id="GK323040bddd2c0af079b9916c",
    aws_secret_access_key="aa1070f03dbb474f8e037cbf7bd4c8697b6e4eb16e40d5516ec8286d1a3e8c69",
    region_name="garage")
s3.upload_file("clip.mp4", "neverforget-media", "sha256/abc123")
```

Store objects under a content-hash key (e.g. `sha256/<hash>`) so Qdrant's
pointer + hash line up with S3 and you get dedup for free.

---

## Files

| File | Purpose |
|------|---------|
| `docker-compose.yml` | the 3-service stack |
| `garage.toml` | Garage config (replication_factor=1, single node) |
| `.env` | dev credentials (override the compose defaults) |
