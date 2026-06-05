#!/bin/bash
# ─────────────────────────────────────────────
# start.sh — Démarrage rapide plateforme IoT
# ─────────────────────────────────────────────

set -e

echo ""
echo "🚀 Démarrage de la plateforme IoT OpenFaaS..."
echo ""

# 1. Minikube
echo "▶ Démarrage Minikube..."
minikube start
minikube update-context

# 2. Docker -> Minikube
echo "▶ Pointage Docker vers Minikube..."
eval $(minikube docker-env)

# 3. Attendre que le gateway soit prêt
echo "▶ Attente du gateway OpenFaaS..."
kubectl wait --for=condition=available deployment/gateway -n openfaas --timeout=120s

# 4. Port-forward en arrière-plan
echo "▶ Exposition du gateway sur localhost:8080..."
pkill -f "port-forward.*gateway" 2>/dev/null || true
kubectl port-forward -n openfaas svc/gateway 8080:8080 &

# Attendre que le gateway accepte vraiment les connexions
echo "▶ Attente que le gateway accepte les connexions..."
for i in $(seq 1 20); do
  sleep 2
  if curl -s http://localhost:8080/healthz > /dev/null 2>&1; then
    echo "  Gateway prêt ✓"
    break
  fi
  echo "  Tentative $i/20..."
done

# 5. Login faas-cli
echo "▶ Login faas-cli..."
faas-cli login --username admin --password admin123 --gateway http://localhost:8080

# 6. Init table PostgreSQL
echo "▶ Initialisation de la table PostgreSQL..."
kubectl wait --for=condition=ready pod -l app=postgres -n iot-platform --timeout=60s
kubectl exec -n iot-platform deployment/postgres -- psql -U iotuser -d iotdb -c "
CREATE TABLE IF NOT EXISTS sensor_measures (
  id              SERIAL PRIMARY KEY,
  sensor_id       VARCHAR(50) NOT NULL,
  temperature     FLOAT NOT NULL,
  vibration       FLOAT NOT NULL,
  energy          FLOAT NOT NULL,
  measured_at     TIMESTAMPTZ NOT NULL,
  is_anomaly      BOOLEAN NOT NULL DEFAULT FALSE,
  anomaly_reasons TEXT[]
);"

# 7. Vérification
echo ""
echo "✅ Statut des pods :"
echo ""
echo "── openfaas ──"
kubectl get pods -n openfaas
echo ""
echo "── openfaas-fn ──"
kubectl get pods -n openfaas-fn
echo ""
echo "── iot-platform ──"
kubectl get pods -n iot-platform
echo ""
echo "🟢 Plateforme prête sur http://localhost:8080"
echo ""