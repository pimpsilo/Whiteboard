# Kubernetes manifests — on-host deployment (follow-on to docker-compose)

Production-grade deployment of the whiteboard stack onto a company-controlled cluster. Mirrors the
`docker-compose.yml` topology (client · server · postgres · minio) but adds health probes, resource
limits, persistent volumes, a NetworkPolicy egress lock, and TLS ingress. **On-host only — zero
third-party egress** (enforced by the NetworkPolicy).

## Prereqs
- A company cluster (air-gapped-capable). Pre-mirror these images into the internal registry and
  update `image:` refs to `<internal-registry>/…`:
  `node:20-alpine` (build), your built `whiteboard-client` + `whiteboard-server` images,
  `postgres:16-alpine`, `minio/minio`.
- Build + push app images first (see RUNBOOK.md Phase 1–2), e.g.:
  `docker build -f packages/server/Dockerfile -t <registry>/whiteboard-server:0.1.0 .`
  `docker build -f packages/client/Dockerfile -t <registry>/whiteboard-client:0.1.0 .`

## Apply order
```bash
kubectl apply -f k8s/00-namespace.yaml
kubectl apply -f k8s/10-config.yaml          # ConfigMap (non-secret) + Secret (EDIT first)
kubectl apply -f k8s/20-postgres.yaml
kubectl apply -f k8s/30-minio.yaml
kubectl apply -f k8s/40-server.yaml
kubectl apply -f k8s/50-client.yaml
kubectl apply -f k8s/60-ingress.yaml         # TLS + SSO-proxy header contract
kubectl apply -f k8s/70-networkpolicy.yaml   # egress lock (deny-all + on-cluster allow)
```

## Notes
- **Secrets:** `10-config.yaml` ships placeholders — replace with a real SealedSecret / ExternalSecret
  from your cluster's secret manager; never commit real values.
- **SSO:** terminate SSO at the ingress (oauth2-proxy / SAML proxy) and inject `x-wb-principal`; the
  ingress stubs the header strip + set (see CONFIG_DEPLOY.md §1). App `auth.ts` is unchanged.
- **Scale:** the server holds per-board state in-process + DB; for multi-replica server scale-out you
  need sticky routing per board (session affinity) or a shared pub/sub fan-out — a documented
  follow-on. Start at `replicas: 1` for the pilot.
- **Storage:** Postgres + MinIO use PVCs; back them up per CONFIG_DEPLOY.md §4.
